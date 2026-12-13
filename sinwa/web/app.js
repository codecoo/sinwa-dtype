import { draftRecording, listDrafts, localLibrary, meetingMedia, removeDraft, removeMeetingMedia, restoreDraft } from './meeting-media.js';
import { applyLanguage, localizeMessage, tr } from './language.js';

const $ = (id) => document.getElementById(id);
const interfaceLanguage = $('interface-language');
interfaceLanguage.value = applyLanguage(localStorage.getItem('sinwa-interface-language'));
const session = fetch('/api/session').then(async response => {
  if (!response.ok) throw new Error(tr("Could not start the Sinwa session."));
  return response.json();
});
let native = false;
let macos = false;
let nativeActive = false;
let nativeRenderer = '';
let nativePhase = 'idle';
let nativeConfigured = false;
let lastNativeMessage = '';
let textJobs = 0;
let textJobId;
let completed = false;
let feedbackTimer;
let detectedMeeting = '';
let detectedMeetingId = '';
let meetingCandidates = [];
let autoAttempted = false;
let nativeRevision = -1;
let dictationRevision = 0;
let translationRevision = 0;
let recordingFile;
let recordingDraftId;
let recordingLoopback;
let loopbackDownloadRequested = false;
const activeDrafts = new Set();
let recordingDownloadRequested = false;
let recordingVideo;
let videoDownloadRequested = false;
let recordingTracks = [];
let job = null;
let capture = null;
let requestingMic = false;
let rows = [];
let playerUrl;
let reviewMedia;
let reviewVideo;
let reviewDraftId;
const finishingDrafts = new Map();
let historyOpenRequest = 0;
let meetingId;
let meetingName = 'meeting';
let summarySources = [];

function setText(id, value) {
  if ($(id).textContent !== value) $(id).textContent = value;
}

function setMicControl(active) {
  const label = active ? 'Stop recording' : 'Start recording';
  $('mic').dataset.i18nAriaLabel = label;
  $('mic').setAttribute('aria-label', tr(label));
  $('mic-title').dataset.i18n = label;
  setText('mic-title', tr(label));
  $('mic').querySelector('use').setAttribute('href', active ? '#i-stop' : '#i-mic');
}

function renderActivity() {
  const phase = capture ? (capture.stopping ? 'stopping' : 'recording') : nativeActive ? nativePhase :
    requestingMic ? 'preparing' : job || textJobs ? 'processing' : completed ? 'complete' : 'idle';
  $('dictation-capture').dataset.state = nativeActive || (capture && !capture.meeting) ? phase :
    job?.dictation ? 'processing' : 'idle';
  if (document.body.dataset.phase === phase && $('activity-label').dataset.locale === document.documentElement.lang) return;
  $('activity-label').dataset.locale = document.documentElement.lang;
  document.body.dataset.phase = phase;
  $('activity').hidden = phase === 'idle';
  const label = tr({
    idle: '', loading: "Loading the speech model", preparing: "Preparing the microphone",
    recording: "Recording", stopping: "Finishing recording", formatting: "Editing dictation with local Ollama…",
    processing: "Processing", complete: "Done",
  }[phase]);
  setText('activity-label', label);
  setText('activity-announcement', label);
  $('stop').hidden = phase === 'loading' || phase === 'formatting';
  $('stop').disabled = $('discard').disabled = phase === 'stopping';
  $('mic').disabled = $('record-meeting').disabled = phase === 'stopping' || phase === 'formatting';
}

function finished() {
  completed = true;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { completed = false; renderActivity(); }, 1400);
  renderActivity();
}

function status(message, error = false) {
  $('status').textContent = localizeMessage(message);
  $('status').classList.toggle('error', error);
}

function openPanel(id) {
  const changed = $(id).hidden;
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel.id !== id;
  if (changed) {
    status('');
    window.scrollTo(0, 0);
  }
  if (id === 'clips') {
    void renderClips();
    if (native) void systemClips();
  }
  if (id === 'meetings') void renderDrafts();
  if (id === 'settings' && changed) void showAsrSettings();
  if (id === 'settings' && providerReady && $('provider').value === 'local' && !modelListLoaded &&
      !$('refresh-models').disabled) void refreshModels();
  for (const item of document.querySelectorAll('[data-panel]')) {
    if (item.dataset.panel === id) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
}

async function api(path, body, headers = {}) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST', body,
      headers: {'X-Sinwa-Token': (await session).token || '', ...headers},
    });
  } catch {
    throw new Error(tr("Could not connect to Sinwa. Check that the app is running and try again."));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(localizeMessage(data.error) || tr("The service returned HTTP {code}.", {code: response.status}));
  return data;
}

const stages = {
  receiving: "Receiving audio", decoding: "Converting audio with FFmpeg",
  loading_asr: "Loading the speech model", transcribing: "Transcribing audio",
  loading_speakers: "Loading the speaker model", diarizing: "Identifying speakers",
  formatting: "Formatting the transcript", connecting: "Connecting to the text model",
  generating: "Generating text", summarizing: "Summarizing the transcript",
};

function observeProgress(id) {
  let stopped = false;
  let timer;
  const poll = async () => {
    try {
      const info = await api('/api/progress/' + id);
      if (stopped) return;
      if (stages[info.stage] && (!job || job.id === id)) {
        const batch = info.total > 1 ? ` (${info.batch}/${info.total})` : '';
        const detail = $('job-detail');
        detail.dataset.job = id;
        setText('job-detail', tr(stages[info.stage]) + batch);
        setText('job-time', tr("{n}s", {n: info.seconds}));
      }
    } catch {
      // The original task reports transport or worker failures.
    }
    if (!stopped) timer = setTimeout(poll, 1500);
  };
  timer = setTimeout(poll, 600);
  return () => {
    stopped = true;
    clearTimeout(timer);
    const detail = $('job-detail');
    if (detail.dataset.job === id) {
      detail.textContent = '';
      $('job-time').textContent = '';
      delete detail.dataset.job;
    }
  };
}

function vocabularyHeader() {
  const boost = $('vocabulary').value.split('\n').map(value => value.trim()).filter(Boolean);
  const encoded = JSON.stringify(boost).replace(/[^\x20-\x7e]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  if (encoded.length > 6000) throw new Error(tr("The vocabulary list is too long."));
  return encoded;
}

async function transcribe(file, meeting, onResult, {engine = 'paxa', test = false, loopback} = {}) {
  if (job) return status(tr("A transcription is already running."), true);
  const id = crypto.randomUUID();
  const current = {id, cancelled: false, dictation: !meeting && !test};
  job = current;
  renderActivity();
  $('cancel-job').hidden = false;
  status(tr("Transcribing audio. The first run may require a model download."));
  const stopProgress = observeProgress(id);
  try {
    const data = await api('/api/transcribe', file, {
      'X-Job': id, 'X-Boost': vocabularyHeader(), 'X-Meeting': meeting ? '1' : '0',
      ...(engine === 'whisper' && $('asr-language').value ? {'X-ASR-Language': $('asr-language').value} : {}),
      ...(loopback ? {'X-Loopback-Id': loopback.id, 'X-Recording-Start': String(loopback.started)} : {}),
      'X-ASR-Engine': engine, 'X-ASR-Cache': !test && $('use-asr-cache').checked ? '1' : '0',
      ...(meeting && $('expected-speakers').value ? {'X-Expected-Speakers': $('expected-speakers').value} : {}),
    });
    if (!current.cancelled) {
      onResult(data);
      finished();
      const message = data.cached ? "Transcript restored from the local cache." :
        data.text ? "Transcription complete" : "No speech was found in the audio.";
      let detail = '';
      if (data.language) {
        const names = new Intl.DisplayNames([document.documentElement.lang], {type: 'language'});
        detail = ' · ' + tr("Recognition language: {language}", {language: names.of(data.language)});
      }
      status(tr(message) + detail);
      return true;
    }
  } catch (error) {
    if (!current.cancelled) status(error.message, true);
  } finally {
    stopProgress();
    job = null;
    renderActivity();
    $('cancel-job').hidden = true;
  }
}

function clearDictationTranslation() {
  translationRevision++;
  $('translation').hidden = $('translation-label').hidden = true;
  $('translation').value = '';
  if (!textJobs) $('dictation-text-status').hidden = true;
}

function clearDictationTransforms() {
  dictationRevision++;
  clearDictationTranslation();
  $('polished').hidden = $('polished-label').hidden = true;
  $('polished').value = '';
  if (!textJobs) $('dictation-text-status').hidden = true;
}

function showDictation(data) {
  if ($('dictated').value === data.text) return;
  $('dictated').value = data.text;
  resetDictionaryUndo('dictation');
  clearDictationTransforms();
}

function startLiveCaption(input) {
  const panel = $('live-caption');
  const output = $('live-caption-lines');
  const draft = $('live-caption-draft');
  const pending = [];
  const speakerLabels = $('include-live-speakers').checked;
  const language = $('live-translation-language').value;
  const model = savedModel('local');
  let id, context, node, startupTimer, stopped = false, pumping = false, translating = false, nextTranslation;

  function close(discard = false, error = '') {
    if (!stopped) {
      stopped = true;
      clearTimeout(startupTimer);
      pending.length = 0;
      if (node) node.port.onmessage = null;
      if (context) void context.close().catch(() => {});
      if (id) void api('/api/live-caption/close/' + id).catch(() => {});
    }
    panel.hidden = discard;
    setText('live-speaker-status', '');
    const ended = "Live preview ended. Transcribe the recording for timestamps and speakers.";
    setText('live-caption-status', error || (discard ? '' : tr(ended)));
    if (discard) {
      setText('live-translation-status', '');
      output.querySelectorAll('p:not(#live-caption-draft)').forEach(line => line.remove());
      draft.textContent = '';
    }
  }

  async function translateLine(text, line) {
    if (!language || !model || stopped) return;
    if (translating) {
      nextTranslation = {text, line};
      return;
    }
    translating = true;
    try {
      const translation = await api('/api/live-translation', JSON.stringify({text, language, model}),
        {'Content-Type': 'application/json'});
      if (stopped) return;
      setText('live-translation-status', '');
      const translated = document.createElement('span');
      translated.className = 'live-translation';
      translated.lang = language;
      translated.textContent = translation.text;
      line.append(translated);
    } catch {
      if (!stopped) setText('live-translation-status', tr("Live translation unavailable. Captions continue."));
    } finally {
      translating = false;
      const next = nextTranslation;
      nextTranslation = null;
      if (next && !stopped) void translateLine(next.text, next.line);
    }
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (!stopped && pending.length) {
        const {text, final, start, speakerUpdates = []} = await api('/api/live-caption/feed/' + id, pending.shift());
        if (stopped) return;
        const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
        setText('live-caption-status', tr(text ? "Live preview" : "Listening for speech…"));
        draft.textContent = final || !text ? '' : `[${time(start)}] ${text}`;
        if (final && text) {
          const line = document.createElement('p');
          line.dataset.captionStart = start;
          const original = document.createElement('span');
          original.textContent = `[${time(start)}] ${text}`;
          line.append(original);
          draft.before(line);
          void translateLine(text, line);
          if (output.childElementCount > 31) output.firstElementChild.remove();
        }
        for (const update of speakerUpdates) {
          const line = [...output.children].find(item => item.dataset.captionStart === String(update.start));
          if (update.status !== 'ready') {
            setText('live-speaker-status', tr("Speaker labels are unavailable for this interval."));
            continue;
          }
          setText('live-speaker-status', '');
          if (!line) continue;
          const label = line.firstElementChild;
          if (update.rows.length) label.textContent = update.rows.map(row =>
            `[${time(row.start)}] ${speakerLabel(row.speaker)}: ${row.text}`).join('\n');
        }
        if (atBottom) output.scrollTop = output.scrollHeight;
      }
    } catch {
      if (!stopped) close(false, tr("Live captions stopped. Audio is still recording."));
    } finally {
      pumping = false;
    }
  }

  async function start() {
    try {
      context = new AudioContext({sampleRate: 16000});
      if (context.sampleRate !== 16000 || !context.audioWorklet) throw new Error('AudioWorklet unavailable');
      await context.audioWorklet.addModule('/meeting-pcm.js');
      if (stopped) return;
      ({id} = await api('/api/live-caption/start', undefined, {
        'X-Boost': vocabularyHeader(), 'X-Live-Speakers': speakerLabels ? '1' : '0',
        'X-Live-Translation': language && model ? '1' : '0',
        ...(speakerLabels && $('expected-speakers').value ? {'X-Expected-Speakers': $('expected-speakers').value} : {}),
      }));
      if (stopped) {
        void api('/api/live-caption/close/' + id).catch(() => {});
        return;
      }
      node = new AudioWorkletNode(context, 'meeting-pcm', {
        channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers',
      });
      const silence = context.createGain();
      silence.gain.value = 0;
      context.createMediaStreamSource(input).connect(node).connect(silence).connect(context.destination);
      node.port.onmessage = event => {
        if (stopped) return;
        clearTimeout(startupTimer);
        if (pending.length >= 8) {
          close(false, tr("Live captions fell behind. Audio is still recording."));
          return;
        }
        pending.push(event.data);
        void pump();
      };
      await context.resume();
    } catch {
      if (!stopped) close(false, tr("Live captions are unavailable. Audio is still recording."));
    }
  }

  output.querySelectorAll('p:not(#live-caption-draft)').forEach(line => line.remove());
  draft.textContent = '';
  panel.hidden = false;
  setText('live-translation-status', language && !model ? tr("Select a local Ollama model for live translation.") : '');
  setText('live-speaker-status', '');
  setText('live-caption-status', tr("Starting live captions…"));
  startupTimer = setTimeout(() => close(false, tr("Live captions are unavailable. Audio is still recording.")), 8000);
  void start();
  return close;
}

function recordSupplement(stream, options, onLimit) {
  const recorder = new MediaRecorder(stream, options);
  const chunks = [];
  let failed, size = 0;
  const done = new Promise(resolve => {
    failed = () => resolve(null);
    recorder.ondataavailable = ({data}) => {
      if (!data.size) return;
      chunks.push(data);
      size += data.size;
      if (onLimit && size >= 128 * 1024 * 1024 && recorder.state !== 'inactive') {
        recorder.stop();
        onLimit();
      }
    };
    recorder.onstop = () => resolve(new Blob(chunks, {type: recorder.mimeType}));
    recorder.onerror = () => resolve(null);
  });
  return {recorder, done, failed};
}

async function toggleMic(meeting = false, automatic = false, replaceRecording = false) {
  if (capture) return finishMic(false);
  if (job || requestingMic || (nativeActive && meeting)) return;
  if (native && !meeting) return desktopCommand('record');
  if (meeting && !replaceRecording && hasUnsavedRecording()) {
    $('recording-protection').hidden = false;
    if (!automatic) $('save-recording').focus();
    return;
  }
  if (meeting) {
    $('recording-protection').hidden = true;
    if (detectedMeeting) autoAttempted = true;
  }
  requestingMic = true;
  renderActivity();
  let stream, shared, mixer, outputSession, outputTimer;
  let outputWarning = '';
  const meetingId = automatic ? detectedMeetingId : undefined;
  const recordVideo = meeting && !automatic && $('include-video').checked;
  const nativeOutput = meeting && !automatic && native && !$('native-audio-setting').hidden &&
    $('include-native-audio').checked;
  const shareAudio = meeting && !automatic && !nativeOutput && $('include-system').checked;
  try {
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      throw new Error(tr("This window does not support audio recording."));
    }
    if (shareAudio || recordVideo) {
      if (!navigator.mediaDevices.getDisplayMedia) throw new Error(tr("This window does not support screen sharing."));
      shared = await navigator.mediaDevices.getDisplayMedia({video: true, audio: shareAudio});
      if (shareAudio && !shared.getAudioTracks().length && !recordVideo) {
        throw new Error(tr("Select a tab or screen with audio sharing enabled."));
      }
      if (recordVideo && !shared.getVideoTracks().length) throw new Error(tr("Select a screen or window to record."));
    }
    const deviceId = $(native ? 'meeting-device' : 'device').value;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: deviceId ? {deviceId: {exact: deviceId}} : true});
    } catch (error) {
      if (deviceId && ['NotFoundError', 'OverconstrainedError'].includes(error.name)) {
        throw new Error(tr("The selected microphone is unavailable. Choose one in Settings."));
      }
      throw error;
    }
    if (automatic && (detectedMeetingId !== meetingId || !$('auto-meeting').checked)) {
      throw new Error(tr("Automatic recording was cancelled."));
    }
    let input = stream;
    const mixedAudio = shareAudio && shared?.getAudioTracks().length;
    if (mixedAudio) {
      mixer = new AudioContext();
      await mixer.resume();
      const output = mixer.createMediaStreamDestination();
      for (const source of [stream, shared]) {
        const gain = mixer.createGain();
        gain.gain.value = 0.5;
        mixer.createMediaStreamSource(source).connect(gain).connect(output);
      }
      input = output.stream;
    }
    const recordingOptions = meeting ? {audioBitsPerSecond: 64000} : {};
    const tracks = mixedAudio ? [stream, shared].map(source =>
      recordSupplement(new MediaStream(source.getAudioTracks()), recordingOptions)) : [];
    let video;
    if (recordVideo) {
      const selection = new MediaStream([...input.getAudioTracks(), ...shared.getVideoTracks()]);
      const options = {...recordingOptions, videoBitsPerSecond: 1_200_000};
      if (MediaRecorder.isTypeSupported('video/mp4')) options.mimeType = 'video/mp4';
      try {
        video = recordSupplement(selection, options,
          () => status(tr("Screen video reached its recording limit. Audio is still recording.")));
        tracks.push(video);
      } catch {
        status(tr("Screen video could not start. Audio recording continues."), true);
      }
    }
    const recorder = new MediaRecorder(input, recordingOptions);
    if (nativeOutput) {
      try {
        outputSession = (await api('/api/desktop/loopback-start')).id;
        outputTimer = setInterval(() => {
          void api('/api/desktop/loopback-pulse', JSON.stringify({id: outputSession})).catch(() => {});
        }, 3000);
      } catch (error) {
        outputWarning = error.message;
      }
    }
    const entry = {recorder, stream, shared, mixer, input, chunks: [], tracks, automatic, meeting, meetingId,
      started: Date.now(), discard: false, outputSession, outputTimer};
    const extension = recorder.mimeType.includes('mp4') ? 'm4a' : 'webm';
    const name = `meeting-${new Date().toISOString().replaceAll(':', '-') }.${extension}`;
    if (meeting) {
      entry.draftId = crypto.randomUUID();
      entry.draft = draftRecording(entry.draftId, recorder.mimeType, name, () => {
        status(tr("Recovery storage is unavailable. Keep the app open and save the recording when finished."), true);
      });
    }
    for (const track of [...stream.getTracks(), ...(shared?.getTracks() || [])]) {
      track.addEventListener('ended', () => { if (capture === entry) finishMic(false); });
    }
    recorder.ondataavailable = ({data}) => {
      if (!data.size || entry.discard) return;
      entry.chunks.push(data);
      entry.draft?.add(data);
    };
    recorder.onerror = () => {
      entry.interrupted = true;
      finishMic(!meeting);
      status(tr("The microphone stopped working."), true);
    };
    recorder.onstop = async () => {
      for (const track of tracks) if (track.recorder.state !== 'inactive') track.recorder.stop();
      releaseMic(entry);
      const nativeTrack = entry.outputSession ? api('/api/desktop/loopback-stop',
        JSON.stringify({id: entry.outputSession, discard: entry.discard})).catch(error => ({error: error.message})) :
        Promise.resolve({});
      if (entry.draft) {
        const done = entry.draft.finish(entry.discard).catch(error => status(error.message, true)).finally(() => {
          activeDrafts.delete(entry.draftId);
          finishingDrafts.delete(entry.draftId);
          if (!$('meetings').hidden) void renderDrafts();
        });
        finishingDrafts.set(entry.draftId, done);
      }
      if (!entry.discard && entry.chunks.length) {
        if (meeting) {
          recordingFile = new File(entry.chunks, name, {type: recorder.mimeType});
          recordingDraftId = entry.draftId;
          const captured = recordingFile;
          recordingDownloadRequested = false;
          recordingTracks = [];
          recordingVideo = undefined;
          videoDownloadRequested = false;
          recordingLoopback = undefined;
          loopbackDownloadRequested = false;
          $('save-native-audio').hidden = true;
          $('save-video').hidden = true;
          $('save-tracks').hidden = true;
          const supplements = Promise.all([Promise.all(tracks.map(track => track.done)), nativeTrack]).then(([blobs, output]) => {
            if (recordingFile !== captured) return;
            if (output.available) {
              recordingLoopback = {id: entry.outputSession, started: entry.started};
              $('save-native-audio').hidden = false;
            }
            if (output.error) status(output.error, true);
            recordingTracks = mixedAudio ? blobs.slice(0, 2) : [];
            $('save-tracks').hidden = !recordingTracks.some(blob => blob?.size);
            if (video) {
              const blob = blobs.at(-1);
              if (blob?.size) {
                const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
                recordingVideo = new File([blob], captured.name.replace(/\.[^.]+$/, '-screen.' + extension),
                  {type: blob.type});
                $('save-video').hidden = false;
              } else {
                status(tr("Screen video could not be saved. The audio is available."), true);
              }
            }
          });
          $('save-recording').hidden = false;
          $('transcribe-recording').hidden = false;
          const finishingMedia = Boolean(entry.outputSession || video);
          $('transcribe-recording').disabled = finishingMedia;
          finished();
          status(tr(entry.interrupted ? "Recording interrupted. Save or transcribe the audio captured so far." :
            "Recording complete. Transcribe it or save the audio."), Boolean(entry.interrupted));
          if (finishingMedia || $('auto-transcribe').checked) await supplements;
          if (recordingFile === captured) $('transcribe-recording').disabled = false;
          if ($('auto-transcribe').checked && !entry.interrupted) {
            if (recordingFile === captured) await processMeeting(captured, $('auto-summary').checked);
          }
        } else {
          transcribe(new Blob(entry.chunks, {type: recorder.mimeType}), false, showDictation);
        }
      }
    };
    recorder.start(500);
    if (entry.draft) activeDrafts.add(entry.draftId);
    for (const track of tracks) {
      try {
        track.recorder.start(500);
      } catch {
        track.failed();
      }
    }
    capture = entry;
    if (meeting) {
      $('live-caption').hidden = true;
      if ($('include-live-caption').checked || $('include-live-speakers').checked || $('live-translation-language').value) entry.closeCaption = startLiveCaption(input);
    }
    renderActivity();
    entry.timer = setInterval(() => {
      const seconds = (Date.now() - entry.started) / 1000;
      const clock = time(seconds);
      setText('elapsed', seconds >= 3600 ? clock : clock.slice(3));
      if (seconds >= (meeting ? Number($('meeting-limit').value) || 60 : 30) * 60) finishMic(false);
    }, 250);
    $('elapsed').textContent = '00:00';
    $('recording-bar').hidden = false;
    $('mic-state').textContent = tr("Recording audio");
    setMicControl(true);
    if (meeting) setMeetingControl(true);
    status(outputWarning, Boolean(outputWarning));
  } catch (error) {
    clearInterval(outputTimer);
    if (outputSession) void api('/api/desktop/loopback-stop', JSON.stringify({id: outputSession, discard: true})).catch(() => {});
    for (const source of [stream, shared]) source?.getTracks().forEach(track => track.stop());
    if (mixer) void mixer.close();
    status(macos && error.name === 'NotAllowedError' && !stream && !shareAudio && !recordVideo
      ? tr("Allow microphone access in macOS System Settings → Privacy & Security → Microphone, then try again.")
      : error.message, true);
  } finally {
    requestingMic = false;
    renderActivity();
  }
}

function releaseMic(entry) {
  clearInterval(entry.timer);
  clearInterval(entry.outputTimer);
  if (capture !== entry) return;
  entry.closeCaption?.(entry.discard);
  for (const source of new Set([entry.stream, entry.shared, entry.input])) {
    source?.getTracks().forEach(track => track.stop());
  }
  if (entry.mixer) void entry.mixer.close();
  setMeetingControl(false);
  capture = null;
  renderActivity();
  $('recording-bar').hidden = true;
  $('mic-state').textContent = tr("Ready to record");
  setMicControl(false);
}

function setMeetingControl(active) {
  const label = active ? 'Stop meeting recording' : 'Record meeting';
  const button = $('record-meeting');
  $('include-live-caption').disabled = active;
  $('include-live-speakers').disabled = active;
  $('live-translation-language').disabled = active;
  $('include-video').disabled = active || nativeRenderer === 'qt';
  $('include-native-audio').disabled = active;
  button.querySelector('use').setAttribute('href', active ? '#i-stop' : '#i-mic');
  const caption = button.querySelector('span');
  caption.dataset.i18n = label;
  caption.textContent = tr(label);
}

function finishMic(discard) {
  if (!capture) return;
  const entry = capture;
  if (entry.stopping) return;
  entry.stopping = true;
  renderActivity();
  clearInterval(entry.timer);
  entry.discard ||= discard;
  for (const track of entry.tracks) if (track.recorder.state !== 'inactive') track.recorder.stop();
  if (entry.recorder.state !== 'inactive') entry.recorder.stop();
  if (discard) status(tr("Recording discarded"));
}

function time(seconds, srt = false) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const values = [Math.floor(milliseconds / 3600000), Math.floor(milliseconds / 60000) % 60,
    Math.floor(milliseconds / 1000) % 60];
  const stamp = values.map(value => String(value).padStart(2, '0')).join(':');
  return srt ? stamp + ',' + String(milliseconds % 1000).padStart(3, '0') : stamp;
}

function speakerLabel(name) {
  return name === 'ไม่ระบุ' ? tr('Unidentified speaker') : name;
}

function meetingPlayer() {
  return $('video-player').hidden ? $('player') : $('video-player');
}

function playbackFile() {
  return $('review-playback').value === 'video' && reviewVideo ? reviewVideo : reviewMedia;
}

function updateMeetingPlayback() {
  const file = playbackFile();
  if (playerUrl) URL.revokeObjectURL(playerUrl);
  playerUrl = file ? URL.createObjectURL(file) : null;
  const hasVideo = file?.type.startsWith('video/') ||
    Boolean(file && /\.(mp4|mov|mkv)$/i.test(file.name) && !file.type.startsWith('audio/'));
  const selected = hasVideo ? 'video-player' : 'player';
  for (const id of ['player', 'video-player']) {
    const player = $(id);
    player.hidden = !playerUrl || id !== selected;
    if (!player.hidden) player.src = playerUrl;
    else {
      player.removeAttribute('src');
      player.load();
    }
  }
  $('capture-frame').hidden = !playerUrl || !hasVideo;
  $('share-media').hidden = !file || !navigator.canShare?.({files: [file]});
  $('export-media').hidden = !playerUrl;
}

$('review-playback').onchange = updateMeetingPlayback;

function showMeeting(data, {primary, video, draftId} = {}, saved) {
  historyOpenRequest++;
  rows = data.rows;
  resetDictionaryUndo('meeting');
  const warning = (data.warnings || []).map(warning => tr(warning)).join(' ');
  setText('speaker-warning', warning);
  $('speaker-warning').hidden = !warning;
  meetingId = saved?.id || crypto.randomUUID();
  meetingName = saved?.name || primary?.name?.replace(/\.[^.]+$/, '') || 'meeting';
  reviewMedia = primary;
  reviewVideo = video;
  reviewDraftId = saved?.draftId || draftId;
  $('review-playback').value = 'primary';
  $('review-playback-choice').hidden = !primary || !video;
  updateMeetingPlayback();
  $('retain-media-label').hidden = !primary || Boolean(saved);
  $('retain-media').checked = false;
  $('follow-up-draft').value = '';
  $('follow-up-to').value = '';
  $('follow-up-subject').value = '';
  $('meeting-follow-up').open = false;
  const notes = readMeetingNotes(saved?.notes, rows);
  showSummary(notes.summary, notes.sources);
  $('meeting-translation').value = notes.translation;
  $('meeting-translation').hidden = $('meeting-translation-label').hidden = !notes.translation;
  $('meeting-translation').closest('details').open = Boolean(notes.translation);
  const container = $('rows');
  const content = document.createDocumentFragment();
  const speakerGroups = new Map();
  for (const [index, row] of rows.entries()) {
    const item = document.createElement('div');
    item.className = 'row';
    const seek = document.createElement('button');
    seek.disabled = !primary;
    seek.type = 'button';
    seek.textContent = time(row.start);
    seek.addEventListener('click', () => {
      if ($('review-playback').value === 'video') {
        $('review-playback').value = 'primary';
        updateMeetingPlayback();
      }
      meetingPlayer().currentTime = row.start;
      meetingPlayer().play().catch(() => status(tr("This window cannot play the original file."), true));
    });
    const speaker = document.createElement('input');
    row.speakerId ??= row.speaker;
    speaker.value = speakerLabel(row.speaker);
    if (!speakerGroups.has(row.speakerId)) speakerGroups.set(row.speakerId, []);
    const member = {row, field: speaker};
    speakerGroups.get(row.speakerId).push(member);
    speaker.setAttribute('aria-label', tr("Speaker, row {n}", {n: index + 1}));
    speaker.addEventListener('input', () => {
      const group = speakerGroups.get(row.speakerId);
      if (!$('rename-speaker-group').checked && group.length > 1) {
        group.splice(group.indexOf(member), 1);
        row.speakerId = crypto.randomUUID();
        speakerGroups.set(row.speakerId, [member]);
      }
      for (const item of speakerGroups.get(row.speakerId)) {
        item.row.speaker = speaker.value;
        if (item.field !== speaker) item.field.value = speaker.value;
      }
    });
    const text = document.createElement('textarea');
    text.rows = 2;
    text.value = row.text;
    text.setAttribute('aria-label', tr("Transcript, row {n}", {n: index + 1}));
    text.addEventListener('input', () => {
      row.text = text.value;
      if (summarySources.length) {
        summarySources = [];
        $('summary-sources').replaceChildren();
        $('summary-sources').hidden = true;
        status(tr("The transcript changed. Regenerate the summary to refresh its sources."));
      }
    });
    item.append(seek, speaker, text);
    content.append(item);
  }
  container.replaceChildren(content);
  $('review').hidden = !rows.length;
}

function meetingText(format) {
  return rows.map((row, index) => {
    if (format === 'srt') return [
      index + 1, time(row.start, true) + ' --> ' + time(row.end, true),
      (row.speaker + ': ' + row.text).replace(/\n\s*\n/g, '\n'),
    ].join('\n');
    const heading = '[' + time(row.start) + '] ' + row.speaker;
    return format === 'md' ? '**' + heading + '**\n\n' + row.text : heading + ': ' + row.text;
  }).join(format === 'txt' ? '\n' : '\n\n') + '\n';
}

function textProvider() {
  const provider = $('provider').value;
  const config = {provider, model: $('model').value.trim()};
  if (!config.model) throw new Error(tr("Choose a text model in Settings."));
  if (provider === 'local') return config;
  const apiKey = $('provider-key').value.trim();
  if (!apiKey) throw new Error(tr("Enter an API key in Settings."));
  const name = $('provider').selectedOptions[0].textContent;
  if (!window.confirm(tr("Send this text or transcript to {provider} for processing?", {provider: name}))) return null;
  return {...config, apiKey, allowRemote: true};
}

let modelCatalog = [];
let modelRequest = 0;
let modelTestRevision = 0;
let modelListLoaded = false;
let providerReady = false;

function savedModel(provider = $('provider').value) {
  return localStorage.getItem('sinwa-model-' + provider) ??
    (provider === 'local' ? localStorage.getItem('sinwa-model') || '' :
      provider === 'openrouter' ? 'openrouter/free' : '');
}

const asrEngine = $('asr-engine');
asrEngine.value = localStorage.getItem('sinwa-asr-engine') || 'paxa';
const asrLanguage = $('asr-language');
asrLanguage.value = localStorage.getItem('sinwa-asr-language') || '';
asrLanguage.onchange = () => localStorage.setItem('sinwa-asr-language', asrLanguage.value);
if (!asrEngine.value) asrEngine.value = 'paxa';
let activeAsrEngine = asrEngine.value;

function showActiveAsr() {
  const active = [...asrEngine.options].find(option => option.value === activeAsrEngine);
  setText('active-asr-engine', tr("Active file engine: {model}", {model: active.textContent.trim()}));
}
showActiveAsr();
$('use-asr-cache').checked = localStorage.getItem('sinwa-asr-cache') !== '0';
$('use-asr-cache').onchange = () => {
  localStorage.setItem('sinwa-asr-cache', $('use-asr-cache').checked ? '1' : '0');
  if (!$('use-asr-cache').checked) void api('/api/asr/cache/clear').catch(error => status(error.message, true));
};
$('clear-asr-cache').onclick = async () => {
  try {
    await api('/api/asr/cache/clear');
    status(tr("Transcript cache cleared."));
  } catch (error) {
    status(error.message, true);
  }
};
const asrInstall = {
  whisper: {
    packages: 'faster-whisper',
    files: 'https://huggingface.co/Systran/faster-whisper-small/tree/main',
    detail: 'Download the Faster Whisper Small model files into the model folder.',
  },
  openthai: {
    packages: 'onnxruntime numpy soundfile',
    files: 'https://huggingface.co/iapp/OpenThai2.0-ASR-Streaming-ONNX/tree/main',
    detail: 'Put the INT8 ZIP contents and encoder.int8.onnx.data together in the model folder.',
    runner: 'https://github.com/sirasit-b/openthai-asr-desktop/blob/96862b0ffa483ba403a17fefe17b02eb43770457/openthai_asr/engine.py',
  },
  gemma: {
    packages: 'litert-lm-api soundfile',
    files: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/tree/main',
    detail: 'Download gemma-4-E2B-it.litertlm into the model folder.',
  },
};
let asrSettingsRequest = 0;

async function showAsrSettings() {
  const request = ++asrSettingsRequest;
  const engine = asrEngine.value;
  $('asr-language-settings').hidden = engine !== 'whisper';
  const guide = $('asr-guide');
  guide.hidden = engine === 'paxa';
  $('asr-instructions').replaceChildren();
  $('apply-asr').disabled = true;
  showActiveAsr();
  if (engine === 'paxa') {
    setText('asr-readiness', tr(macos ? "Paxa is included in the Mac app." : "Paxa is included in the Windows offline installer."));
    $('test-asr').disabled = false;
    $('apply-asr').disabled = engine === activeAsrEngine;
    return;
  }
  $('test-asr').disabled = true;
  setText('asr-readiness', tr("Checking installed speech recognition files…"));
  try {
    const addons = await api('/api/asr/addons');
    if (request !== asrSettingsRequest) return;
    const {folder, ready, missing} = addons[engine];
    const steps = asrInstall[engine];
    const list = $('asr-instructions');
    const first = document.createElement('li');
    first.textContent = tr("With Python 3.12 x64 installed, run this in PowerShell.");
    const command = document.createElement('code');
    command.className = 'asr-command';
    const quoted = path => "'" + path.replaceAll("'", "''") + "'";
    command.textContent = "New-Item -ItemType Directory -Force " + quoted(folder + '/model') +
      "\npy -3.12 -m pip install --target " + quoted(folder + '/packages') + " " + steps.packages;
    first.append(command);
    const files = document.createElement('li');
    files.textContent = tr(steps.detail) + ' ';
    const link = document.createElement('a');
    link.href = steps.files;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = tr("Model files");
    files.append(link);
    const directory = document.createElement('code');
    directory.className = 'asr-command';
    directory.textContent = folder + '/model';
    files.append(directory);
    list.append(first, files);
    if (steps.runner) {
      const runner = document.createElement('li');
      const source = document.createElement('a');
      source.href = steps.runner;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.textContent = 'engine.py';
      runner.append(tr("If you have permission to use a compatible ONNX runner, save it as engine.py in this folder.") + ' ',
        source, ' ' + folder);
      list.append(runner);
    }
    guide.open = !ready;
    setText('asr-readiness', ready ? tr("Files found. Test with a short audio file.") :
      tr("Missing files") + ' — ' + missing.join(', '));
    $('test-asr').disabled = !ready;
    $('apply-asr').disabled = !ready || engine === activeAsrEngine;
  } catch (error) {
    if (request === asrSettingsRequest) setText('asr-readiness', error.message);
  }
}

$('check-asr').onclick = showAsrSettings;
$('apply-asr').onclick = () => {
  activeAsrEngine = asrEngine.value;
  localStorage.setItem('sinwa-asr-engine', activeAsrEngine);
  $('apply-asr').disabled = true;
  showActiveAsr();
};
asrEngine.onchange = () => {
  $('asr-test-result').hidden = true;
  void showAsrSettings();
};

$('test-asr').onclick = async () => {
  const file = $('asr-test-file').files[0];
  if (!file) return status(tr("Choose a short audio file to test."), true);
  const engine = asrEngine.value;
  $('asr-test-result').hidden = true;
  await transcribe(file, false, data => {
    if (engine !== asrEngine.value) return;
    $('asr-test-result').value = data.text;
    $('asr-test-result').hidden = false;
  }, {engine, test: true});
};

function renderModels() {
  const select = $('model-choices');
  const query = $('model-filter').value.trim().toLowerCase();
  const current = savedModel();
  const visible = modelCatalog.filter(model => (model.name + ' ' + model.id).toLowerCase().includes(query));
  select.replaceChildren(new Option(tr("Select a model"), ''), ...visible.map(model =>
    new Option(model.name === model.id ? model.id : model.name + ' · ' + model.id, model.id)));
  select.value = current;
  if (!select.value) select.selectedIndex = 0;
  select.disabled = !visible.length;
  $('model-filter-group').hidden = modelCatalog.length < 2;
  if (modelListLoaded) {
    $('model-status').textContent = !modelCatalog.length ?
      ($('provider').value === 'local' ? tr("Ollama has no installed models. Download one, then reload the list.") : tr("The provider returned no models.")) :
      query && !visible.length ? tr("No models match your search.") : tr("Models found: {n}", {n: visible.length});
    if (current && !modelCatalog.some(model => model.id === current)) {
      $('model-status').textContent += tr(" · Previously selected: ") + current;
    }
  }
}

function resetModelList() {
  modelRequest++;
  modelCatalog = [];
  modelListLoaded = false;
  $('refresh-models').disabled = false;
  $('model-filter').value = '';
  renderModels();
  $('model-status').textContent = $('provider').value === 'local' ?
    tr("Load the models installed in Ollama.") : tr("Enter an API key, then select Load models.");
}

function showProvider() {
  const local = $('provider').value === 'local';
  clearModelTest();
  $('ollama-help').hidden = !local;
  $('remote-settings').hidden = local;
  $('free-router-help').hidden = $('provider').value !== 'openrouter';
  $('manual-model').hidden = local;
  $('manual-model').open = false;
  $('provider-key').value = '';
  $('model').value = savedModel();
  resetModelList();
}

async function refreshModels() {
  const provider = $('provider').value;
  const key = $('provider-key').value.trim();
  if (provider !== 'local' && !key) {
    $('model-status').textContent = tr("Enter an API key, then select Load models.");
    $('provider-key').focus();
    return;
  }
  const request = ++modelRequest;
  const button = $('refresh-models');
  button.disabled = true;
  $('model-status').textContent = tr("Loading models…");
  try {
    const {models} = await api('/api/models', JSON.stringify({provider, apiKey: key}),
      {'Content-Type': 'application/json'});
    if (request !== modelRequest) return;
    modelCatalog = models;
    modelListLoaded = true;
    renderModels();
  } catch (error) {
    if (request === modelRequest) $('model-status').textContent = error.message;
  } finally {
    if (request === modelRequest) button.disabled = false;
  }
}

$('provider').value = localStorage.getItem('sinwa-provider') || 'openrouter';
if (!$('provider').value) $('provider').value = 'local';
$('provider').onchange = () => {
  localStorage.setItem('sinwa-provider', $('provider').value);
  showProvider();
  if ($('provider').value === 'local') void refreshModels();
};
$('provider-key').oninput = () => { clearModelTest(); resetModelList(); };
$('refresh-models').onclick = refreshModels;
$('model-filter').oninput = renderModels;
$('model-choices').onchange = () => {
  clearModelTest();
  $('model').value = $('model-choices').value;
  localStorage.setItem('sinwa-model-' + $('provider').value, $('model').value);
  if (native && $('provider').value === 'local') void syncShortcutMode();
};
$('model').oninput = () => {
  clearModelTest();
  localStorage.setItem('sinwa-model-' + $('provider').value, $('model').value.trim());
  renderModels();
};
showProvider();

for (const id of ['detect-meetings', 'auto-meeting', 'auto-transcribe', 'auto-summary', 'include-live-caption', 'include-live-speakers', 'include-native-audio', 'auto-title-hints']) {
  const saved = localStorage.getItem('sinwa-' + id);
  $(id).checked = saved === '1' || (saved === null && id === 'auto-transcribe');
  $(id).onchange = () => {
    localStorage.setItem('sinwa-' + id, $(id).checked ? '1' : '0');
    if (id === 'auto-meeting' && $(id).checked) {
      $('detect-meetings').checked = true;
      localStorage.setItem('sinwa-detect-meetings', '1');
    }
    if (id === 'auto-summary' && $(id).checked) {
      $('auto-transcribe').checked = true;
      localStorage.setItem('sinwa-auto-transcribe', '1');
    }
    if (id === 'auto-transcribe' && !$(id).checked) {
      $('auto-summary').checked = false;
      localStorage.setItem('sinwa-auto-summary', '0');
    }
    if ((id === 'detect-meetings' || id === 'auto-meeting') && !$(id).checked && capture?.automatic) finishMic(false);
    if (id === 'auto-title-hints') meetingSignal(meetingCandidates);
  };
}
$('pair-meet').onclick = async () => {
  try {
    const pairing = await api('/api/meet/pair');
    $('meet-pair-code').hidden = false;
    $('meet-pair-code').value = JSON.stringify(pairing);
    $('meet-pair-code').select();
    status(tr("Copy the pairing code into the Sinwa Meet extension."));
  } catch (error) {
    status(error.message, true);
  }
};
const liveTranslation = $('live-translation-language');
liveTranslation.value = localStorage.getItem('sinwa-live-translation') || '';
liveTranslation.onchange = () => localStorage.setItem('sinwa-live-translation', liveTranslation.value);

$('meeting-limit').value = localStorage.getItem('sinwa-meeting-limit') || '60';
$('meeting-limit').onchange = () => localStorage.setItem('sinwa-meeting-limit', $('meeting-limit').value);
$('open-detected').onclick = () => openPanel('meetings');

const summaryDefault = $('summary-language-default');
summaryDefault.value = localStorage.getItem('sinwa-summary-language') === 'en' ? 'en' : 'th';
$('summary-language').value = summaryDefault.value;
summaryDefault.onchange = () => {
  localStorage.setItem('sinwa-summary-language', summaryDefault.value);
  $('summary-language').value = summaryDefault.value;
};

function meetingSignal(windows) {
  meetingCandidates = typeof windows === 'string' ? (windows ? [{id: windows, app: windows}] : []) : windows;
  const candidates = $('detect-meetings').checked ? meetingCandidates : [];
  const eligible = candidates.filter(candidate => candidate.confirmed !== false || $('auto-title-hints').checked);
  if (capture?.automatic && !eligible.some(candidate => candidate.id === capture.meetingId)) finishMic(false);
  const selected = eligible.length === 1 ? eligible[0] : undefined;
  const display = selected || (candidates.length === 1 ? candidates[0] : undefined);
  const name = selected?.app || '';
  const id = selected?.id || '';
  if (id !== detectedMeetingId) {
    detectedMeetingId = id;
    detectedMeeting = name;
    autoAttempted = false;
  }
  $('meeting-detected').hidden = !candidates.length;
  const canAutoRecord = selected && $('auto-meeting').checked && !autoAttempted &&
    !capture && !nativeActive && !job && !requestingMic;
  const blocked = canAutoRecord && hasUnsavedRecording();
  const hint = blocked ? "Detected a {name} window. Save the previous audio before recording." :
    display?.confirmed ? "Joined a Google Meet call" : "Detected a {name} window";
  setText('meeting-detected-label', display ? tr(hint, {name: display.app}) : candidates.length > 1 ?
    tr("Several meeting windows were detected. Start recording manually.") : '');
  if (blocked) {
    $('recording-protection').hidden = false;
  } else if (canAutoRecord) {
    autoAttempted = true;
    openPanel('meetings');
    void toggleMic(true, true);
  }
}

async function textTask(button, task, text, output, isCurrent = () => true, report = status) {
  if (!text.trim()) return report(tr("Enter text to continue."), true);
  if (textJobs) return report(tr("A text task is already running."), true);
  button.disabled = true;
  textJobs++;
  const id = crypto.randomUUID();
  textJobId = id;
  $('cancel-text').hidden = false;
  $('cancel-text').disabled = false;
  const stopProgress = observeProgress(id);
  renderActivity();
  report(tr("Processing text…"));
  try {
    const config = textProvider();
    if (!config) return report(tr("Text submission cancelled"));
    const data = await api('/api/text', JSON.stringify({task, text, ...config}), {
      'Content-Type': 'application/json', 'X-Job': id,
    });
    if (!isCurrent()) return report(tr("The source text changed. Run the text action again."), true);
    if (typeof data?.text !== 'string' || !data.text.trim()) {
      throw new Error(tr("The text model returned no text. Try another model."));
    }
    const result = $(output);
    result.value = data.text.trim();
    result.hidden = $(output + '-label').hidden = false;
    if (output === 'document-draft') $('document-download').hidden = false;
    if (!result.closest('.panel')?.hidden && [document.body, button].includes(document.activeElement)) {
      result.scrollIntoView({block: 'nearest'});
    }
    if (report === status) finished();
    report(tr("Text processing complete"));
  } catch (error) {
    report(error.message, true);
  } finally {
    stopProgress();
    textJobs--;
    textJobId = undefined;
    $('cancel-text').hidden = true;
    renderActivity();
    button.disabled = false;
  }
}

for (const button of document.querySelectorAll('[data-panel]')) {
  button.onclick = () => openPanel(button.dataset.panel);
}
for (const field of ['vocabulary']) {
  $(field).value = localStorage.getItem('sinwa-' + field) || '';
  $(field).oninput = () => localStorage.setItem('sinwa-' + field, $(field).value);
}

const dictionaryField = $('name-dictionary');
dictionaryField.value = localStorage.getItem('sinwa-name-dictionary') || '';
const dictionaryUndo = new Map();

function resetDictionaryUndo(view) {
  dictionaryUndo.delete(view);
  $('undo-' + view + '-words').hidden = true;
}

function nameRules() {
  const corrections = new Map();
  for (const line of dictionaryField.value.split('\n')) {
    const parts = line.split('=>').map(part => part.trim());
    if (parts.length === 2 && parts[0] && parts[1] && parts[0] !== parts[1]) {
      corrections.set(parts[0], parts[1]);
    }
  }
  return corrections;
}

function refreshDictionary() {
  const enabled = nameRules().size > 0;
  for (const view of ['dictation', 'meeting']) {
    $(view + '-dictionary').hidden = !enabled && !dictionaryUndo.has(view);
    $('review-' + view + '-words').disabled = !enabled;
  }
}

dictionaryField.oninput = () => {
  localStorage.setItem('sinwa-name-dictionary', dictionaryField.value);
  refreshDictionary();
};
refreshDictionary();

function editDictionaryText(field, text) {
  field.value = text;
  field.dispatchEvent(new Event('input', {bubbles: true}));
}

for (const view of ['dictation', 'meeting']) {
  $('review-' + view + '-words').onclick = () => {
    const rules = nameRules();
    if (!rules.size) return;
    const escaped = term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const alternatives = [...rules.keys()].sort((a, b) => b.length - a.length).map(term => {
      const boundary = '[\\p{L}\\p{M}\\p{N}_]';
      return (/^\p{Script=Latin}|^\p{N}/u.test(term) ? '(?<!' + boundary + ')' : '') + escaped(term) +
        (/\p{Script=Latin}$|\p{N}$/u.test(term) ? '(?!' + boundary + ')' : '');
    });
    const pattern = new RegExp(alternatives.join('|'), 'gu');
    const matched = new Set();
    const fields = view === 'dictation' ? [$('dictated')] : [...$('rows').querySelectorAll('textarea')];
    const edits = fields.map(field => {
      const before = field.value;
      const after = before.replace(pattern, term => {
        matched.add(term);
        return rules.get(term);
      });
      return {field, before, after};
    }).filter(edit => edit.before !== edit.after);
    if (!edits.length) return status(tr("No name corrections match this transcript."));
    const preview = [...matched].slice(0, 12).map(term => term + ' → ' + rules.get(term)).join('\n');
    if (!window.confirm(tr("Apply these name corrections?") + '\n\n' + preview +
      (matched.size > 12 ? '\n' + tr("More matching corrections will also be applied.") : ''))) return;
    for (const edit of edits) editDictionaryText(edit.field, edit.after);
    dictionaryUndo.set(view, edits);
    $('undo-' + view + '-words').hidden = false;
  };
  $('undo-' + view + '-words').onclick = () => {
    const edits = dictionaryUndo.get(view) || [];
    for (const edit of edits) {
      if (edit.field.isConnected && edit.field.value === edit.after) editDictionaryText(edit.field, edit.before);
    }
    resetDictionaryUndo(view);
    refreshDictionary();
  };
}

$('mic').onclick = () => toggleMic();
$('record-meeting').onclick = () => toggleMic(true);
$('replace-recording').onclick = () => toggleMic(true, false, true);

async function renderDrafts() {
  const select = $('recording-drafts');
  try {
    const drafts = await listDrafts();
    const visible = drafts.filter(draft => !activeDrafts.has(draft.id) && (draft.id !== recordingDraftId || recordingDownloadRequested))
      .sort((left, right) => right.created - left.created);
    select.replaceChildren(...visible.map(draft => new Option(draft.name, draft.id)));
    $('recovery-recordings').hidden = !visible.length;
  } catch {
    $('recovery-recordings').hidden = true;
  }
}

$('recover-recording').onclick = async () => {
  if (capture || requestingMic) return;
  if (hasUnsavedRecording()) {
    status(tr("Save the current files before starting another recording."), true);
    return;
  }
  const id = $('recording-drafts').value;
  try {
    const file = await restoreDraft(id);
    if (capture || requestingMic || hasUnsavedRecording()) return;
    recordingFile = file;
    recordingDraftId = id;
    recordingDownloadRequested = false;
    recordingTracks = [];
    recordingVideo = undefined;
    recordingLoopback = undefined;
    $('save-native-audio').hidden = true;
    $('save-tracks').hidden = $('save-video').hidden = true;
    $('save-recording').hidden = $('transcribe-recording').hidden = false;
    $('transcribe-recording').disabled = false;
    status(tr("Audio recovered. Download it or transcribe the recording."));
    await renderDrafts();
  } catch (error) {
    status(error.message, true);
  }
};

$('delete-recording-draft').onclick = async () => {
  const id = $('recording-drafts').value;
  if (!id || !window.confirm(tr("Delete this recovery copy?"))) return;
  try {
    await removeDraft(id);
    await renderDrafts();
  } catch (error) {
    status(error.message, true);
  }
};

function hasUnsavedRecording() {
  return (recordingFile && !recordingDownloadRequested) || (recordingVideo && !videoDownloadRequested) ||
    (recordingLoopback && !loopbackDownloadRequested);
}

function downloadFile(file, name) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let systemClipState = {enabled: false, items: []};

async function systemClips(action = 'list', data) {
  const state = await desktopCommand('clipboard-' + action, data);
  if (!state || !Array.isArray(state.items)) return;
  systemClipState = state;
  $('keep-system-clips').checked = state.enabled;
  renderSystemClips();
  if (action === 'copy') status(tr("Copied to clipboard"));
}

function renderSystemClips() {
  const list = $('system-clip-list');
  const query = $('search-clips').value.trim().toLocaleLowerCase();
  list.replaceChildren();
  for (const clip of systemClipState.items) {
    const item = document.createElement('li');
    const preview = document.createElement('p');
    preview.textContent = clip.preview || tr(clip.kind === 'image' ? "Image from clipboard" : "Files from clipboard");
    if (query && !preview.textContent.toLocaleLowerCase().includes(query)) continue;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = tr("Copy");
    copy.onclick = () => systemClips('copy', {id: clip.id});
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = tr("Delete");
    remove.onclick = () => systemClips('delete', {id: clip.id});
    item.append(preview, copy, remove);
    list.append(item);
  }
  $('clear-system-clips').disabled = !systemClipState.items.length;
}

$('keep-system-clips').onchange = () => systemClips('enable', {enabled: $('keep-system-clips').checked});
$('refresh-system-clips').onclick = () => systemClips();
$('clear-system-clips').onclick = () => systemClips('clear');

const clipStore = (mode, action) => localLibrary('clips', mode, action);
const keepClips = $('keep-clips');
keepClips.checked = localStorage.getItem('sinwa-keep-clips') === '1';
$('clip-capture').hidden = !keepClips.checked;
keepClips.onchange = () => {
  localStorage.setItem('sinwa-keep-clips', keepClips.checked ? '1' : '0');
  $('clip-capture').hidden = !keepClips.checked;
  if (!keepClips.checked) $('clip-entry').value = '';
};

async function renderClips() {
  try {
    const clips = await clipStore('readonly', store => store.getAll());
    const query = $('search-clips').value.trim().toLocaleLowerCase();
    const list = document.createDocumentFragment();
    let count = 0;
    for (const clip of clips.sort((a, b) => b.created - a.created)) {
      if (!(clip.text || clip.name).toLocaleLowerCase().includes(query)) continue;
      const item = document.createElement('li');
      const title = document.createElement('p');
      title.textContent = clip.text || clip.name;
      const action = document.createElement('button');
      action.type = 'button';
      const canCopy = Boolean(clip.text || (clip.file?.type === 'image/png' && window.ClipboardItem && navigator.clipboard?.write));
      action.textContent = tr(canCopy ? 'Copy' : 'Download');
      action.onclick = async () => {
        try {
          if (clip.text) await navigator.clipboard.writeText(clip.text);
          else if (canCopy) await navigator.clipboard.write([new ClipboardItem({'image/png': clip.file})]);
          else downloadFile(clip.file, clip.name);
          if (canCopy) status(tr("Copied to clipboard"));
        } catch {
          if (clip.file) downloadFile(clip.file, clip.name);
          else status(tr("Could not copy this clip."), true);
        }
      };
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = tr('Delete');
      remove.onclick = async () => {
        try {
          await clipStore('readwrite', store => store.delete(clip.id));
          await renderClips();
        } catch {
          status(tr("Could not change saved clips."), true);
        }
      };
      item.append(title, action, remove);
      list.append(item);
      count++;
    }
    $('clip-list').replaceChildren(list);
    $('clips-empty').hidden = Boolean(count);
    $('clear-clips').disabled = !clips.length;
  } catch {
    status(tr("Could not open saved clips."), true);
  }
}

async function addClip(text, file) {
  if (!keepClips.checked || (!text.trim() && !file)) return;
  if (text.length > 100_000 || file?.size > 25 * 1024 * 1024) {
    return status(tr("Clip is too large."), true);
  }
  try {
    const clip = {id: crypto.randomUUID(), created: Date.now(), text, file, name: file?.name || ''};
    await clipStore('readwrite', store => store.add(clip));
    $('clip-entry').value = '';
    await renderClips();
  } catch {
    status(tr("Could not change saved clips."), true);
  }
}

$('add-clip').onclick = () => addClip($('clip-entry').value);
$('choose-clip-file').onclick = () => $('clip-file').click();
$('clip-file').onchange = event => {
  const file = event.target.files[0];
  if (file) void addClip('', file);
  event.target.value = '';
};
$('clip-entry').onpaste = event => {
  const file = event.clipboardData?.files[0];
  if (!file) return;
  event.preventDefault();
  void addClip('', file);
};
$('search-clips').oninput = () => {
  void renderClips();
  if (native) renderSystemClips();
};
$('clear-clips').onclick = async () => {
  if (!window.confirm(tr("Delete all saved clips on this device?"))) return;
  try {
    await clipStore('readwrite', store => store.clear());
    await renderClips();
  } catch {
    status(tr("Could not change saved clips."), true);
  }
};

$('export-media').onclick = () => {
  const file = playbackFile();
  if (!file) return;
  downloadFile(file, file.name);
  if (file === recordingVideo) videoDownloadRequested = true;
  if (file === recordingFile) recordingDownloadRequested = true;
};
$('share-media').onclick = async () => {
  const file = playbackFile();
  if (!file || !navigator.canShare?.({files: [file]})) return;
  try {
    await navigator.share({files: [file]});
  } catch (error) {
    if (error.name !== 'AbortError') status(tr("Could not share this recording. Download it instead."), true);
  }
};
$('capture-frame').onclick = () => {
  const video = $('video-player');
  if (video.readyState < 2 || !video.videoWidth) return status(tr("Wait for the video to load."));
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  const name = meetingName + '-frame.png';
  canvas.toBlob(blob => { if (blob) downloadFile(blob, name); }, 'image/png');
};

$('save-recording').onclick = () => {
  if (!recordingFile) return;
  downloadFile(recordingFile, recordingFile.name);
  recordingDownloadRequested = true;
  void renderDrafts();
  if (!hasUnsavedRecording()) $('recording-protection').hidden = true;
  status(tr("Audio download requested. Check your downloads."));
  // Saving must never start the microphone in the same detected call.
  if (detectedMeeting) autoAttempted = true;
};
$('save-native-audio').onclick = async () => {
  const output = recordingLoopback;
  if (!output) return;
  try {
    const response = await fetch('/api/desktop/loopback-download', {
      method: 'POST',
      headers: {'X-Sinwa-Token': (await session).token || '', 'Content-Type': 'application/json'},
      body: JSON.stringify({id: output.id}),
    });
    if (!response.ok) throw new Error(tr("The Windows audio track is no longer available."));
    downloadFile(await response.blob(), 'meeting-windows-audio.wav');
    if (recordingLoopback === output) loopbackDownloadRequested = true;
    if (!hasUnsavedRecording()) $('recording-protection').hidden = true;
  } catch (error) {
    status(error.message, true);
  }
};
$('save-video').onclick = () => {
  if (!recordingVideo) return;
  downloadFile(recordingVideo, recordingVideo.name);
  videoDownloadRequested = true;
  if (!hasUnsavedRecording()) $('recording-protection').hidden = true;
  if (detectedMeeting) autoAttempted = true;
};
$('save-tracks').onchange = () => {
  const index = Number($('save-tracks').value) - 1;
  const track = recordingTracks[index];
  if (track?.size) {
    downloadFile(track, (index === 0 ? 'microphone' : 'shared-audio')
      + (track.type.includes('mp4') ? '.m4a' : '.webm'));
  }
  $('save-tracks').value = '';
};
$('stop').onclick = () => capture ? finishMic(false) : nativeActive && desktopCommand('record');
$('discard').onclick = () => capture ? finishMic(true) : nativeActive && desktopCommand('discard');
$('mic-import').onclick = () => $('mic-file').click();
$('mic-file').onchange = () => {
  if ($('mic-file').files[0]) transcribe($('mic-file').files[0], false, showDictation, {engine: activeAsrEngine});
  $('mic-file').value = '';
};
async function processMeeting(file, automaticSummary = false) {
  if (!file) return status(tr("Choose a meeting file."), true);
  const recorded = file === recordingFile;
  const media = {primary: file, video: recorded ? recordingVideo : undefined,
    draftId: recorded ? recordingDraftId : undefined};
  const done = await transcribe(file, true, data => showMeeting(data, media),
    {engine: activeAsrEngine, loopback: recorded ? recordingLoopback : undefined});
  if (!done || !automaticSummary || !rows.some(row => row.text.trim())) return;
  const model = savedModel('local');
  if (!model) return status(tr("Transcript ready. Select a local Ollama model to summarize."));
  await summarizeMeeting({localModel: model, language: summaryDefault.value});
}

$('process-meeting').onclick = () => processMeeting($('meeting-file').files[0]);
$('transcribe-recording').onclick = () => processMeeting(recordingFile);
$('cancel-job').onclick = async () => {
  const current = job;
  if (!current) return;
  current.cancelled = true;
  status(tr("Cancelling…"));
  try {
    await api('/api/cancel/' + current.id);
    status(tr("Transcription cancelled"));
  } catch (error) {
    current.cancelled = false;
    status(error.message, true);
  }
};
async function copyDictationField(field) {
  try {
    await navigator.clipboard.writeText(field.value);
    status(tr("Copied to clipboard"));
  } catch {
    field.select();
    status(tr("Text selected. Press Ctrl+C to copy."), true);
  }
}
$('copy').onclick = () => copyDictationField($('dictated'));
for (const button of document.querySelectorAll('[data-result]')) {
  button.onclick = () => copyDictationField($(button.dataset.result));
}
function transformDictation(button, task, output) {
  status('');
  const source = $('dictated').value;
  const revision = dictationRevision;
  const requestedLanguage = translationRevision;
  const report = (message, error) => {
    const feedback = $('dictation-text-status');
    feedback.hidden = false;
    feedback.classList.toggle('error', Boolean(error));
    setText(feedback.id, localizeMessage(message));
  };
  return textTask(button, task, source, output, () => revision === dictationRevision &&
    source === $('dictated').value && (task === 'polish' || requestedLanguage === translationRevision), report);
}
$('polish').onclick = () => transformDictation($('polish'), 'polish', 'polished');
$('translate').onclick = () => transformDictation($('translate'), $('language').value, 'translation');
$('language').addEventListener('change', clearDictationTranslation);
$('dictated').addEventListener('input', clearDictationTransforms);
$('draft-document').onclick = () => {
  const instructions = $('document-instructions').value.trim();
  if (!instructions) return status(tr("Describe the document you want to draft."), true);
  const prompt = JSON.stringify({instructions, source: $('dictated').value});
  return textTask($('draft-document'), 'document', prompt, 'document-draft');
};
$('document-download').onclick = () => {
  const text = $('document-draft').value.trim();
  if (text) downloadFile(new Blob([text + '\n'], {type: 'text/markdown;charset=utf-8'}), 'sinwa-draft.md');
};

$('draft-follow-up').onclick = () => {
  const source = $('summary').value.trim();
  if (!source) return status(tr("Review a meeting summary before drafting a follow-up."), true);
  const id = meetingId;
  const instructions = "Write a short follow-up email body using this reviewed meeting summary. " +
    $('follow-up-instructions').value.trim();
  return textTask($('draft-follow-up'), 'document', JSON.stringify({instructions, source}),
    'follow-up-draft', () => id === meetingId && $('summary').value.trim() === source);
};
$('copy-follow-up').onclick = async () => {
  const field = $('follow-up-draft');
  try {
    await navigator.clipboard.writeText(field.value);
    status(tr("Copied to clipboard"));
  } catch {
    field.select();
    status(tr("Text selected. Press Ctrl+C to copy."), true);
  }
};
$('open-follow-up').onclick = async () => {
  const body = $('follow-up-draft').value.trim();
  if (!body) return status(tr("Enter text to continue."), true);
  const recipient = $('follow-up-to').value.trim();
  const subject = $('follow-up-subject').value.trim();
  if (await desktopCommand('open-email-draft', {recipient, subject, body})) {
    status(tr("Draft opened in your email app."));
  }
};

$('translate-meeting').onclick = () => {
  if (!rows.some(row => row.text.trim())) return status(tr("Enter text to continue."), true);
  const original = rows;
  const text = meetingText('txt');
  return textTask($('translate-meeting'), $('meeting-language').value, text, 'meeting-translation',
    () => rows === original && meetingText('txt') === text);
};
function showSummary(text, sources) {
  const sourceList = $('summary-sources');
  sourceList.replaceChildren();
  summarySources = sources;
  for (const item of sources) {
    const block = document.createElement('div');
    block.className = 'summary-source';
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.textContent = time(item.start);
    jump.onclick = () => {
      const row = $('rows').children[item.row - 1];
      row.scrollIntoView({block: 'center'});
      row.querySelector('textarea').focus({preventScroll: true});
      if (!meetingPlayer().hidden) meetingPlayer().currentTime = item.start;
    };
    const quote = document.createElement('span');
    quote.textContent = item.quote;
    block.append(jump, quote);
    sourceList.append(block);
  }
  sourceList.hidden = !sources.length;
  $('summary').value = text;
  $('export-summary').hidden = $('summary').hidden = $('summary-label').hidden = !text;
}

async function summarizeMeeting({localModel, language = $('summary-language').value} = {}) {
  if (textJobs) return status(tr("A text task is already running."), true);
  const snapshot = rows;
  const transcript = rows.map(({start, text}) => ({start, text}));
  if (!transcript.some(row => row.text.trim())) return status(tr("Enter text to continue."), true);
  const button = $('summarize');
  button.disabled = true;
  textJobs++;
  const id = crypto.randomUUID();
  textJobId = id;
  $('cancel-text').hidden = false;
  $('cancel-text').disabled = false;
  const stopProgress = observeProgress(id);
  renderActivity();
  status(tr("Summarizing and checking sources…"));
  try {
    const config = localModel ? {provider: 'local', model: localModel} : textProvider();
    if (!config) return status(tr("Transcript submission cancelled"));
    const data = await api('/api/text', JSON.stringify({
      task: 'summary', rows: transcript, language, ...config,
    }), {'Content-Type': 'application/json', 'X-Job': id});
    if (rows !== snapshot || rows.some((row, i) => row.text !== transcript[i].text)) {
      return status(tr("The transcript changed. Generate the summary again."));
    }
    const lines = data.items.map(item => {
      const label = item.kind === 'decision' ? tr("Decision") : tr("Action item");
      return `${label} [${time(item.start)}] ${item.text}`;
    });
    showSummary(lines.join('\n') || tr("No supported decisions or action items were found."), data.items);
    finished();
    status(data.rejected ? tr("Excluded {n} items without verified sources", {n: data.rejected}) :
      tr("Summary and sources are ready for review."));
  } catch (error) {
    status(error.message, true);
  } finally {
    stopProgress();
    textJobs--;
    textJobId = undefined;
    $('cancel-text').hidden = true;
    renderActivity();
    button.disabled = false;
  }
}
$('summarize').onclick = () => summarizeMeeting();
$('export-summary').onclick = () => {
  const text = $('summary').value.trim();
  if (text) downloadFile(new Blob([text + '\n'], {type: 'text/plain;charset=utf-8'}), meetingName + '-summary.txt');
};
$('export').onclick = () => {
  const format = $('format').value;
  const url = URL.createObjectURL(new Blob([meetingText(format)], {type: 'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = meetingName + '.' + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const meetingDevice = $('meeting-device');
const savedMeetingDevice = localStorage.getItem('sinwa-meeting-device');
if (savedMeetingDevice) {
  const saved = new Option(tr("Previously selected microphone"), savedMeetingDevice);
  saved.dataset.i18n = "Previously selected microphone";
  meetingDevice.add(saved);
  meetingDevice.value = savedMeetingDevice;
}
meetingDevice.onchange = () => localStorage.setItem('sinwa-meeting-device', meetingDevice.value);

async function refreshMicrophones(select) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio: true});
    const devices = await navigator.mediaDevices.enumerateDevices();
    const selected = select.value;
    const defaultOption = new Option(tr("System default microphone"), '');
    defaultOption.dataset.i18n = "System default microphone";
    select.replaceChildren(defaultOption);
    for (const device of devices.filter(item => item.kind === 'audioinput' && item.deviceId !== 'default')) {
      if (device.deviceId) select.add(new Option(device.label || tr("Microphone"), device.deviceId));
    }
    if (selected && ![...select.options].some(option => option.value === selected)) {
      const unavailable = new Option(tr("Previously selected microphone"), selected);
      unavailable.dataset.i18n = "Previously selected microphone";
      select.add(unavailable);
    }
    select.value = selected;
  } catch (error) {
    status(error.message, true);
  } finally {
    stream?.getTracks().forEach(track => track.stop());
  }
}

$('devices').onclick = () => refreshMicrophones($('device'));
$('meeting-devices').onclick = () => refreshMicrophones(meetingDevice);

document.addEventListener('keydown', event => {
  if (!native && !event.repeat && event.altKey && event.shiftKey && event.code === 'KeyD') {
    event.preventDefault();
    openPanel('dictation');
    toggleMic();
  }
});

const historyKey = 'sinwa-meetings';

function savedMeetings() {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function renderHistory() {
  const saved = savedMeetings();
  $('saved-card').hidden = !saved.length;
  $('export-history').disabled = !saved.length;
  $('saved-meetings').replaceChildren(...saved.map(item => new Option(item.name, item.id)));
}

function readMeetingNotes(notes, transcript) {
  const summary = typeof notes?.summary === 'string' ? notes.summary : '';
  const translation = typeof notes?.translation === 'string' ? notes.translation : '';
  const sources = [];
  if (summary && Array.isArray(notes?.sources)) {
    const normalize = text => text.normalize('NFC').trim().replace(/\s+/g, ' ');
    for (const entry of notes.sources) {
      const row = Number.isInteger(entry?.row) && transcript[entry.row - 1];
      const quote = typeof entry?.quote === 'string' ? normalize(entry.quote) : '';
      if (row && quote.length >= 4 && normalize(row.text).includes(quote)) {
        sources.push({row: entry.row, start: row.start, quote: entry.quote});
      }
    }
  }
  return {summary, translation, sources};
}

function readHistoryArchive(value) {
  const invalid = () => new Error(tr("Invalid or unsupported Sinwa history file."));
  if (value?.format !== historyKey || value.version !== 1 || !Array.isArray(value.meetings)) {
    throw invalid();
  }
  return value.meetings.map(meeting => {
    if (typeof meeting?.id !== 'string' || !meeting.id || meeting.id.length > 100
        || typeof meeting.name !== 'string' || meeting.name.length > 1024
        || !Array.isArray(meeting.rows) || !meeting.rows.length) throw invalid();
    const rows = meeting.rows.map(row => {
      if (!Number.isFinite(row?.start) || !Number.isFinite(row.end) || row.start < 0
          || row.end < row.start || typeof row.speaker !== 'string' || typeof row.text !== 'string'
          || (row.speakerId !== undefined && typeof row.speakerId !== 'string')) throw invalid();
      return {start: row.start, end: row.end, speaker: row.speaker, speakerId: row.speakerId, text: row.text};
    });
    return {id: meeting.id, name: meeting.name, rows, notes: readMeetingNotes(meeting.notes, rows)};
  });
}

$('export-history').onclick = () => {
  const meetings = savedMeetings().map(({draftId, ...meeting}) => meeting);
  const archive = {format: historyKey, version: 1, meetings};
  downloadFile(new Blob([JSON.stringify(archive)], {type: 'application/json'}), 'sinwa-meetings.json');
};
$('import-history').onclick = () => $('history-file').click();
$('history-file').onchange = async () => {
  const input = $('history-file');
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error(tr("The history file must be 5 MB or smaller."));
    const imported = readHistoryArchive(JSON.parse(await file.text()));
    const saved = savedMeetings();
    const ids = new Set(saved.map(item => item.id));
    let added = 0;
    for (const item of imported) {
      if (ids.has(item.id)) continue;
      saved.push(item);
      ids.add(item.id);
      added++;
    }
    localStorage.setItem(historyKey, JSON.stringify(saved));
    renderHistory();
    status(tr("Imported {added} items; skipped {skipped} existing items", {added, skipped: imported.length - added}));
  } catch (error) {
    status(error.name === 'SyntaxError' ? tr("The Sinwa history file contains invalid JSON.") : error.message, true);
  }
};

$('save').onclick = async () => {
  if ($('delete-saved').disabled) return;
  $('save').disabled = true;
  try {
    const id = meetingId;
    const media = reviewMedia;
    const video = reviewVideo;
    const draftId = reviewDraftId;
    const name = meetingName;
    const notes = {
      summary: $('summary').value, translation: $('meeting-translation').value, sources: summarySources,
    };
    const record = {id, name, rows: rows.map(row => ({...row})), notes, ...(draftId ? {draftId} : {})};
    const retain = $('retain-media').checked && media;
    if (retain) {
      await meetingMedia('readwrite', store => store.put(video ? {primary: media, video} : media, id));
    }
    const saved = savedMeetings().filter(item => item.id !== id);
    saved.unshift(record);
    localStorage.setItem(historyKey, JSON.stringify(saved));
    renderHistory();
    if (retain) {
      if (media === recordingFile) recordingDownloadRequested = true;
      if (video && video === recordingVideo) videoDownloadRequested = true;
      if (draftId) {
        await finishingDrafts.get(draftId);
        try {
          await removeDraft(draftId);
        } catch {
          void renderDrafts();
          return status(tr("Meeting saved. Its recovery copy could not be removed."), true);
        }
        void renderDrafts();
      }
    }
    status(tr(retain ? "Meeting and recording saved on this device." :
      "Meeting saved to history. Save the audio separately."));
  } catch (error) {
    status(error.message, true);
  } finally {
    $('save').disabled = false;
  }
};

$('open-saved').onclick = async () => {
  const saved = savedMeetings().find(item => item.id === $('saved-meetings').value);
  if (!saved) return;
  const request = ++historyOpenRequest;
  let media;
  try {
    media = await meetingMedia('readonly', store => store.get(saved.id));
  } catch {
    // The transcript may still be read when this OS profile cannot open the media store.
  }
  if (request === historyOpenRequest) showMeeting(saved, media instanceof Blob ? {primary: media} : media || {}, saved);
};

function recordingStem(name) {
  if (typeof name !== 'string') return;
  const stem = name.replace(/(?:-screen)?\.(?:webm|m4a|mp4)$/i, '').replace(/-screen$/, '');
  return /^meeting-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z$/.test(stem) ? stem : undefined;
}

async function linkedDraftId(saved) {
  if (saved.draftId) return saved.draftId;
  // Older entries have no ID. A name match alone needs an explicit choice.
  const stem = recordingStem(saved.name);
  if (!stem || savedMeetings().some(other => other.id !== saved.id && recordingStem(other.name) === stem)) return;
  const drafts = (await listDrafts()).filter(draft => recordingStem(draft.name) === stem);
  if (drafts.length !== 1) return;
  const media = await meetingMedia('readonly', store => store.get(saved.id));
  if (media instanceof Blob && recordingStem(media.name) === stem) return drafts[0].id;
  if (window.confirm(tr("This older meeting has a recovery copy with the same name. Delete it too?"))) return drafts[0].id;
}

$('delete-saved').onclick = async () => {
  const id = $('saved-meetings').value;
  const saved = savedMeetings().find(entry => entry.id === id);
  if (!saved || $('save').disabled) return;
  let draftId;
  $('delete-saved').disabled = true;
  try {
    draftId = await linkedDraftId(saved);
    await finishingDrafts.get(draftId);
    await removeMeetingMedia(id, draftId);
    localStorage.setItem(historyKey, JSON.stringify(savedMeetings().filter(item => item.id !== id)));
  } catch {
    status(tr("Could not remove the local recording."), true);
    return;
  } finally {
    $('delete-saved').disabled = false;
  }
  if (draftId && recordingDraftId === draftId) {
    const output = recordingLoopback;
    recordingDraftId = recordingFile = recordingVideo = recordingLoopback = undefined;
    recordingTracks = [];
    for (const control of ['save-recording', 'transcribe-recording', 'save-native-audio', 'save-video',
      'save-tracks', 'recording-protection']) $(control).hidden = true;
    if (output) void api('/api/desktop/loopback-stop', JSON.stringify({id: output.id, discard: true}))
      .catch(error => status(error.message, true));
  }
  if (meetingId === id) {
    reviewMedia = reviewVideo = reviewDraftId = undefined;
    updateMeetingPlayback();
    $('review').hidden = true;
  }
  renderHistory();
  void renderDrafts();
  status(tr("Saved item deleted"));
};

renderHistory();

async function desktopCommand(action, data) {
  try {
    return await api('/api/desktop/' + action, data && JSON.stringify(data),
      {'Content-Type': 'application/json'});
  } catch (error) {
    status(error.message, true);
    return null;
  }
}

function syncShortcutMode() {
  return desktopCommand('settings', {shortcut_mode: $('shortcut-mode').value, shortcut_model: savedModel('local')});
}

$('save-shortcut-presets').onclick = async () => {
  const presets = [1, 2, 3].map(i => ({
    instruction: $('preset-instruction-' + i).value,
    window: $('preset-window-' + i).value,
  }));
  if (await desktopCommand('settings', {shortcut_presets: JSON.stringify(presets), shortcut_model: savedModel('local')})) {
    status(tr("Dictation presets saved."));
  }
};

$('shortcut-mode').onchange = syncShortcutMode;
$('dictation-recognition').onchange = async () => {
  const input = $('dictation-recognition');
  const previous = input.dataset.savedMode;
  input.disabled = true;
  if (await desktopCommand('settings', {dictation_recognition: input.value})) input.dataset.savedMode = input.value;
  else input.value = previous;
  $('dictation-silence-setting').hidden = input.value !== 'live';
  input.disabled = false;
};
for (const [field, setting, fallback] of [
  ['shortcut-activation', 'shortcut_activation', 'toggle'],
  ['shortcut-paste', 'shortcut_paste', 'auto'],
  ['dictation-silence', 'dictation_silence', 'off'],
]) {
  const input = $(field);
  input.onchange = () => desktopCommand('settings', {
    [setting]: input.type === 'checkbox' ? (input.checked ? 'on' : 'off') : input.value || fallback,
  });
}

async function pollDesktop() {
  const state = await desktopCommand('state');
  if (state) {
    const wasActive = nativeActive;
    nativeRenderer = state.renderer;
    $('native-audio-setting').hidden = !state.loopbackAvailable;
    if (state.renderer === 'qt' && !$('include-system').disabled) {
      $('include-system').checked = false;
      $('include-system').disabled = true;
      $('include-video').checked = false;
      $('include-video').disabled = true;
      $('include-system').title = tr("The backup renderer supports microphone recording and file transcription.");
    }
    nativeActive = state.active;
    nativePhase = state.recordingPhase || 'recording';
    if (wasActive && !nativeActive && state.text) finished();
    renderActivity();
    meetingSignal(state.meetingWindows ?? state.meetingApp ?? '');
    setText('shortcut', 'Ctrl + Alt + ' + state.hotkey);
    if (!nativeConfigured) {
      nativeConfigured = true;
      $('desktop-hotkey').hidden = false;
      $('shortcut-mode-settings').hidden = false;
      $('shortcut-presets-panel').hidden = false;
      if (state.shortcut_presets) {
        JSON.parse(state.shortcut_presets).forEach((preset, index) => {
          $('preset-instruction-' + (index + 1)).value = preset.instruction;
          $('preset-window-' + (index + 1)).value = preset.window;
        });
      }
      $('shortcut-mode').value = state.shortcut_mode || 'raw';
      $('shortcut-activation').value = state.shortcut_activation || 'toggle';
      $('shortcut-paste').value = state.shortcut_paste || 'auto';
      $('dictation-silence').checked = state.dictation_silence === 'on';
      const recognition = $('dictation-recognition');
      recognition.value = recognition.dataset.savedMode = state.dictation_recognition === 'live' ? 'live' : 'quality';
      $('dictation-silence-setting').hidden = recognition.value !== 'live';
      if (state.interface_language && state.interface_language !== interfaceLanguage.value) {
        void desktopCommand('settings', {interface_language: interfaceLanguage.value});
      }
      $('meeting-automation').hidden = false;
      $('meeting-microphone-settings').hidden = false;
      $('hotkey').value = state.hotkey;
      $('vocabulary').value = state.vocabulary;
      $('device-label').dataset.i18n = "Dictation microphone";
      setText('device-label', tr("Dictation microphone"));
      $('devices').hidden = true;
      $('device').replaceChildren(...state.devices.map(([name]) => new Option(tr(name), name)));
      $('device').value = state.device;
      for (const field of ['hotkey', 'vocabulary', 'device']) {
        $(field).addEventListener('change', () => desktopCommand('settings', {[field]: $(field).value}));
      }
    }
    const fallback = state.fallback || '';
    if ($('fallback-text').value !== fallback) {
      $('fallback-card').hidden = !fallback;
      $('fallback-text').value = fallback;
    }
    if (state.revision !== nativeRevision) {
      nativeRevision = state.revision;
      if (state.mode === 'app' || state.text) showDictation(state);
    }
    if (!capture) {
      lastNativeMessage = state.message;
      setText('mic-state', localizeMessage(state.message));
      setText('mic-warning', localizeMessage(state.inputWarning));
      $('mic-warning').hidden = !state.inputWarning;
      if (wasActive !== nativeActive) setMicControl(nativeActive);
      $('recording-bar').hidden = !state.active;
      setText('elapsed', state.active && state.captureStarted ?
        time((Date.now() - state.captureStarted) / 1000).slice(3) : '');
    }
  }
  setTimeout(pollDesktop, nativeActive ? 220 : document.hidden ? 1600 : 800);
}

session.then(({desktop, platform, speakerLabels}) => {
  native = Boolean(desktop);
  macos = platform === 'macos';
  if (macos) {
    setText('shortcut', 'Option + Shift + D');
    if (!navigator.mediaDevices?.getDisplayMedia) {
      for (const field of ['include-system', 'include-video']) {
        $(field).checked = false;
        $(field).disabled = true;
      }
      $('mac-screen-note').hidden = false;
    }
    if (speakerLabels === false) {
      $('include-live-speakers').checked = false;
      $('include-live-speakers').disabled = true;
      $('expected-speakers-setting').hidden = true;
      $('mac-speaker-note').hidden = false;
    }
  }
  if (native) {
    $('system-clips').hidden = false;
    $('open-follow-up').hidden = false;
    void pollDesktop();
  }
  providerReady = true;
  if (!$('settings').hidden && $('provider').value === 'local') void refreshModels();
}).catch(error => status(error.message, true));

$('copy-fallback').onclick = async () => {
  const field = $('fallback-text');
  try {
    await navigator.clipboard.writeText(field.value);
    status(tr("Saved dictation copied"));
  } catch {
    field.focus();
    field.select();
    status(tr("Text selected. Press Ctrl+C to copy."));
  }
};

$('health-check').onclick = async () => {
  const button = $('health-check');
  button.disabled = true;
  try {
    const {checks} = await api('/api/health');
    const list = $('health-result');
    list.replaceChildren(...checks.map(({name, ready, detail}) => {
      const item = document.createElement('li');
      item.textContent = name + " · " + (ready ? tr("Passed") : localizeMessage(detail));
      return item;
    }));
    list.hidden = false;
    status(tr("System check complete"));
  } catch (error) {
    status(error.message, true);
  } finally {
    button.disabled = false;
  }
};

$('test-provider').onclick = async () => {
  const button = $('test-provider');
  const request = modelRequest;
  button.disabled = true;
  $('model-status').textContent = tr("Checking the model connection…");
  try {
    const {verified} = await api('/api/connection', JSON.stringify({
      provider: $('provider').value, model: $('model').value,
      apiKey: $('provider-key').value.trim(),
    }), {'Content-Type': 'application/json'});
    if (request === modelRequest) $('model-status').textContent = {
      installed:tr("Model is installed. Use Test translation to check its output."),
      model:tr("Model is accessible"), key:tr("API key validated"), service:tr("Ollama is reachable"),
    }[verified];
  } catch (error) {
    if (request === modelRequest) $('model-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

function clearModelTest() {
  modelTestRevision++;
  $('model-test-output').hidden = $('model-test-output-label').hidden = $('model-test-status').hidden = true;
  $('model-test-output').value = '';
}

$('test-generation').onclick = () => {
  clearModelTest();
  const revision = modelTestRevision;
  const current = () => revision === modelTestRevision;
  return textTask($('test-generation'), 'th', 'The meeting starts at nine.', 'model-test-output', current,
    (message, error) => {
      if (!current()) return;
      const feedback = $('model-test-status');
      feedback.hidden = false;
      feedback.classList.toggle('error', Boolean(error));
      setText(feedback.id, localizeMessage(message));
    });
};

$('cancel-text').onclick = async () => {
  const id = textJobId;
  if (!id) return;
  $('cancel-text').disabled = true;
  try {
    await api('/api/cancel/' + id);
    if (id === textJobId) status(tr("Cancelling. A request already sent may finish first."));
  } catch (error) {
    if (id === textJobId) {
      $('cancel-text').disabled = false;
      status(error.message, true);
    }
  }
};

interfaceLanguage.addEventListener('change', () => {
  localStorage.setItem('sinwa-interface-language', applyLanguage(interfaceLanguage.value));
  if (native) void desktopCommand('settings', {interface_language: interfaceLanguage.value});
  if (!$('clips').hidden) void renderClips();
  renderActivity();
  setText('status', localizeMessage($('status').textContent));
  renderModels();
  if (meetingCandidates.length) meetingSignal(meetingCandidates);
  for (const [index, row] of [...$('rows').children].entries()) {
    const speaker = row.querySelector('input');
    speaker.setAttribute('aria-label', tr('Speaker, row {n}', {n: index + 1}));
    speaker.value = speakerLabel(rows[index].speaker);
    row.querySelector('textarea')?.setAttribute('aria-label', tr('Transcript, row {n}', {n: index + 1}));
  }
  if (capture) setText('mic-state', tr('Recording audio'));
  else setText('mic-state', localizeMessage(lastNativeMessage) || tr('Ready to record'));
  if ($('include-system').disabled) {
    $('include-system').title = tr('The backup renderer supports microphone recording and file transcription.');
  }
  const defaultDevice = [...$('device').options].find(option => option.value === (native ? 'System default' : ''));
  if (defaultDevice) defaultDevice.textContent = tr(native ? 'System default' : 'System default microphone');
});
