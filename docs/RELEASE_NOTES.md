## 0.1.24 Preview

- **หยุดอัดเมื่อประชุมจบ** รองรับเหตุการณ์จบสายที่ Windows หรือส่วนขยาย Google Meet ยืนยัน ใช้ได้แม้เริ่มอัดเอง หากสัญญาณหายชั่วคราว แอปจะอัดต่อ
- **ประวัติประชุม** เปิดโน้ตเพื่อล้างป้าย New หรือทำเครื่องหมายว่าอ่านทั้งหมด การยกเลิกถอดเสียงจะล้างสถานะประมวลผลและเก็บเสียงไว้ให้ลองใหม่
- **Meeting auto-stop.** End the recording on a confirmed end for the tracked call. Temporary signal loss leaves the recorder running.
- **Meeting history.** Clear New on open or mark all as read. Cancelling transcription clears progress and keeps the audio for another attempt.

### Install

- **Windows x64 (online ZIP).** Install Python 3.12 x64 and FFmpeg on PATH, extract the ZIP and run `windows\Install-Online.cmd`.
- **macOS 14+ (online ZIP).** Extract the ZIP and open `macos/Install Sinwa.command`. Apple Silicon requires Python 3.12. Intel and Apple Silicon are supported.

Check the matching SHA-256 asset. The Windows package uses upstream downloads during setup. Pillow's [upstream advisory](https://osv.dev/vulnerability/GHSA-rr9w-vmjp-9cg9) remains open. Sinwa does not use the affected ImageMath operation.

[คู่มือภาษาไทย / English guide](https://codecoo.github.io/sinwa-dtype/guide.html) · [Website](https://codecoo.github.io/sinwa-dtype/)
