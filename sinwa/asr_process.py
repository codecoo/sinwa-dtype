"""Keep one isolated Paxa file worker warm between requests."""

import json
import queue
import subprocess
import sys
import threading


class WorkerLost(RuntimeError):
    pass


class FileWorker:
    def __init__(self, job_lock, idle_seconds=120):
        self.job_lock = job_lock
        self.idle_seconds = idle_seconds
        self.lock = threading.Lock()
        self.process = None
        self.timer = None
        self.assets = None
        self.closed = False

    def _stop(self):
        if self.timer:
            self.timer.cancel()
            self.timer = None
        if self.process:
            self.process.kill()
            self.process.wait()
            self.process.stdin.close()
            self.process.stdout.close()
            self.process = None

    def _expire(self):
        with self.lock:
            if self.timer is threading.current_thread():
                self._stop()

    def close(self):
        with self.lock:
            self.closed = True
            self._stop()

    def run(self, state, source, destination, options, assets, timeout=3600):
        # The server admits one file job at a time.
        with self.lock:
            if self.closed:
                raise WorkerLost("The transcription worker is closed.")
            if self.timer:
                self.timer.cancel()
                self.timer = None
            with self.job_lock:
                if state["cancelled"]:
                    raise ValueError("ยกเลิกงานแล้ว")
                if self.assets != assets or (self.process and self.process.poll() is not None):
                    self._stop()
                if not self.process:
                    self.process = subprocess.Popen(
                        [sys.executable, "-X", "utf8", "-m", "sinwa.worker", "--serve"],
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                        encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    )
                    self.assets = assets
                process = self.process
                state["process"] = process
        replies = queue.SimpleQueue()

        def read():
            try:
                replies.put(process.stdout.readline())
            except (ValueError, OSError):
                replies.put("")

        try:
            process.stdin.write(json.dumps([str(source), str(destination), options]) + "\n")
            process.stdin.flush()
            threading.Thread(target=read, daemon=True).start()
            try:
                reply = json.loads(replies.get(timeout=timeout))
            except queue.Empty:
                raise ValueError("The speech recognition worker timed out.") from None
            if not isinstance(reply, dict) or (reply.get("ok") is not True and "error" not in reply):
                raise WorkerLost("The speech recognition worker returned an invalid response.")
        except (OSError, ValueError, WorkerLost) as error:
            with self.lock:
                self._stop()
            if state["cancelled"]:
                raise ValueError("ยกเลิกงานแล้ว") from None
            if isinstance(error, (OSError, json.JSONDecodeError, WorkerLost)):
                raise WorkerLost("The speech recognition worker stopped.") from error
            raise
        finally:
            with self.job_lock:
                state["process"] = None
        with self.lock:
            if not self.closed:
                self.timer = threading.Timer(self.idle_seconds, self._expire)
                self.timer.daemon = True
                self.timer.start()
        if state["cancelled"]:
            raise ValueError("ยกเลิกงานแล้ว")
        if "error" in reply:
            raise ValueError(reply["error"])
