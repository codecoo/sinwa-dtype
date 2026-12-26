import { draftRecording, listDrafts, localLibrary, meetingAudioName, meetingMedia, removeDraft, removeMeetingMedia, replaceDraftAudio, restoreDraft } from './meeting-media.js';
import { applyLanguage, localizeMessage, tr } from './language.js';

const $ = (id) => document.getElementById(id);
const interfaceLanguage = $('interface-language');
interfaceLanguage.value = applyLanguage(localStorage.getItem('sinwa-interface-language'));
const session = fetch('/api/session').then(async response => {
  if (!response.ok) throw new Error(tr("Could not start the Sinwa session."));
  return response.json();
});
const theme = $('theme-mode');
const primaryColor = $('primary-color');
theme.value = appearance.mode;
theme.onchange = () => appearance.setMode(theme.value);
function updatePrimaryColor(value) {
  appearance.setColor(value);
  primaryColor.value = appearance.color;
  setText('primary-value', appearance.color.toUpperCase());
}
primaryColor.value = appearance.color;
setText('primary-value', appearance.color.toUpperCase());
primaryColor.oninput = () => updatePrimaryColor(primaryColor.value);
$('reset-color').onclick = () => updatePrimaryColor(appearance.defaultColor);
let native = false;
let macos = false;
let dictationMode = localStorage.getItem('sinwa-dictation-mode') === 'toggle' ? 'toggle' : 'hold';
let heldDictation;
let releasingHold = false;
let nativeActive = false;
let nativePhase = 'idle';
let nativeConfigured = false;
let lastNativeMessage = '';
let textJob;
let discardLiveCaption;
let completed = false;
let feedbackTimer;
let detectedMeetingId = '';
let meetingCandidates = [];
const attemptedMeetings = new Set();
let endedMeetings = new Set();

function rememberMeetingAttempt(id) {
  if (!id) return;
  attemptedMeetings.add(id);
  if (attemptedMeetings.size > 128) attemptedMeetings.delete(attemptedMeetings.values().next().value);
}
let nativeRevision = -1;
let dictationRevision = 0;
let translationRevision = 0;
let recordingFile;
let recordingDraftId;
let recordingInfo;
let recordingLoopback;
let finishingMeetingAudio = false;
let loopbackDownloadRequested = false;
const activeDrafts = new Set();
let recordingDownloadRequested = false;
let securedDraftId;
let recordingVideo;
let videoDownloadRequested = false;
let recordingTracks = [];
let job = null;
let capture = null;
let requestingMic = false;
let startingMeeting;
let rows = [];
let meetingTranslationRevision = 0;
let recordedTranslationLanguage;
let playerUrl;
let reviewMedia;
let reviewVideo;
let reviewDraftId;
const finishingDrafts = new Map();
let historyOpenRequest = 0;
let historyDirty = true;
let meetingId;
let meetingPage = 'home';
let busyMeetingId;
let deletingMeetingId;
let editTimer;
let dirtyMeetingId;
let popupCandidate;
let popupSeen = new Set();
try { popupSeen = new Set(JSON.parse(sessionStorage.getItem('sinwa-meeting-prompts') || '[]')); } catch { /* optional session memory */ }
function rememberPrompt() {
  try { sessionStorage.setItem('sinwa-meeting-prompts', JSON.stringify([...popupSeen])); } catch { /* session storage unavailable */ }
}
let nativePopup = false;
let meetingName = 'meeting';
let meetingInfo;
let summarySources = [];
const textLanguages = ['th', 'en', 'zh-Hans', 'zh-Hant'];
const summaryTemplates = ['general', 'brief', 'actions', 'custom'];
let summaryTemplate = 'general';

function setText(id, value) {
  if ($(id).textContent !== value) $(id).textContent = value;
}

function setMicControl(active) {
  const label = dictationMode === 'hold' ? (active ? 'Release to finish' : 'Hold to talk') :
    (active ? 'Stop recording' : 'Start recording');
  $('mic').dataset.i18nAriaLabel = label;
  $('mic').setAttribute('aria-label', tr(label));
  $('mic-title').dataset.i18n = label;
  setText('mic-title', tr(label));
  $('mic').querySelector('use').setAttribute('href', active ? '#i-stop' : '#i-mic');
}

function renderActivity() {
  const phase = capture ? (capture.stopping ? 'stopping' : capture.pausedAt ? 'paused' : 'recording') : nativeActive ? nativePhase :
    requestingMic ? 'preparing' : finishingMeetingAudio ? 'mixing' : job || textJob ? 'processing' : completed ? 'complete' : 'idle';
  $('dictation-capture').dataset.state = nativeActive || (capture && !capture.meeting) ? phase :
    job?.dictation ? 'processing' : 'idle';
  renderJobProgress();
  if (document.body.dataset.phase === phase && $('activity-label').dataset.locale === document.documentElement.lang) return;
  $('activity-label').dataset.locale = document.documentElement.lang;
  document.body.dataset.phase = phase;
  $('activity').hidden = phase === 'idle';
  const label = tr({
    idle: '', loading: "Loading the speech model", preparing: "Preparing the microphone",
    recording: "Recording", paused: "Recording paused", stopping: "Finishing recording", formatting: "Editing dictation with local Ollama…",
    mixing: "Combining meeting audio…",
    processing: "Processing", complete: "Done",
  }[phase]);
  setText('activity-label', label);
  setText('activity-announcement', label);
  $('stop').hidden = phase === 'loading' || phase === 'formatting';
  $('stop').disabled = $('discard').disabled = phase === 'stopping';
  $('pause-meeting').hidden = !capture?.canPause;
  $('pause-meeting').disabled = phase === 'stopping';
  const pauseLabel = capture?.pausedAt ? 'Resume' : 'Pause';
  $('pause-meeting').firstElementChild.dataset.i18n = pauseLabel;
  $('pause-meeting').firstElementChild.textContent = tr(pauseLabel);
  $('mic').disabled = $('record-meeting').disabled = ['stopping', 'formatting', 'mixing'].includes(phase);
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

document.querySelectorAll('[data-site-page]').forEach(link => {
  link.addEventListener('click', event => {
    if ((!native && !macos) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    api('/api/site/' + link.dataset.sitePage).catch(error => status(error.message, true));
  });
});

function meetingScreen(page) {
  if (page !== 'review') {
    flushNoteEdits();
    historyOpenRequest++;
  }
  meetingPage = page;
  $('meetings').dataset.screen = page;
  $('meeting-home').hidden = $('meeting-library').hidden = page !== 'home';
  $('meeting-nav').hidden = page === 'home';
  $('meeting-nav').querySelector('.review-tabs').hidden = page !== 'review';
  $('meeting-work').hidden = !['record', 'import'].includes(page);
  $('meeting-recorder').hidden = page !== 'record';
  $('meeting-importer').hidden = page !== 'import';
  $('review').hidden = page !== 'review';
  $('resume-note').hidden = !meetingId;
  window.scrollTo(0, 0);
}

$('resume-note').onclick = () => {
  markMeetingRead(meetingId);
  meetingScreen('review');
};
$('meeting-back').onclick = () => meetingScreen('home');
$('new-meeting').onclick = () => meetingScreen('record');
$('import-meeting').onclick = () => meetingScreen('import');

function openPanel(id) {
  const changed = $(id).hidden;
  if (changed && id !== 'meetings' && !$('meetings').hidden) historyOpenRequest++;
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel.id !== id;
  if (changed) {
    status('');
    window.scrollTo(0, 0);
  }
  if (id === 'clips') {
    void renderClips();
    if (native) void systemClips();
  }
  if (id === 'meetings') {
    if (historyDirty) renderHistory();
    void renderDrafts();
  }
  if (id === 'settings' && changed) {
    updateAbout();
    void showAsrSettings();
    void updateCacheStats();
  }
  if (id === 'settings' && providerReady && $('provider').value === 'local' && !modelListLoaded &&
      !$('refresh-models').disabled) void refreshModels();
  for (const item of document.querySelectorAll('[data-panel]')) {
    if (item.dataset.panel === id) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
}

async function api(path, body, headers = {}, signal) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST', body, signal,
      headers: {'X-Sinwa-Token': (await session).token || '', ...headers},
    });
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw new Error(tr("Could not connect to Sinwa. Check that the app is running and try again."));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(localizeMessage(data.error) || tr("The service returned HTTP {code}.", {code: response.status}));
    error.status = response.status;
    throw error;
  }
  return data;
}

const stages = {
  receiving: "Receiving audio", decoding: "Converting audio with FFmpeg",
  loading_asr: "Loading the speech model", transcribing: "Transcribing audio",
  loading_speakers: "Loading the speaker model", diarizing: "Identifying speakers",
  formatting: "Formatting the transcript", connecting: "Connecting to the text model",
  generating: "Generating text", summarizing: "Summarizing the transcript", cancelling: "Cancelling…",
};

function renderJobProgress() {
  const current = job || textJob;
  const info = current?.progress;
  const stage = current?.cancelled ? 'cancelling' : info?.stage;
  const batch = info?.total > 1 && !current.cancelled ? ` (${info.batch}/${info.total})` : '';
  const upload = !current?.cancelled && info?.totalBytes > 0 ?
    ` · ${Math.floor(100 * info.receivedBytes / info.totalBytes)}%` : '';
  setText('job-detail', stages[stage] ? tr(stages[stage]) + batch + upload : '');
  setText('job-time', stage && Number.isFinite(info?.seconds) ? tr("{n}s", {n: info.seconds}) : '');
}

function observeProgress(current) {
  const controller = new AbortController();
  let timer;
  const poll = async () => {
    try {
      const timeout = AbortSignal.timeout(4000);
      const signal = AbortSignal.any?.([controller.signal, timeout]) ?? timeout;
      const info = await api('/api/progress/' + current.id, undefined, {}, signal);
      if (controller.signal.aborted) return;
      current.progress = info;
      renderJobProgress();
    } catch {
      // The original task reports transport or worker failures.
    }
    if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
  };
  timer = setTimeout(poll, 600);
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

function vocabularyHeader() {
  const boost = $('vocabulary').value.split('\n').map(value => value.trim()).filter(Boolean);
  const encoded = JSON.stringify(boost).replace(/[^\x20-\x7e]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  if (encoded.length > 6000) throw new Error(tr("The vocabulary list is too long."));
  return encoded;
}

function configuredAsrLanguage(engine) {
  return {whisper: $('asr-language').value, openthai21: $('openthai21-language').value}[engine];
}

async function transcribe(file, meeting, onResult, {engine = 'paxa', test = false, loopback,
  language = configuredAsrLanguage(engine), onCancelled} = {}) {
  if (job) return status(tr("A transcription is already running."), true);
  const id = crypto.randomUUID();
  const current = {id, cancelled: false, dictation: !meeting && !test, controller: new AbortController()};
  job = current;
  completed = false;
  renderActivity();
  $('cancel-job').hidden = false;
  $('cancel-job').disabled = false;
  status(tr("Transcribing audio. The first run may require a model download."));
  const stopProgress = observeProgress(current);
  try {
    const data = await api('/api/transcribe', file, {
      'X-Job': id, 'X-Boost': vocabularyHeader(), 'X-Meeting': meeting ? '1' : '0',
      ...(language ? {'X-ASR-Language': language} : {}),
      ...(loopback ? {'X-Loopback-Id': loopback.id, 'X-Recording-Start': String(loopback.started)} : {}),
      'X-ASR-Engine': engine, 'X-ASR-Cache': !test && $('use-asr-cache').checked ? '1' : '0',
      ...(meeting && $('expected-speakers').value ? {'X-Expected-Speakers': $('expected-speakers').value} : {}),
    }, current.controller.signal);
    if (!current.cancelled) {
      setText('about-time', data.cached ? tr("Transcript restored from the local cache.") :
        Number.isFinite(data.processingSeconds) ? engine + ' · ' + data.processingSeconds + ' s' : '—');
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
    if (current.cancelled) onCancelled?.();
    job = null;
    renderActivity();
    $('cancel-job').hidden = true;
    if (!$('settings').hidden) void updateCacheStats();
  }
}

function clearDictationTranslation() {
  translationRevision++;
  $('translation').hidden = $('translation-label').hidden = true;
  $('translation').value = '';
  if (!textJob) $('dictation-text-status').hidden = true;
}

function clearDictationTransforms() {
  dictationRevision++;
  updateDictationWordCount();
  clearDictationTranslation();
  $('polished').hidden = $('polished-label').hidden = true;
  $('polished').value = '';
  if (!textJob) $('dictation-text-status').hidden = true;
}

const dictationWords = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity: 'word'}) : null;
let dictationWordCount = 0;

function updateDictationWordCount() {
  const text = $('dictated').value;
  if (dictationWords) {
    dictationWordCount = 0;
    for (const part of dictationWords.segment(text)) {
      if (part.isWordLike) dictationWordCount++;
    }
  } else {
    dictationWordCount = text.match(/[\p{L}\p{N}\p{M}]+/gu)?.length ?? 0;
  }
  setText('dictation-word-count', dictationWordCount.toLocaleString(interfaceLanguage.value));
}

function showDictation(data) {
  $('dictated').lang = data.language || '';
  if ($('dictated').value === data.text) return;
  $('dictated').value = data.text;
  resetDictionaryUndo('dictation');
  clearDictationTransforms();
}

function startLiveCaption(input, source) {
  const panel = $('live-caption');
  const output = $('live-caption-lines');
  const draft = $('live-caption-draft');
  const pending = [];
  const translations = [];
  const speakerLabels = $('include-live-speakers').checked;
  const language = $('live-translation-language').value;
  const model = savedModel('local');
  let id, finalSpeakerSession, context, node, startupTimer, flushTimer;
  let abandoned = false, audioEnded = false, inputEnded = false, finishing = false;
  let pumping = false, translating = false;

  function endAudio(message) {
    if (audioEnded) return;
    audioEnded = true;
    clearTimeout(startupTimer);
    clearTimeout(flushTimer);
    pending.length = 0;
    if (node) node.port.onmessage = null;
    if (context) void context.close().catch(() => {});
    if (id) void api('/api/live-caption/close/' + id).catch(() => {});
    draft.textContent = '';
    if (finishing) updateCaptionPin(false);
    setText('live-caption-status', message);
  }

  function discard() {
    abandoned = true;
    translations.length = 0;
    endAudio('');
    if (finalSpeakerSession) void api('/api/live-caption/close/' + finalSpeakerSession).catch(() => {});
    panel.hidden = true;
    output.querySelectorAll('p:not(#live-caption-draft)').forEach(line => line.remove());
    setText('live-translation-status', '');
    setText('live-speaker-status', '');
  }

  async function translateQueued() {
    if (translating) return;
    translating = true;
    try {
      while (!abandoned && translations.length) {
        const {text, line} = translations.shift();
        if (!line.isConnected) continue;
        try {
          const translation = await api('/api/live-translation', JSON.stringify({text, language, model}),
            {'Content-Type': 'application/json'});
          if (abandoned || !line.isConnected) continue;
          const translated = document.createElement('span');
          translated.className = 'live-translation';
          translated.lang = language;
          translated.textContent = translation.text;
          line.append(translated);
        } catch (error) {
          if (!abandoned) {
            setText('live-translation-status', tr("Live translation unavailable. Captions continue.") + ' ' + error.message);
          }
        }
      }
    } finally {
      translating = false;
    }
  }

  function renderCaption({text, final, start, speakerUpdates = []}) {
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
      if (language && model) {
        translations.push({text, line});
        void translateQueued();
      }
      if (output.childElementCount > 31) output.firstElementChild.remove();
    }
    renderSpeakerUpdates(speakerUpdates);
    if (atBottom) output.scrollTop = output.scrollHeight;
  }

  function renderSpeakerUpdates(updates) {
    for (const update of updates) {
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
  }

  async function collectFinalSpeakers(identifier) {
    finalSpeakerSession = identifier;
    setText('live-speaker-status', tr("Finishing speaker labels…"));
    try {
      while (!abandoned) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (abandoned) return;
        const response = await api('/api/live-caption/speakers/' + identifier);
        if (abandoned) return;
        if (!response.speakersPending) setText('live-speaker-status', '');
        renderSpeakerUpdates(response.speakerUpdates);
        if (!response.speakersPending) return;
      }
    } catch {
      if (!abandoned) setText('live-speaker-status', tr("Speaker labels are unavailable for this interval."));
    } finally {
      finalSpeakerSession = undefined;
    }
  }

  async function pump() {
    if (pumping || !id) return;
    pumping = true;
    try {
      while (!audioEnded && pending.length) {
        const caption = await api('/api/live-caption/feed/' + id, pending.shift());
        if (!audioEnded) renderCaption(caption);
      }
      if (inputEnded && !audioEnded) {
        const identifier = id;
        const last = await api('/api/live-caption/finish/' + identifier);
        if (!audioEnded) {
          id = undefined;
          renderCaption(last);
          endAudio(tr("Live preview ended. Transcribe the recording for timestamps and speakers."));
          if (last.speakersPending) void collectFinalSpeakers(identifier);
        }
      }
    } catch (error) {
      if (!audioEnded) endAudio(tr(finishing ? "Live captions could not finish. The recording is still available." :
        "Live captions stopped. Audio is still recording.") + ' ' + error.message);
    } finally {
      pumping = false;
    }
  }

  async function start() {
    try {
      context = new AudioContext({sampleRate: 16000});
      if (context.sampleRate !== 16000 || !context.audioWorklet) throw new Error('AudioWorklet unavailable');
      await context.audioWorklet.addModule('/meeting-pcm.js');
      if (audioEnded) return;
      ({id} = await api('/api/live-caption/start', undefined, {
        'X-Boost': vocabularyHeader(), 'X-Live-Speakers': speakerLabels ? '1' : '0',
        'X-Live-Translation': language && model ? '1' : '0',
        ...(speakerLabels && $('expected-speakers').value ? {'X-Expected-Speakers': $('expected-speakers').value} : {}),
      }));
      if (audioEnded) {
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
        if (audioEnded) return;
        clearTimeout(startupTimer);
        if (event.data === 'flushed') {
          clearTimeout(flushTimer);
          inputEnded = true;
          void pump();
          return;
        }
        if (pending.length >= 20) {
          endAudio(tr("Live captions fell behind. Audio is still recording."));
          return;
        }
        pending.push(event.data);
        void pump();
      };
      await context.resume();
    } catch (error) {
      if (!audioEnded) endAudio(tr("Live captions are unavailable. Audio is still recording.") + ' ' + error.message);
    }
  }

  output.querySelectorAll('p:not(#live-caption-draft)').forEach(line => line.remove());
  draft.textContent = '';
  panel.hidden = false;
  updateCaptionPin(localStorage.getItem('sinwa-caption-pin') === '1');
  setText('live-caption-source', tr({
    microphone: "Live captions are listening to the selected microphone.",
    mixed: "Live captions are listening to the microphone and shared audio.",
    windows: "Live captions use the microphone. The Windows output track is included when you transcribe the recording.",
  }[source]));
  setText('live-translation-status', language && !model ? tr("Select a local Ollama model for live translation.") : '');
  setText('live-speaker-status', '');
  setText('live-caption-status', tr("Starting live captions…"));
  startupTimer = setTimeout(() => endAudio(tr("Live captions are unavailable. Audio is still recording.")), 12000);
  void start();
  discardLiveCaption = discard;

  return cancel => {
    if (cancel) return discard();
    if (audioEnded || finishing) return;
    finishing = true;
    if (!node) return endAudio(tr("Live captions did not start. Transcribe the recording to get the full text."));
    node.port.postMessage('flush');
    flushTimer = setTimeout(() => {
      inputEnded = true;
      void pump();
    }, 1000);
  };
}

function updateCaptionPin(pinned) {
  $('live-caption').classList.toggle('floating-captions', pinned);
  $('pin-captions').setAttribute('aria-pressed', pinned);
}

$('pin-captions').onclick = () => {
  const pinned = $('pin-captions').getAttribute('aria-pressed') !== 'true';
  localStorage.setItem('sinwa-caption-pin', pinned ? '1' : '0');
  updateCaptionPin(pinned);
};
const captionDisplay = $('caption-display');
const captionDisplays = ['both', 'original', 'translation'];
const preferredCaptions = localStorage.getItem('sinwa-caption-display');
captionDisplay.value = captionDisplays.includes(preferredCaptions) ? preferredCaptions : 'both';
$('live-caption').dataset.display = captionDisplay.value;
captionDisplay.onchange = () => {
  localStorage.setItem('sinwa-caption-display', captionDisplay.value);
  $('live-caption').dataset.display = captionDisplay.value;
};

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

async function mixWindowsRecording(microphone, id, started) {
  const response = await fetch('/api/desktop/loopback-mix', {
    method: 'POST', body: microphone,
    headers: {'X-Sinwa-Token': (await session).token || '',
      'X-Loopback-Id': id, 'X-Recording-Start': String(started)},
  });
  if (!response.ok) throw new Error(tr("Could not combine the Windows and microphone recordings."));
  const audio = await response.blob();
  if (!audio.size || audio.type !== 'audio/webm') {
    throw new Error(tr("Could not combine the Windows and microphone recordings."));
  }
  return new File([audio], microphone.name.replace(/\.[^.]+$/, '.webm'), {type: audio.type});
}

async function toggleMic(meeting = false, automatic = false, replaceRecording = false, hold) {
  if (capture) {
    if (capture.meeting === meeting) return finishMic(false);
    return status(tr('Finish the current recording first.'), true);
  }
  const mandarin = !meeting && $('dictation-input').value === 'zh';
  const recognition = meeting ? meetingRecognition() : null;
  if (job || importing || requestingMic || finishingMeetingAudio || (nativeActive && (meeting || mandarin))) return;
  if (native && !meeting && !mandarin) return desktopCommand(hold ? 'start-record' : 'record');
  if (meeting && !replaceRecording && hasUnsavedRecording()) {
    $('recording-protection').hidden = false;
    meetingScreen('record');
    if (!automatic) $('save-recording').focus();
    return;
  }
  if (meeting) {
    setText('meeting-capture-warning', '');
    $('recording-protection').hidden = true;
    rememberMeetingAttempt(detectedMeetingId);
  }
  requestingMic = true;
  renderActivity();
  let stream, shared, mixer, outputSession, outputTimer;
  let outputWarning = '';
  const automaticId = automatic ? detectedMeetingId : '';
  const recordVideo = meeting && !automatic && $('include-video').checked;
  const nativeOutput = meeting && native && !$('native-audio-setting').hidden &&
    $('include-native-audio').checked;
  const shareAudio = meeting && !automatic && !nativeOutput && !$('include-system').disabled && $('include-system').checked;
  const candidate = !meeting ? undefined : automatic ? meetingCandidates.find(item => item.id === automaticId) :
    meetingCandidates.length === 1 && $('detect-meetings').checked ? meetingCandidates[0] : undefined;
  const meetingTarget = automatic || candidate?.confirmed || candidate?.endTrackable ? candidate?.id : undefined;
  if (candidate) rememberMeetingAttempt(candidate.id);
  startingMeeting = meetingTarget;
  const canStartAutomatically = () => meetingTarget && $('detect-meetings').checked &&
    $('auto-meeting').checked && !endedMeetings.has(meetingTarget) &&
    meetingCandidates.some(item => item.id === meetingTarget);
  try {
    if (mandarin && !(await api('/api/asr/addons')).whisper?.ready) {
      throw new Error(tr("Install Whisper Small under Settings → Speech recognition first."));
    }
    if (hold?.released) return;
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      throw new Error(tr("This window does not support audio recording."));
    }
    if (shareAudio || recordVideo) {
      if (!navigator.mediaDevices.getDisplayMedia) throw new Error(tr("This window does not support screen sharing."));
      shared = await navigator.mediaDevices.getDisplayMedia({video: true, audio: shareAudio});
      if (shareAudio && !shared.getAudioTracks().length) {
        throw new Error($('native-audio-setting').hidden ? tr("Select a tab or screen with audio sharing enabled.") :
          tr("No shared audio. Enable audio in the picker or select Windows output from all apps."));
      }
      if (recordVideo && !shared.getVideoTracks().length) throw new Error(tr("Select a screen or window to record."));
    }
    const deviceId = $(native ? 'meeting-device' : 'device').value;
    try {
      const audio = deviceId ? {deviceId: {exact: deviceId}} : {};
      if (!meeting) audio.noiseSuppression = {ideal: true};
      stream = await navigator.mediaDevices.getUserMedia({audio: meeting && !deviceId ? true : audio});
    } catch (error) {
      if (deviceId && ['NotFoundError', 'OverconstrainedError'].includes(error.name)) {
        throw new Error(tr("The selected microphone is unavailable. Choose one in Settings."));
      }
      throw error;
    }
    if (hold?.released) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    if (automatic && !canStartAutomatically()) {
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
    if (automatic && !canStartAutomatically()) {
      throw new Error(tr("Automatic recording was cancelled."));
    }
    if (meetingTarget && endedMeetings.has(meetingTarget) &&
        $('detect-meetings').checked && $('auto-stop-meeting').checked) {
      throw new Error(tr("The meeting ended before recording could start."));
    }
    const entry = {recorder, stream, shared, mixer, input, chunks: [], tracks, meeting, meetingTarget, hold,
      started: Date.now(), app: candidate?.app, discard: false, outputSession, outputTimer, outputWarning};
    const name = `meeting-${new Date(entry.started).toISOString().replaceAll(':', '-')}`;
    if (meeting) {
      entry.draftId = crypto.randomUUID();
      entry.draft = draftRecording(entry.draftId, recorder.mimeType, name, () => {
        entry.storageFailed = true;
        status(tr("Recovery storage is unavailable. Keep the app open and save the recording when finished."), true);
      });
    }
    for (const track of [...stream.getTracks(), ...(shared?.getTracks() || [])]) {
      track.addEventListener('ended', () => { if (capture === entry) finishMic(false); });
    }
    recorder.ondataavailable = ({data}) => {
      if (!data.size || entry.discard) return;
      entry.chunks.push(data);
      entry.draft?.add(data, recorder.mimeType);
    };
    recorder.onerror = () => {
      entry.interrupted = true;
      finishMic(!meeting);
      status(tr("The microphone stopped working."), true);
    };
    recorder.onstop = async () => {
      for (const track of tracks) if (track.recorder.state !== 'inactive') track.recorder.stop();
      finishingMeetingAudio = Boolean(!entry.discard && entry.outputSession && entry.chunks.length);
      releaseMic(entry);
      const nativeTrack = entry.outputSession ? api('/api/desktop/loopback-stop',
        JSON.stringify({id: entry.outputSession, discard: entry.discard})).catch(error => ({error: error.message})) :
        Promise.resolve({});
      if (entry.draft) {
        const done = entry.draft.finish(entry.discard).then(() => {
          if (!entry.discard && !entry.storageFailed && savedMeetings().some(item => item.draftId === entry.draftId)) {
            securedDraftId = entry.draftId;
          }
        }).catch(error => status(error.message, true)).finally(() => {
          activeDrafts.delete(entry.draftId);
          finishingDrafts.delete(entry.draftId);
          if (!$('meetings').hidden) void renderDrafts();
        });
        finishingDrafts.set(entry.draftId, done);
      }
      if (!entry.discard && entry.chunks.length) {
        if (meeting) {
          const type = entry.chunks[0].type || recorder.mimeType;
          recordingFile = new File(entry.chunks, meetingAudioName(name, type), {type});
          recordingDraftId = entry.draftId;
          let captured = recordingFile;
          recordingInfo = {app: entry.app, created: entry.started, id: entry.draftId,
            duration: Math.max(0, ((entry.ended || Date.now()) - entry.started - entry.pausedMs) / 1000),
            autoTitle: !$('capture-title').value.trim(), name: $('capture-title').value.trim() || tr("New note"), personal: $('capture-notes').value};
          if ($('auto-save-meeting').checked) {
            try {
              writeMeetingHistory({id: entry.draftId, name: recordingInfo.name, rows: [],
                notes: {personal: recordingInfo.personal}, info: {created: recordingInfo.created, app: entry.app, duration: recordingInfo.duration, autoTitle: recordingInfo.autoTitle}, draftId: entry.draftId, state: 'recorded'});
            } catch {
              status(tr("Could not save meeting history. Export the transcript to keep a copy."), true);
            }
          }
          recordedTranslationLanguage = entry.closeCaption ? $('live-translation-language').value : '';
          recordingDownloadRequested = false;
          recordingTracks = [];
          recordingVideo = undefined;
          videoDownloadRequested = false;
          recordingLoopback = undefined;
          loopbackDownloadRequested = false;
          $('save-native-audio').hidden = true;
          $('save-video').hidden = true;
          $('save-tracks').hidden = true;
          const supplements = Promise.all([Promise.all(tracks.map(track => track.done)), nativeTrack]).then(async ([blobs, output]) => {
            if (recordingFile !== captured) return;
            const microphone = captured;
            if (output.available) {
              recordingLoopback = {id: entry.outputSession, started: entry.started};
              $('save-native-audio').hidden = false;
              try {
                const mixed = await mixWindowsRecording(captured, entry.outputSession, entry.started);
                captured = recordingFile = mixed;
                recordingLoopback.mixed = true;
                await finishingDrafts.get(entry.draftId);
                try {
                  await replaceDraftAudio(entry.draftId, mixed, entry.started);
                } catch {
                  // The committed draft still contains only the microphone.
                  if (securedDraftId === entry.draftId) securedDraftId = undefined;
                  setText('meeting-capture-warning', tr("The mixed audio is ready. Save it to keep a full copy."));
                }
              } catch {
                setText('meeting-capture-warning', tr("Playback has microphone audio only. Transcription can still include the Windows track."));
              }
            }
            if (output.error) setText('meeting-capture-warning', localizeMessage(output.error));
            else if (entry.outputSession && !output.available) {
              setText('meeting-capture-warning', tr("No Windows output was captured. Check the speaker device and try again."));
            }
            recordingTracks = mixedAudio ? blobs.slice(0, 2) : recordingLoopback?.mixed ? [microphone] : [];
            for (const option of $('save-tracks').options) {
              if (option.value) option.disabled = !recordingTracks[Number(option.value) - 1]?.size;
            }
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
          }).finally(() => {
            if (entry.outputSession) {
              finishingMeetingAudio = false;
              renderActivity();
            }
          });
          $('save-recording').hidden = false;
          $('transcribe-recording').hidden = false;
          const finishingMedia = Boolean(entry.outputSession || video);
          $('transcribe-recording').disabled = finishingMedia;
          $('save-recording').disabled = Boolean(entry.outputSession);
          finished();
          status(tr(entry.interrupted ? "Recording interrupted. Save or transcribe the audio captured so far." :
            entry.outputSession ? "Combining meeting audio…" : entry.meetingEnded ? "Meeting ended. Review or save the recording." : "Recording complete. Transcribe it or save the audio."), Boolean(entry.interrupted));
          $('capture-title').value = $('capture-notes').value = '';
          if (finishingMedia || $('auto-transcribe').checked) await supplements;
          if (recordingFile === captured) {
            $('save-recording').disabled = $('transcribe-recording').disabled = false;
            if (entry.outputSession && !$('auto-transcribe').checked && !entry.interrupted) {
              status(tr(entry.meetingEnded ? "Meeting ended. Review or save the recording." : "Recording complete. Transcribe it or save the audio."));
            }
          }
          if ($('auto-transcribe').checked && !entry.interrupted) {
            if (recordingFile === captured) await processMeeting(captured, $('auto-summary').checked, recognition);
          }
        } else {
          const type = entry.chunks[0].type || recorder.mimeType;
          transcribe(new Blob(entry.chunks, {type}), false, showDictation,
            mandarin ? {engine: 'whisper', language: 'zh'} : undefined);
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
    $('dictation-input').disabled = !meeting;
    if (meeting) {
      discardLiveCaption?.();
      discardLiveCaption = undefined;
      $('live-caption').hidden = true;
      if ($('include-live-caption').checked && !$('meeting-input').value && recognition.language !== 'zh') {
        entry.closeCaption = startLiveCaption(input, outputSession ? 'windows' : mixedAudio ? 'mixed' : 'microphone');
      }
    }
    entry.canPause = meeting && !entry.closeCaption && !shared && !outputSession &&
      !tracks.length && typeof recorder.pause === 'function' && typeof recorder.resume === 'function';
    entry.pausedMs = 0;
    renderActivity();
    entry.timer = setInterval(() => {
      const seconds = ((entry.pausedAt || Date.now()) - entry.started - entry.pausedMs) / 1000;
      const clock = time(seconds);
      setText('elapsed', seconds >= 3600 ? clock : clock.slice(3));
      if ((Date.now() - entry.started) >= (meeting ? Number($('meeting-limit').value) || 60 : 30) * 60000) finishMic(false);
    }, 250);
    $('elapsed').textContent = '00:00';
    $('recording-bar').hidden = false;
    $('mic-state').textContent = tr("Recording audio");
    setMicControl(true);
    if (meeting) { meetingScreen('record'); setMeetingControl(true); }
    if (meeting) {
      setText('meeting-capture-warning', outputWarning);
      renderMeetingSource(outputSession ? 'windows' : mixedAudio ? 'shared' : 'mic');
    }
    status(outputWarning, Boolean(outputWarning));
  } catch (error) {
    clearInterval(outputTimer);
    if (outputSession) void api('/api/desktop/loopback-stop', JSON.stringify({id: outputSession, discard: true})).catch(() => {});
    for (const source of [stream, shared]) source?.getTracks().forEach(track => track.stop());
    if (mixer) void mixer.close();
    if ((shareAudio || recordVideo) && !stream) {
      const message = !shared && error.name === 'NotAllowedError' ?
        tr("Sharing cancelled or denied. Try again or deselect the shared sources.") : error.message;
      setText('meeting-capture-warning', message);
      $('meeting-capture-warning').scrollIntoView({block:'nearest'});
      return;
    }
    status(macos && error.name === 'NotAllowedError' && !stream && !shareAudio && !recordVideo
      ? tr("Allow microphone access in macOS System Settings → Privacy & Security → Microphone, then try again.")
      : error.message, true);
  } finally {
    startingMeeting = undefined;
    requestingMic = false;
    renderActivity();
  }
}

function releaseMic(entry) {
  clearInterval(entry.timer);
  clearInterval(entry.outputTimer);
  if (capture !== entry) return;
  entry.closeCaption?.(entry.discard);
  if (entry.meeting) updateCaptionPin(false);
  for (const source of new Set([entry.stream, entry.shared, entry.input])) {
    source?.getTracks().forEach(track => track.stop());
  }
  if (entry.mixer) void entry.mixer.close();
  setMeetingControl(false);
  $('dictation-input').disabled = false;
  capture = null;
  renderActivity();
  $('recording-bar').hidden = true;
  $('mic-state').textContent = tr("Ready to record");
  setMicControl(false);
}

function syncCaptureOptions(active = false) {
  const supported = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  $('include-system').disabled = $('include-video').disabled = active || !supported;
  $('include-native-audio').disabled = active;
  $('screen-unavailable').hidden = supported || macos;
  $('mac-screen-note').hidden = supported || !macos;
  $('expected-speakers').disabled = active;
}

function setMeetingControl(active) {
  const label = active ? 'Stop meeting recording' : 'Record meeting';
  const button = $('record-meeting');
  $('include-live-caption').disabled = active;
  syncLiveMeetingSettings(active);
  syncCaptureOptions(active);
  $('meeting-input').disabled = active;
  $('meeting-recorder').dataset.recording = String(active);
  button.querySelector('use').setAttribute('href', active ? '#i-stop' : '#i-mic');
  const caption = button.querySelector('span');
  caption.dataset.i18n = label;
  caption.textContent = tr(label);
  if (!active) renderMeetingSource();
}

function finishMic(discard) {
  if (!capture) return;
  const entry = capture;
  if (entry.stopping) return;
  entry.ended = entry.pausedAt || Date.now();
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
  $('note-media').hidden = !playerUrl;
  $('capture-frame').hidden = !playerUrl || !hasVideo;
  $('share-media').hidden = !file || !navigator.canShare?.({files: [file]});
  $('export-media').hidden = !playerUrl;
}

$('review-playback').onchange = updateMeetingPlayback;

function chooseMeetingView(view, focus = false) {
  const selected = view === 'notes';
  $('note-media').open = !selected;
  for (const [name, active] of [['transcript', !selected], ['notes', selected]]) {
    const tab = $(name + '-tab');
    tab.setAttribute('aria-selected', active);
    tab.tabIndex = active ? 0 : -1;
    $('meeting-' + name).hidden = !active;
    if (active && focus) tab.focus();
  }
}

for (const view of ['transcript', 'notes']) {
  const tab = $(view + '-tab');
  tab.onclick = () => chooseMeetingView(view);
  tab.onkeydown = event => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'notes' : event.key === 'End' ? 'transcript' :
      view === 'transcript' ? 'notes' : 'transcript';
    chooseMeetingView(next, true);
  };
}

function showMeeting(data, {primary, video, draftId, info} = {}, saved, navigate = true) {
  flushNoteEdits();
  historyOpenRequest++;
  rows = data.rows;
  resetDictionaryUndo('meeting');
  meetingId = saved?.id || info?.id || crypto.randomUUID();
  meetingInfo = saved?.info || info;
  if (data.language) meetingInfo = {...meetingInfo, language: data.language};
  $('rows').lang = meetingInfo?.language || '';
  meetingName = saved?.name || info?.name || primary?.name?.replace(/\.[^.]+$/, '') || 'meeting';
  $('meeting-title').value = meetingName;
  reviewMedia = primary;
  reviewVideo = video;
  reviewDraftId = saved?.draftId || draftId;
  $('review-playback').value = 'primary';
  $('review-playback-choice').hidden = !primary || !video;
  updateMeetingPlayback();
  $('retain-media-label').hidden = !primary;
  $('retain-media').checked = false;
  const feedback = $('speaker-warning');
  const warnings = (data.warnings || []).map(localizeMessage);
  if (saved?.state === 'failed') warnings.push(saved.detail || tr('Transcription failed'));
  if (data.audioSeconds > 0) warnings.unshift(tr("Recording length: {length}", {length: time(data.audioSeconds)}));
  feedback.hidden = !warnings.length;
  setText(feedback.id, warnings.join(' '));
  clearMeetingTranslation();
  const notes = readMeetingNotes(saved?.notes, rows);
  $('personal-notes').value = notes.personal || info?.personal || '';
  const created = meetingInfo?.created;
  setText('note-date', [meetingInfo?.app, created && new Date(created).toLocaleString(document.documentElement.lang),
    meetingInfo?.duration && time(meetingInfo.duration)].filter(Boolean).join(' · '));
  chooseMeetingView(notes.summary || !rows.length ? 'notes' : 'transcript');
  $('summary-template').value = notes.summaryTemplate || $('summary-template-default').value;
  showSummary(notes.summary, notes.sources, notes.summaryLanguage, notes.summaryTemplate);
  if (notes.summaryLanguage) $('summary-language').value = notes.summaryLanguage;
  if (notes.translationLanguage) $('meeting-language').value = notes.translationLanguage;
  $('meeting-translation').value = notes.translation;
  $('meeting-translation').lang = notes.translationLanguage;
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
    text.rows = CSS.supports('field-sizing', 'content') ? 1 : Math.max(2, Math.ceil(row.text.length / 60));
    text.value = row.text;
    text.setAttribute('aria-label', tr("Transcript, row {n}", {n: index + 1}));
    text.addEventListener('input', () => {
      row.text = text.value;
      if (summarySources.length) {
        summarySources = [];
        $('summary-sources').replaceChildren();
        $('source-quotes').hidden = $('summary-sources').hidden = true;
        status(tr("The transcript changed. Regenerate the summary to refresh its sources."));
      }
    });
    item.append(seek, speaker, text);
    content.append(item);
  }
  container.replaceChildren(content);
  $('retry-note').hidden = Boolean(rows.length || !primary);
  $('summarize').disabled = !$('rows').childElementCount;
  if (navigate) meetingScreen('review');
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

function confirmAction(title, detail = '', {accept = "Continue", danger = false, cancel = "Cancel",
  opener = document.activeElement} = {}) {
  const dialog = $('app-confirm');
  if (dialog.open) return Promise.resolve(false);
  setText('confirm-title', title);
  setText('confirm-detail', detail);
  $('confirm-detail').hidden = !detail;
  setText('confirm-accept', tr(accept));
  setText('confirm-cancel', tr(cancel));
  $('confirm-accept').classList.toggle('danger', danger);
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'accept');
      requestAnimationFrame(() => {
        if (opener?.isConnected && !opener.disabled && document.activeElement === document.body) {
          opener.focus({preventScroll: true});
        }
      });
    }, {once: true});
    dialog.showModal();
    $('confirm-cancel').focus();
  });
}

async function textProvider(opener, cancelled = () => false) {
  const provider = $('provider').value;
  const config = {provider, model: $('model').value.trim()};
  if (!config.model) throw new Error(tr("Choose a text model in Settings."));
  if (provider === 'local') return config;
  const apiKey = $('provider-key').value.trim();
  const name = $('provider').selectedOptions[0].textContent;
  if (!apiKey) await checkSavedKey(provider);
  if (cancelled()) return null;
  if (!await confirmAction(tr("Send text to {provider}?", {provider: name}),
    tr("Sinwa will send the text for this task to the selected provider."), {accept: "Send text", opener})) return null;
  return {...config, ...(apiKey ? {apiKey} : {}), allowRemote: true};
}

let modelCatalog = [];
let modelRequest = 0;
let modelTestRevision = 0;
let connectionRevision = 0;
let modelListLoaded = false;
let providerReady = false;
const configuredKeys = new Set();
const rememberedKeys = new Set();
let unavailableKeys = new Set();
let credentialsReady;
const credentialUnavailable = "The system credential store is temporarily unavailable. Try again or enter your API key.";
let canRememberKey = false;
const keyDrafts = new Map();
let changingKey = false;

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
const openThaiLanguage = $('openthai21-language');
openThaiLanguage.value = localStorage.getItem('sinwa-openthai21-language') === 'en' ? 'en' : 'th';
openThaiLanguage.onchange = () => localStorage.setItem('sinwa-openthai21-language', openThaiLanguage.value);
if (!asrEngine.value) asrEngine.value = 'paxa';
let activeAsrEngine = asrEngine.value;

function showActiveAsr() {
  updateAbout();
  const active = [...asrEngine.options].find(option => option.value === activeAsrEngine);
  setText('active-asr-engine', tr("Active file engine: {model}", {model: active.textContent.trim()}));
}
showActiveAsr();
let cacheRequest = 0;
let clearingCache = false;
async function updateCacheStats(clear = false) {
  if (clearingCache) return;
  if (clear) {
    clearingCache = true;
    $('clear-asr-cache').disabled = true;
  }
  const request = ++cacheRequest;
  try {
    const stats = await api(clear ? '/api/asr/cache/clear' : '/api/asr/cache/stats');
    if (request !== cacheRequest) return;
    const size = new Intl.NumberFormat(document.documentElement.lang, {maximumFractionDigits: 1}).format(stats.bytes / 1024);
    setText('asr-cache-stats', tr("Cached transcripts: {count} · {size} KiB in memory", {count: stats.entries, size}));
    if (clear) status(tr("Transcript cache cleared."));
  } catch (error) {
    if (request !== cacheRequest) return;
    setText('asr-cache-stats', '');
    if (clear) status(error.message, true);
  } finally {
    if (clear) {
      clearingCache = false;
      $('clear-asr-cache').disabled = false;
    }
  }
}
$('use-asr-cache').checked = localStorage.getItem('sinwa-asr-cache') !== '0';
$('use-asr-cache').onchange = () => {
  localStorage.setItem('sinwa-asr-cache', $('use-asr-cache').checked ? '1' : '0');
  void updateCacheStats(!$('use-asr-cache').checked);
};
$('clear-asr-cache').onclick = () => updateCacheStats(true);
const asrInstall = {
  lomasub: {
    packages: 'pywhispercpp==1.5.1',
    files: 'https://huggingface.co/lomasub/lomasub-open/resolve/a72b343410d960b3cc9698b517345ccd0eefc13c/ggml-lomasub-open-q4_0.bin',
    detail: 'Save ggml-lomasub-open-q4_0.bin (103 MB) in the model folder. Sinwa checks its SHA-256 before use.',
  },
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
  openthai21: {
    packages: 'transformers==4.57.6',
    files: 'https://huggingface.co/iapp/OpenThai2.1-ASR-Offline-20261212/tree/dc71e78f9f5b7e216bae785a13dab3f11266dda7',
    detail: 'Review the OpenThai Community License 1.1. Download model.safetensors and the model, processor and tokenizer JSON files into the model folder. The weights require about 3.24 GB.',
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
  $('lomasub-help').hidden = engine !== 'lomasub';
  $('openthai21-language-settings').hidden = engine !== 'openthai21';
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
    const [{platform, asrInstallation}, addons] = await Promise.all([session, api('/api/asr/addons')]);
    if (request !== asrSettingsRequest) return;
    const {folder, ready, missing, invalid} = addons[engine];
    const steps = asrInstall[engine];
    const list = $('asr-instructions');
    const first = document.createElement('li');
    const command = document.createElement('code');
    command.className = 'asr-command';
    if (platform === 'macos') {
      first.textContent = tr("Run these commands in Terminal to install into Sinwa's add-on folder.");
      const quoted = path => "'" + path.replaceAll("'", "'\"'\"'") + "'";
      command.textContent = "mkdir -p " + quoted(folder + '/model') + " &&\n" +
        quoted(asrInstallation?.python || 'python3.12') + " -m pip install --only-binary=:all: --target " +
        quoted(folder + '/packages') + " " + steps.packages;
    } else {
      first.textContent = tr("With Python 3.12 x64 installed, run this in PowerShell.");
      const quoted = path => "'" + path.replaceAll("'", "''") + "'";
      command.textContent = "New-Item -ItemType Directory -Force " + quoted(folder + '/model') +
        "\npy -3.12 -m pip install " + (engine === 'lomasub' ? '--only-binary=:all: ' : '') + "--target " + quoted(folder + '/packages') + " " + steps.packages;
    }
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
    setText('asr-readiness', invalid ? tr('Lomasub-open file verification failed. Download the Q4 model again.') :
      ready ? tr("Files found. Test with a short audio file.") :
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

function updateAbout() {
  const model = savedModel();
  setText('about-model', [$('provider').selectedOptions[0]?.textContent, model].filter(Boolean).join(' · '));
  setText('about-speech', [...asrEngine.options].find(option => option.value === activeAsrEngine)?.textContent || activeAsrEngine);
}

function renderModels() {
  updateAbout();
  const select = $('model-choices');
  const query = $('model-filter').value.trim().toLowerCase();
  const current = savedModel();
  setText('effective-text-model', current ? tr("Selected text model: {model}", {model: current}) :
    tr("Choose a text model in Settings."));
  const visible = modelCatalog.filter(model => (model.name + ' ' + model.id).toLowerCase().includes(query));
  select.replaceChildren(new Option(tr("Select a model"), ''), ...visible.map(model =>
    new Option(model.name === model.id ? model.id : model.name + ' · ' + model.id, model.id)));
  // Keep the saved provider/model visible during a reload or an outage.
  if (current && !query && $('provider').value !== 'local' && !visible.some(model => model.id === current)) {
    select.add(new Option(current, current));
  }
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
  const provider = $('provider').value;
  $('model-status').textContent = provider === 'local' ? tr("Load the models installed in Ollama.") :
    unavailableKeys.has(provider) ? tr(credentialUnavailable) :
    configuredKeys.has(provider) ? tr("Load models or test the connection.") : tr("Enter an API key, then select Load models.");
}

function renderCredential() {
  const provider = $('provider').value;
  const stored = configuredKeys.has(provider);
  $('save-provider-key').disabled = changingKey || !$('provider-key').value.trim();
  $('forget-provider-key').disabled = changingKey;
  $('forget-provider-key').hidden = !stored;
  $('remember-provider-choice').hidden = !canRememberKey;
  $('remember-provider-key').disabled = changingKey;
  const saveLabel = canRememberKey && $('remember-provider-key').checked ? "Save on this device" : "Save for this app session";
  $('save-provider-key').dataset.i18n = saveLabel;
  setText('save-provider-key', tr(saveLabel));
  const keyStatus = unavailableKeys.has(provider) ? credentialUnavailable :
    rememberedKeys.has(provider) ? "Key saved in the system credential store." :
    stored ? "Key saved for this app session." : "No key saved for this provider.";
  setText('credential-status', tr(keyStatus));
}

async function storeProviderKey(remove) {
  const provider = $('provider').value;
  const key = remove ? null : $('provider-key').value.trim();
  const remember = !remove && canRememberKey && $('remember-provider-key').checked;
  if (changingKey || provider === 'local' || key === '') return;
  changingKey = true;
  renderCredential();
  try {
    await credentialsReady;
    const result = await api('/api/provider-key/' + provider, JSON.stringify({key, remember}), {'Content-Type': 'application/json'});
    unavailableKeys.delete(provider);
    if (result.configured) configuredKeys.add(provider);
    else configuredKeys.delete(provider);
    if (result.remembered) rememberedKeys.add(provider);
    else rememberedKeys.delete(provider);
    if (remove || keyDrafts.get(provider)?.trim() === key) {
      keyDrafts.delete(provider);
      if ($('provider').value === provider) $('provider-key').value = '';
    }
    if ($('provider').value === provider) {
      $('remember-provider-key').checked = Boolean(result.remembered);
      clearModelTest();
      resetModelList();
    }
  } catch (error) {
    status(error.message, true);
  } finally {
    changingKey = false;
    renderCredential();
  }
}

function showProvider() {
  const local = $('provider').value === 'local';
  clearModelTest();
  $('ollama-help').hidden = !local;
  $('remote-settings').hidden = local;
  $('free-router-help').hidden = $('provider').value !== 'openrouter';
  $('manual-model').hidden = local;
  $('manual-model').open = false;
  $('provider-key').value = keyDrafts.get($('provider').value) || '';
  $('remember-provider-key').checked = rememberedKeys.has($('provider').value);
  $('model').value = savedModel();
  renderCredential();
  resetModelList();
}

async function refreshModels() {
  if ($('provider').value !== 'local') {
    await credentialsReady;
    if (unavailableKeys.has($('provider').value) && !$('provider-key').value.trim()) await refreshCredentials();
  }
  const provider = $('provider').value;
  const key = $('provider-key').value.trim();
  if (provider !== 'local' && !key && !configuredKeys.has(provider)) {
    if (unavailableKeys.has(provider)) {
      setText('model-status', tr(credentialUnavailable));
      return;
    }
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
$('provider-key').oninput = () => {
  keyDrafts.set($('provider').value, $('provider-key').value);
  clearModelTest();
  resetModelList();
  renderCredential();
};
$('save-provider-key').onclick = () => storeProviderKey(false);
$('forget-provider-key').onclick = () => storeProviderKey(true);
$('remember-provider-key').onchange = renderCredential;
function refreshCredentials() {
  if (credentialsReady) return credentialsReady;
  credentialsReady = api('/api/provider-keys').then(({configured, remembered = [], canRemember, unavailable = []}) => {
    canRememberKey = Boolean(canRemember);
    unavailableKeys = new Set(unavailable);
    for (const provider of configured) configuredKeys.add(provider);
    for (const provider of remembered) rememberedKeys.add(provider);
    $('remember-provider-key').checked = rememberedKeys.has($('provider').value);
    renderCredential();
    if (configuredKeys.has($('provider').value) && !modelListLoaded && !$('refresh-models').disabled) resetModelList();
  }).catch(error => {
    unavailableKeys = new Set(['openai', 'openrouter']);
    if ($('provider').value !== 'local') setText('credential-status', error.message);
  }).finally(() => { credentialsReady = null; });
  return credentialsReady;
}

async function checkSavedKey(provider) {
  await credentialsReady;
  if (unavailableKeys.has(provider)) await refreshCredentials();
  if (unavailableKeys.has(provider)) throw new Error(tr(credentialUnavailable));
  if (!configuredKeys.has(provider)) throw new Error(tr("Enter an API key in Settings."));
}

void refreshCredentials();
$('refresh-models').onclick = refreshModels;
$('model-filter').oninput = renderModels;
$('model-choices').onchange = () => {
  clearModelTest();
  if (!$('model-choices').value) return renderModels();
  $('model').value = $('model-choices').value;
  localStorage.setItem('sinwa-model-' + $('provider').value, $('model').value);
  renderAutomaticSummaryModel();
  renderModels();
  if (native && $('provider').value === 'local') void syncShortcutMode();
};
$('model').oninput = () => {
  clearModelTest();
  localStorage.setItem('sinwa-model-' + $('provider').value, $('model').value.trim());
  renderAutomaticSummaryModel();
  renderModels();
};
showProvider();
function renderAutomaticSummaryModel() {
  const model = savedModel('local');
  setText('auto-summary-model', model ? tr("Ollama model: {model}", {model}) :
    tr("Choose an Ollama model in Text models to use automatic summaries."));
}
renderAutomaticSummaryModel();

for (const id of ['detect-meetings', 'auto-meeting', 'auto-stop-meeting', 'auto-transcribe', 'auto-summary', 'auto-save-meeting',
    'include-live-caption', 'include-live-speakers', 'include-native-audio', 'auto-title-hints']) {
  // Older releases allowed any live option to start the caption stream.
  const key = id === 'include-live-caption' ? 'sinwa-meeting-live-enabled' : 'sinwa-' + id;
  const saved = localStorage.getItem(key);
  $(id).checked = saved === '1' || (saved === null && ['detect-meetings', 'auto-stop-meeting', 'auto-transcribe', 'auto-summary', 'auto-save-meeting'].includes(id));
  $(id).onchange = () => {
    localStorage.setItem(key, $(id).checked ? '1' : '0');
    if (id === 'include-live-caption') syncLiveMeetingSettings();
    if (id === 'include-native-audio') {
      if ($(id).checked) $('include-system').checked = false;
      renderMeetingSource();
    }
    if (id === 'auto-meeting' && $(id).checked) {
      $('detect-meetings').checked = true;
      localStorage.setItem('sinwa-detect-meetings', '1');
    }
    if (native && ['detect-meetings', 'auto-meeting'].includes(id)) {
      void desktopCommand('settings', {detect_meetings: $('detect-meetings').checked ? 'on' : 'off'});
    }
    if (id === 'auto-summary' && $(id).checked) {
      $('auto-transcribe').checked = true;
      localStorage.setItem('sinwa-auto-transcribe', '1');
    }
    if (id === 'auto-transcribe' && !$(id).checked) {
      $('auto-summary').checked = false;
      localStorage.setItem('sinwa-auto-summary', '0');
    }
    if (['auto-title-hints', 'detect-meetings', 'auto-meeting', 'auto-stop-meeting'].includes(id)) meetingSignal(meetingCandidates);
  };
}
$('auto-summary').checked &&= $('auto-transcribe').checked;
$('include-system').onchange = () => {
  if ($('include-system').checked) {
    $('include-native-audio').checked = false;
    localStorage.setItem('sinwa-include-native-audio', '0');
  }
  renderMeetingSource();
};
$('meeting-settings-link').onclick = () => {
  openPanel('settings');
  $('meeting-settings').scrollIntoView({block: 'start'});
  $('meeting-limit').focus({preventScroll: true});
};

function syncLiveMeetingSettings(active = Boolean(capture?.meeting)) {
  const options = $('meeting-live-options');
  options.hidden = !$('include-live-caption').checked;
  options.disabled = options.hidden || active;
}

document.querySelector('.capture-options').addEventListener('change', () => {
  setText('meeting-capture-warning', '');
});

function renderMeetingSource(source = !$('native-audio-setting').hidden && $('include-native-audio').checked ?
  'windows' : !$('include-system').disabled && $('include-system').checked ? 'shared' : 'mic') {
  setText('meeting-audio-source', tr({
    mic: "Audio source: microphone. To capture other participants, add Windows output or share a tab with audio.",
    windows: "Audio source: microphone and the default Windows output device.",
    shared: "Audio source: microphone and the tab or screen you share with audio.",
  }[source]));
}

syncLiveMeetingSettings();
syncCaptureOptions();
renderMeetingSource();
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
function sendMeetingPrompt(id) {
  if (macos) void api('/api/meet/prompt', JSON.stringify({id, language: interfaceLanguage.value})).catch(error => status(error.message, true));
  else void desktopCommand('meeting-prompt', {id});
}

function startDetected(id) {
  const match = meetingCandidates.length === 1 && meetingCandidates[0];
  if (!match || (match.id !== id && match.replaces !== id) || !$('detect-meetings').checked) return;
  openPanel('meetings');
  meetingScreen('record');
  if (capture || job || requestingMic || nativeActive || finishingMeetingAudio || importing) return;
  // Screen sharing requires a user gesture inside the renderer.
  if (nativePopup && ($('include-system').checked || $('include-video').checked)) {
    $('record-meeting').focus();
    status(tr("Start recording here to choose the screen to share."));
    return;
  }
  void toggleMic(true);
}

function dismissMeetingPrompt() {
  if (popupCandidate) { popupSeen.add(popupCandidate); rememberPrompt(); }
  $('meeting-detected').hidden = true;
}
$('open-detected').onclick = () => {
  const id = popupCandidate;
  dismissMeetingPrompt();
  if (id) startDetected(id);
  else { openPanel('meetings'); meetingScreen('record'); }
};
$('dismiss-detected').onclick = dismissMeetingPrompt;

const summaryDefault = $('summary-language-default');
const savedSummaryLanguage = localStorage.getItem('sinwa-summary-language');
summaryDefault.value = textLanguages.includes(savedSummaryLanguage) ? savedSummaryLanguage : 'th';
$('summary-language').value = summaryDefault.value;
summaryDefault.onchange = () => {
  localStorage.setItem('sinwa-summary-language', summaryDefault.value);
  $('summary-language').value = summaryDefault.value;
};
const defaultTemplate = $('summary-template-default');
const customSummary = $('custom-summary');
customSummary.value = localStorage.getItem('sinwa-custom-summary') || '';
customSummary.onchange = () => localStorage.setItem('sinwa-custom-summary', customSummary.value.trim());
const savedTemplate = localStorage.getItem('sinwa-summary-template');
defaultTemplate.value = summaryTemplates.includes(savedTemplate) ? savedTemplate : 'general';
defaultTemplate.onchange = () => {
  localStorage.setItem('sinwa-summary-template', defaultTemplate.value);
  if (!meetingId) $('summary-template').value = defaultTemplate.value;
};

function meetingSignal(windows, ended) {
  if (ended !== undefined) endedMeetings = new Set(ended);
  meetingCandidates = typeof windows === 'string' ? (windows ? [{id: windows, app: windows}] : []) : windows;
  const candidates = $('detect-meetings').checked ? meetingCandidates.filter(item =>
    !macos || item.confirmed || item.app === 'Zoom' || $('auto-title-hints').checked) : [];
  const eligible = candidates.filter(candidate => {
    // A macOS Teams title can offer a prompt, never authorize capture by itself.
    if (macos && candidate.app === 'Microsoft Teams') return candidate.confirmed === true;
    return candidate.confirmed !== false || $('auto-title-hints').checked;
  });
  const target = capture?.meetingTarget || startingMeeting;
  // A window-to-tab match can suppress a duplicate prompt. It does not prove
  // that an end from the browser tab belongs to the recording's original call.
  const alias = target && candidates.find(candidate => candidate.replaces === target);
  if (alias) rememberMeetingAttempt(alias.id);
  if (capture?.meetingTarget && !capture.stopping && $('detect-meetings').checked) {
    if (endedMeetings.has(target) && $('auto-stop-meeting').checked) {
      capture.meetingEnded = true;
      finishMic(false);
    } else {
      const missing = endedMeetings.has(target) || !candidates.some(candidate => candidate.id === target);
      if (missing && !capture.signalMissing) {
        setText('meeting-capture-warning', tr("The meeting may have ended. Recording continues until you stop it."));
      } else if (!missing && capture.signalMissing &&
          $('meeting-capture-warning').textContent === tr("The meeting may have ended. Recording continues until you stop it.")) {
        setText('meeting-capture-warning', capture.outputWarning);
      }
      capture.signalMissing = missing;
    }
  }
  const selected = eligible.length === 1 ? eligible[0] : undefined;
  const display = selected || (candidates.length === 1 ? candidates[0] : undefined);
  detectedMeetingId = selected?.id || '';
  // A title hint may prompt the user even when it cannot authorize automatic recording.
  const candidate = candidates.length === 1 ? candidates[0] : undefined;
  const previousPrompts = popupSeen;
  popupSeen = new Set([...popupSeen].filter(id => candidates.some(item => item.id === id || item.replaces === id)));
  if (candidate?.replaces && popupSeen.has(candidate.replaces)) popupSeen.add(candidate.id);
  const busy = capture || requestingMic || job || textJob || nativeActive || importing || finishingMeetingAudio;
  const canAutoRecord = selected && $('auto-meeting').checked && !attemptedMeetings.has(selected.id) && !endedMeetings.has(selected.id) && !busy;
  const needsSharedTab = canAutoRecord && (!$('include-system').disabled && $('include-system').checked ||
    !$('include-video').disabled && $('include-video').checked);
  const blocked = canAutoRecord && !needsSharedTab && hasUnsavedRecording();
  const hint = needsSharedTab ? "Detected {name}. Start recording manually to choose the tab with audio." :
    blocked ? "Detected a {name} window. Save the previous audio before recording." :
    display?.confirmed ? "Joined a Google Meet call" : "Detected a {name} window";
  setText('meeting-detected-label', display ? tr(hint, {name: display.app}) : candidates.length > 1 ?
    tr("Several meeting windows were detected. Start recording manually.") : '');
  if (previousPrompts.size !== popupSeen.size || [...previousPrompts].some(id => !popupSeen.has(id))) rememberPrompt();
  const offer = candidate && !busy && (!canAutoRecord || needsSharedTab || blocked);
  const next = offer ? candidate.id : '';
  if (next !== popupCandidate) {
    popupCandidate = next;
    if (nativePopup) {
      const id = next && !popupSeen.has(next) ? next : '';
      if (id) { popupSeen.add(id); rememberPrompt(); }
      sendMeetingPrompt(id);
    }
  }
  $('meeting-detected').hidden = nativePopup || !offer || popupSeen.has(next);
  if (blocked) {
    $('recording-protection').hidden = false;
  } else if (canAutoRecord && !needsSharedTab) {
    rememberMeetingAttempt(selected.id);
    openPanel('meetings');
    void toggleMic(true, true);
  }
}

async function runTextJob(button, report, execute) {
  if (textJob) return report(tr("A text task is already running."), true);
  button.disabled = true;
  const current = {id: crypto.randomUUID(), cancelled: false, sent: false};
  textJob = current;
  completed = false;
  $('cancel-text').hidden = false;
  $('cancel-text').disabled = false;
  const stopProgress = observeProgress(current);
  renderActivity();
  try {
    return await execute(current);
  } catch (error) {
    if (!current.cancelled) report(error.message, true);
  } finally {
    stopProgress();
    textJob = undefined;
    $('cancel-text').hidden = true;
    renderActivity();
    button.disabled = false;
    if (current.cancelled) report(tr("Text submission cancelled"));
  }
}

async function textTask(button, task, text, output, isCurrent = () => true, report = status) {
  if (!text.trim()) return report(tr("Enter text to continue."), true);
  return runTextJob(button, report, async current => {
    report(tr("Processing text…"));
    const config = await textProvider(button, () => current.cancelled);
    if (current.cancelled) return;
    if (!config) return report(tr("Text submission cancelled"));
    if (!isCurrent()) return report(tr("The source text changed. Run the text action again."), true);
    current.sent = true;
    const data = await api('/api/text', JSON.stringify({task, text, ...config}), {
      'Content-Type': 'application/json', 'X-Job': current.id,
    });
    if (current.cancelled) return;
    if (!isCurrent()) return report(tr("The source text changed. Run the text action again."), true);
    if (typeof data?.text !== 'string' || !data.text.trim()) {
      throw new Error(tr("The text model returned no text. Try another model."));
    }
    const result = $(output);
    result.value = data.text.trim();
    result.lang = textLanguages.includes(task) ? task : '';
    result.hidden = $(output + '-label').hidden = false;
    if (output === 'document-draft') $('document-download').hidden = false;
    if (!result.closest('.panel')?.hidden && [document.body, button].includes(document.activeElement)) {
      result.scrollIntoView({block: 'nearest'});
    }
    if (report === status) finished();
    report(tr("Text processing complete"));
  });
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
  $('review-' + view + '-words').onclick = async () => {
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
    const detail = preview + (matched.size > 12 ? '\n' + tr("More matching corrections will also be applied.") : '');
    if (!await confirmAction(tr("Apply these name corrections?"), detail, {accept: "Apply"})) return;
    if (edits.some(edit => !edit.field.isConnected || edit.field.value !== edit.before)) return;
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

function setDictationMode(mode) {
  dictationMode = mode === 'toggle' ? 'toggle' : 'hold';
  $('welcome-hold').hidden = dictationMode !== 'hold';
  $('welcome-toggle').hidden = dictationMode !== 'toggle';
  $('dictation-mode').value = $('shortcut-activation').value = dictationMode;
  setMicControl(nativeActive || Boolean(capture && !capture.meeting));
}

async function chooseDictationMode(mode) {
  if (heldDictation || nativeActive || capture || requestingMic) {
    setDictationMode(dictationMode);
    return;
  }
  if (native && !await desktopCommand('settings', {shortcut_activation: mode})) {
    setDictationMode(dictationMode);
    return;
  }
  localStorage.setItem('sinwa-dictation-mode', mode);
  setDictationMode(mode);
}

function startDictationHold(key) {
  if (heldDictation || releasingHold || nativeActive || capture || job || requestingMic || $('app-confirm').open) return;
  const hold = {key, released: false};
  heldDictation = hold;
  hold.start = toggleMic(false, false, false, hold);
}

function releaseDictationHold(key) {
  const hold = heldDictation;
  if (!hold || (key !== undefined && key !== hold.key)) return;
  hold.released = true;
  heldDictation = undefined;
  releasingHold = true;
  void hold.start.then(result => {
    if (native && result) return desktopCommand('stop-record');
    if (capture?.hold === hold) finishMic(false);
  }).finally(() => { releasingHold = false; });
}

const dictationMic = $('mic');
dictationMic.onclick = event => {
  if (dictationMode === 'toggle' || event.detail === 0) void toggleMic();
};
dictationMic.onpointerdown = event => {
  if (dictationMode !== 'hold' || event.button !== 0) return;
  dictationMic.setPointerCapture(event.pointerId);
  startDictationHold(event.pointerId);
};
dictationMic.onpointerup = dictationMic.onpointercancel = dictationMic.onlostpointercapture =
  event => releaseDictationHold(event.pointerId);
dictationMic.onkeydown = event => {
  if (dictationMode !== 'hold' || !['Space', 'Enter'].includes(event.code)) return;
  event.preventDefault();
  if (!event.repeat) startDictationHold(event.code);
};
dictationMic.onkeyup = event => {
  if (dictationMode !== 'hold' || !['Space', 'Enter'].includes(event.code)) return;
  event.preventDefault();
  releaseDictationHold(event.code);
};
dictationMic.onblur = () => {
  if (['Space', 'Enter'].includes(heldDictation?.key)) releaseDictationHold();
};
$('dictation-mode').onchange = event => chooseDictationMode(event.target.value);
$('shortcut-activation').onchange = event => chooseDictationMode(event.target.value);
setDictationMode(dictationMode);
$('meeting-input').onchange = () => {
  $('meeting-input-help').hidden = !$('meeting-input').value;
};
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
    recordingInfo = {id, created: file.lastModified};
    meetingScreen('record');
    recordedTranslationLanguage = '';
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
  if (!id || !await confirmAction(tr("Delete this recovery copy?"), "", {accept: "Delete", danger: true})) return;
  try {
    await removeDraft(id);
    await renderDrafts();
  } catch (error) {
    status(error.message, true);
  }
};

function hasUnsavedRecording() {
  return (recordingFile && !recordingDownloadRequested && (!recordingDraftId || recordingDraftId !== securedDraftId)) || (recordingVideo && !videoDownloadRequested) ||
    (recordingLoopback && !recordingLoopback.mixed && !loopbackDownloadRequested);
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
  if (!await confirmAction(tr("Delete all saved clips on this device?"), "", {accept: "Delete", danger: true})) return;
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
  rememberMeetingAttempt(detectedMeetingId);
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
  rememberMeetingAttempt(detectedMeetingId);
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
$('pause-meeting').onclick = () => {
  const entry = capture;
  if (!entry?.canPause || entry.stopping) return;
  try {
    if (entry.pausedAt && entry.recorder.state === 'paused') {
      entry.recorder.resume();
      entry.pausedMs += Date.now() - entry.pausedAt;
      entry.pausedAt = undefined;
    } else if (!entry.pausedAt && entry.recorder.state === 'recording') {
      entry.recorder.pause();
      entry.pausedAt = Date.now();
    }
    renderActivity();
  } catch (error) {
    status(error.message, true);
  }
};
$('discard').onclick = () => capture ? finishMic(true) : nativeActive && desktopCommand('discard');
$('mic-import').onclick = () => $('mic-file').click();
$('mic-file').onchange = () => {
  if ($('mic-file').files[0]) transcribe($('mic-file').files[0], false, showDictation, {engine: activeAsrEngine});
  $('mic-file').value = '';
};
function meetingRecognition() {
  const language = $('meeting-input').value;
  return language ? {engine: 'whisper', language: language === 'auto' ? '' : language} :
    {engine: activeAsrEngine, language: configuredAsrLanguage(activeAsrEngine)};
}

async function processMeeting(file, automaticSummary = false, recognition = meetingRecognition(), importedId) {
  if (!file) return status(tr("Choose a meeting file."), true);
  if (job || busyMeetingId || deletingMeetingId) return status(tr("A transcription is already running."), true);
  const recorded = file === recordingFile;
  const queued = meetingImports.find(entry => entry.id === importedId);
  const batch = importing && meetingImports.length > 1;
  flushNoteEdits();
  const sourceId = importedId || (recorded ? recordingInfo?.id : undefined);
  const existing = savedMeetings().find(item => item.id === sourceId || (recorded && item.draftId && item.draftId === recordingDraftId));
  if (existing?.rows.length) {
    const replace = await confirmAction(tr("Replace the saved transcript?"),
      tr("This replaces the transcript and speaker edits in “{name}” and clears its summary and translation. Your personal notes will stay.", {name: existing.name}),
      {accept: "Replace transcript", danger: true});
    if (!replace) return null;
    if (job || busyMeetingId || deletingMeetingId || capture || requestingMic || finishingMeetingAudio || (recorded && file !== recordingFile)) return false;
  }
  const id = existing?.id || (recorded ? recordingInfo?.id : importedId) || crypto.randomUUID();
  const originPage = meetingPage;
  const originRequest = ++historyOpenRequest;
  busyMeetingId = id;
  try {
    renderHistory();
    const loopback = recorded && recordingLoopback && !recordingLoopback.mixed ? recordingLoopback : undefined;
    const media = {primary: file, video: recorded ? recordingVideo : undefined,
      draftId: existing?.draftId || (recorded ? recordingDraftId : undefined),
      info: {...(recorded ? recordingInfo : {}), ...existing?.info, id, name: existing?.name || (recorded ? recordingInfo?.name : undefined),
        personal: existing?.notes?.personal ?? (recorded ? recordingInfo?.personal : '')}};
    let lowSpeech = false;
    let receivedSpeech = false;
    let viewed = false;
    let cancelled = false;
    const done = await transcribe(file, true, data => {
      lowSpeech = data.lowSpeech;
      if (!data.rows?.some(row => row.text.trim())) return;
      receivedSpeech = true;
      if (media.info.autoTitle) {
        const firstLine = data.rows.find(row => row.text.trim()).text.trim().split(/\r?\n/u)[0];
        const letters = Array.from(firstLine);
        media.info.name = letters.length > 80 ? letters.slice(0, 79).join('') + '…' : firstLine;
        media.info.autoTitle = false;
      }
      media.info.duration ??= data.audioSeconds || data.rows.at(-1).end;
      media.info.created ??= Date.now();
      if (queued) queued.result = {data, media};
      if (batch) return;
      viewed = !$('meetings').hidden && originPage === meetingPage && originRequest === historyOpenRequest;
      showMeeting(data, media, undefined, viewed);
      if (recorded && recordedTranslationLanguage) $('meeting-language').value = recordedTranslationLanguage;
    },
      {...recognition, loopback, onCancelled: () => { cancelled = true; }});
    if (!done || (!batch && meetingId !== id) || !receivedSpeech) {
      const latest = existing && savedMeetings().find(item => item.id === id);
      if (!cancelled && latest && !latest.rows.length) {
        try {
          writeMeetingHistory({...latest, state: 'failed', detail: $('status').textContent.slice(0, 240)});
        } catch { status(tr("Could not save meeting history. Export the transcript to keep a copy."), true); }
      }
      return false;
    }
    const saveAutomatically = $('auto-save-meeting').checked || Boolean(existing);
    if (saveAutomatically) {
      try {
        const record = batch ? {id, unread:true, name: file.name.replace(/\.[^.]+$/, ''), rows: queued.result.data.rows,
          info: {...media.info, language: queued.result.data.language}} : {...currentMeetingRecord(), unread: !viewed};
        writeMeetingHistory(record);
      } catch {
        status(tr("Could not save meeting history. Export the transcript to keep a copy."), true);
        if (importedId) return false;
      }
    }
    if (!automaticSummary || lowSpeech) return true;
    const model = savedModel('local');
    if (!model) {
      status(tr("Transcript ready. Set up local Ollama for automatic summaries or choose a provider for this meeting."));
      return true;
    }
    const summarized = await summarizeMeeting({localModel: model, language: summaryDefault.value,
      template: $('summary-template-default').value});
    if (summarized && id === meetingId && meetingPage === 'review') chooseMeetingView('notes');
    if (summarized && saveAutomatically && id === meetingId && savedMeetings().some(item => item.id === id)) {
      try {
        writeMeetingHistory(currentMeetingRecord());
      } catch {
        status(tr("Could not save meeting history. Export the transcript to keep a copy."), true);
      }
    }
    return true;
  } finally {
    busyMeetingId = undefined;
    renderHistory();
  }
}

let maxMeetingBytes = 256 * 1024 * 1024;
let meetingImports = [];
let importing = false;
let stopImports = false;
const importStates = {
  ready: "Ready to transcribe", working: "Transcribing", done: "Transcript ready",
  failed: "Transcription failed", cancelled: "Transcription cancelled",
  empty: "The file is empty.", large: "The file exceeds the import limit.",
};

function renderMeetingImports() {
  setText('meeting-import-limit', tr("Up to {size} MiB per file", {size: maxMeetingBytes / 1024 ** 2}));
  const list = $('meeting-import-list');
  list.replaceChildren(...meetingImports.map(entry => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    const state = document.createElement('span');
    name.textContent = entry.file.name + ' · ' + (entry.file.size < 1048576 ? Math.ceil(entry.file.size / 1024) + ' KiB' : (entry.file.size / 1048576).toFixed(1) + ' MiB');
    state.textContent = tr(importStates[entry.state]);
    state.className = ['failed', 'empty', 'large'].includes(entry.state) ? 'import-error' : 'muted';
    item.append(name, state);
    if (entry.state === 'done' && entry.result) {
      const view = historyButton('Open', () => {
        const saved = markMeetingRead(entry.id);
        showMeeting(saved ? {...entry.result.data, rows: saved.rows} : entry.result.data, entry.result.media, saved);
      });
      view.disabled = importing;
      item.append(view);
    }
    if (['failed', 'cancelled'].includes(entry.state)) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = tr("Retry");
      retry.disabled = importing;
      retry.onclick = () => runMeetingImports([entry]);
      item.append(retry);
    }
    return item;
  }));
  list.hidden = !meetingImports.length;
  $('meeting-file').disabled = $('process-meeting').disabled = importing;
}

function selectMeetingFiles(files) {
  if (importing) return;
  meetingImports = [...files].map(file => ({file, id: crypto.randomUUID(),
    state: !file.size ? 'empty' : file.size > maxMeetingBytes ? 'large' : 'ready'}));
  $('meeting-import-status').hidden = true;
  renderMeetingImports();
}

async function runMeetingImports(entries) {
  if (importing || job) return status(tr("A transcription is already running."), true);
  if (capture || requestingMic || finishingMeetingAudio) return status(tr("Finish recording before importing files."), true);
  if (!meetingImports.length) return status(tr("Choose a meeting file."), true);
  const available = entries.filter(entry => !['empty', 'large'].includes(entry.state));
  if (!available.length) return status(tr("Choose a valid audio or video file."), true);
  importing = true;
  stopImports = false;
  const recognition = meetingRecognition();
  const multi = meetingImports.length > 1;
  try {
    for (const entry of available) {
      const previousState = entry.state;
      entry.state = 'working';
      renderMeetingImports();
      try {
        const done = await processMeeting(entry.file, false, recognition, entry.id);
        entry.state = done ? 'done' : stopImports ? 'cancelled' : done === null ? previousState : 'failed';
      } catch (error) {
        entry.state = 'failed';
        status(error.message, true);
      }
      if (stopImports) break;
    }
  } finally {
    importing = false;
    renderHistory();
    renderMeetingImports();
    if (multi) {
      const done = meetingImports.filter(entry => entry.state === 'done').length;
      setText('meeting-import-status', tr("{done} of {total} files transcribed", {done, total: meetingImports.length}));
      $('meeting-import-status').hidden = false;
    }
  }
}

$('meeting-file').onchange = event => selectMeetingFiles(event.target.files);
$('process-meeting').onclick = () => runMeetingImports(meetingImports.length === 1 ? meetingImports :
  meetingImports.filter(entry => entry.state !== 'done'));
const meetingDrop = $('meeting-drop');
const fileDrag = event => event.dataTransfer?.types.includes('Files');
$('meetings').addEventListener('dragover', event => { if (fileDrag(event)) event.preventDefault(); });
$('meetings').addEventListener('drop', event => { if (fileDrag(event)) event.preventDefault(); });
meetingDrop.addEventListener('dragover', event => {
  if (fileDrag(event) && !importing) meetingDrop.classList.add('dragover');
});
meetingDrop.addEventListener('dragleave', event => {
  if (!meetingDrop.contains(event.relatedTarget)) meetingDrop.classList.remove('dragover');
});
meetingDrop.addEventListener('drop', event => {
  meetingDrop.classList.remove('dragover');
  if (!fileDrag(event) || importing) return;
  $('meeting-file').value = '';
  selectMeetingFiles(event.dataTransfer.files);
});
void session.then(info => {
  if (info.maxAudioBytes > 0) maxMeetingBytes = info.maxAudioBytes;
  renderMeetingImports();
}).catch(() => {});
$('transcribe-recording').onclick = () => processMeeting(recordingFile);
$('cancel-job').onclick = async () => {
  const current = job;
  if (!current || current.cancelled) return;
  current.cancelled = true;
  $('cancel-job').disabled = true;
  if (importing) stopImports = true;
  status(tr("Cancelling…"));
  renderJobProgress();
  let failure;
  try {
    await api('/api/cancel/' + current.id, undefined, {}, AbortSignal.timeout(4000));
  } catch (error) {
    if (error.status !== 409) failure = error;
  } finally {
    current.controller.abort();
    if (!job || job === current) status(failure?.message || tr("Transcription cancelled"), Boolean(failure));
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

function clearMeetingTranslation() {
  meetingTranslationRevision++;
  $('meeting-translation').value = '';
  $('meeting-translation').lang = '';
  $('meeting-translation').hidden = $('meeting-translation-label').hidden = true;
  $('meeting-translation-status').hidden = true;
}

$('meeting-language').addEventListener('change', () => { meetingTranslationRevision++; });
$('rows').addEventListener('input', clearMeetingTranslation);
$('translate-meeting').onclick = () => {
  const report = (message, error = false) => {
    const feedback = $('meeting-translation-status');
    feedback.hidden = false;
    feedback.classList.toggle('error', error);
    setText(feedback.id, localizeMessage(message));
  };
  if (!rows.some(row => row.text.trim())) return report(tr("Enter text to continue."), true);
  const revision = meetingTranslationRevision;
  return textTask($('translate-meeting'), $('meeting-language').value, meetingText('txt'), 'meeting-translation',
    () => meetingTranslationRevision === revision, report);
};
function showSummary(text, sources, language = '', template = 'general') {
  const sourceList = $('summary-sources');
  sourceList.replaceChildren();
  summarySources = sources;
  summaryTemplate = template;
  for (const item of sources) {
    const block = document.createElement('div');
    block.className = 'summary-source';
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.textContent = time(item.start);
    jump.onclick = () => {
      const row = $('rows').children[item.row - 1];
      if (!row) return;
      chooseMeetingView('transcript');
      row.scrollIntoView({block: 'center'});
      row.querySelector('textarea').focus({preventScroll: true});
      if (!meetingPlayer().hidden) meetingPlayer().currentTime = item.start;
    };
    const quote = document.createElement('span');
    quote.textContent = item.quote;
    block.append(jump, quote);
    sourceList.append(block);
  }
  $('source-quotes').hidden = sourceList.hidden = !sources.length;
  $('source-quotes').open = false;
  $('summary').value = text;
  $('summary').lang = language;
  $('export-summary').hidden = $('summary').hidden = $('summary-label').hidden = !text;
}

async function summarizeMeeting({localModel, language = $('summary-language').value,
  template = $('summary-template').value} = {}) {
  const emphasis = template === 'custom' ? customSummary.value.trim() : '';
  if (template === 'custom' && !emphasis) return status(tr("Describe custom notes in Settings before summarizing."), true);
  const snapshot = rows;
  const transcript = rows.map(({start, speaker, text}) => ({start, speaker, text}));
  if (!transcript.some(row => row.text.trim())) return status(tr("Enter text to continue."), true);
  const button = $('summarize');
  const matchesTranscript = () => rows === snapshot && rows.length === transcript.length &&
    rows.every((row, i) => row.text === transcript[i].text && row.speaker === transcript[i].speaker && row.start === transcript[i].start);
  return runTextJob(button, status, async current => {
    status(tr("Summarizing and checking sources…"));
    const config = localModel ? {provider: 'local', model: localModel} : await textProvider(button, () => current.cancelled);
    if (current.cancelled) return;
    if (!config) return status(tr("Transcript submission cancelled"));
    if (!matchesTranscript()) return status(tr("The transcript changed. Generate the summary again."));
    current.sent = true;
    const data = await api('/api/text', JSON.stringify({
      task: 'summary', rows: transcript, language, template, ...(emphasis ? {emphasis} : {}), ...config,
    }), {'Content-Type': 'application/json', 'X-Job': current.id});
    if (current.cancelled) return;
    if (!matchesTranscript()) {
      return status(tr("The transcript changed. Generate the summary again."));
    }
    const labels = {discussion: "Discussion", decision: "Decision", action: "Action item"};
    const traditionalLabels = {discussion: "討論", decision: "決定", action: "待辦事項"};
    const lines = data.items.map(item => {
      const label = language === 'zh-Hant' ? traditionalLabels[item.kind] || traditionalLabels.discussion :
        tr(labels[item.kind] || labels.discussion, {}, language);
      return `${label} [${time(item.start)}] ${item.text}`;
    });
    showSummary(lines.join('\n') || tr("No summary items could be verified against the transcript."), data.items, language, template);
    finished();
    status(data.rejected ? tr("Excluded {n} items without verified sources", {n: data.rejected}) :
      tr("Summary and sources are ready for review."));
    return true;
  });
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
  if (!native && !$('app-confirm').open && !event.repeat && event.altKey && event.shiftKey && event.code === 'KeyD') {
    event.preventDefault();
    openPanel('dictation');
    if (dictationMode === 'hold') startDictationHold('shortcut');
    else void toggleMic();
  }
});
document.addEventListener('keyup', event => {
  if (heldDictation?.key === 'shortcut' && (event.code === 'KeyD' || !event.altKey || !event.shiftKey)) {
    releaseDictationHold('shortcut');
  }
});
window.addEventListener('blur', () => releaseDictationHold());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseDictationHold();
});

const historyKey = 'sinwa-meetings';

function savedMeetings() {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || '[]');
    return Array.isArray(saved) ? saved.filter(item =>
      typeof item?.id === 'string' && typeof item.name === 'string' && Array.isArray(item.rows) &&
      item.rows.every(row => typeof row?.text === 'string' && typeof row.speaker === 'string' &&
        Number.isFinite(row.start) && Number.isFinite(row.end))) : [];
  } catch {
    return [];
  }
}

function historyButton(label, click, text = tr(label)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  button.setAttribute('aria-label', tr(label));
  button.onclick = click;
  return button;
}

function meetingHistoryState(item) {
  if (busyMeetingId === item.id) return 'working';
  if (item.rows.length) return 'ready';
  return item.state === 'failed' ? 'failed' : 'recorded';
}

function renderHistory() {
  // A dictation-only launch should not deserialize any saved transcripts.
  if ($('meetings').hidden) {
    historyDirty = true;
    return;
  }
  historyDirty = false;
  const saved = savedMeetings().sort((a, b) => (b.info?.created || 0) - (a.info?.created || 0));
  const query = $('meeting-search').value.trim().toLocaleLowerCase();
  const format = new Intl.DateTimeFormat(document.documentElement.lang, {dateStyle: 'medium', timeStyle: 'short'});
  const list = document.createDocumentFragment();
  for (const item of saved) {
    const date = Number.isFinite(item.info?.created) && Math.abs(item.info.created) <= 8.64e15 ? format.format(item.info.created) : '';
    if (![item.name, item.info?.app, date].join(' ').toLocaleLowerCase().includes(query)) continue;
    const line = document.createElement('li');
    const state = meetingHistoryState(item);
    line.dataset.state = state;
    const open = historyButton('Open', () => openSavedMeeting(item.id), '');
    open.className = 'note-link';
    open.setAttribute('aria-label', tr('Open') + ' · ' + item.name);
    open.disabled = Boolean(busyMeetingId || importing);
    const mark = document.createElement('span');
    mark.className = 'note-icon';
    mark.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    use.setAttribute('href', state === 'failed' ? '#i-warning' : '#i-notes');
    svg.append(use);
    mark.append(svg);
    const text = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = item.name;
    const meta = document.createElement('small');
    const duration = item.info?.duration ?? item.rows.at(-1)?.end;
    const stateLabel = {failed: 'Transcription failed', working: 'Transcribing', recorded: 'Ready to transcribe'}[state];
    meta.textContent = [date, item.info?.app, duration != null ? time(duration) : '', stateLabel && tr(stateLabel)].filter(Boolean).join(' · ');
    text.append(name, meta);
    open.append(mark, text);
    line.append(open);
    if (item.unread && state === 'ready') {
      const badge = document.createElement('small');
      badge.className = 'unread-note';
      badge.textContent = tr('New');
      line.append(badge);
    }
    if (state === 'failed' || state === 'recorded') {
      const retry = historyButton(state === 'failed' ? 'Retry' : 'Transcribe recording', () => retrySavedMeeting(item.id));
      retry.disabled = Boolean(busyMeetingId || importing || capture || !item.draftId);
      line.append(retry);
    }
    const flag = historyButton('Flag note', () => {
      try { writeMeetingHistory({...item, flagged: !item.flagged}); } catch (error) { status(error.message, true); }
    }, '⚑');
    flag.setAttribute('aria-pressed', Boolean(item.flagged));
    const menu = document.createElement('details');
    const toggle = document.createElement('summary');
    toggle.textContent = '•••';
    toggle.setAttribute('aria-label', tr('Note actions'));
    const remove = historyButton('Delete', async () => {
      menu.open = false;
      if (await confirmAction(tr('Delete this meeting note?'), item.name, {accept: 'Delete', danger: true})) await deleteSavedMeeting(item.id);
    });
    remove.disabled = Boolean(busyMeetingId || deletingMeetingId || importing);
    menu.append(toggle, remove);
    line.append(flag, menu);
    list.append(line);
  }
  $('no-matching').hidden = !saved.length || Boolean(list.childElementCount);
  $('history-rows').replaceChildren(list);
  $('saved-card').hidden = !saved.length;
  $('history-empty').hidden = Boolean(saved.length);
  $('export-history').disabled = !saved.length;
  $('mark-meetings-read').disabled = !saved.some(item => item.unread === true);
  $('history-rows').setAttribute('aria-busy', String(Boolean(busyMeetingId || importing)));
}

function markMeetingRead(id) {
  const current = savedMeetings().find(item => item.id === id);
  if (!current?.unread) return current;
  const read = {...current, unread: false};
  try {
    writeMeetingHistory(read);
  } catch (error) {
    status(error.message, true);
  }
  return read;
}

$('mark-meetings-read').onclick = () => {
  try {
    const items = savedMeetings().map(item => item.unread ? {...item, unread: false} : item);
    localStorage.setItem(historyKey, JSON.stringify(items));
    renderHistory();
  } catch (error) {
    status(error.message, true);
  }
};
window.addEventListener('storage', event => {
  if (event.key === historyKey || event.key === null) renderHistory();
});

$('meeting-search').oninput = renderHistory;
$('meeting-title').onchange = event => {
  meetingName = event.target.value.trim() || meetingName;
  event.target.value = meetingName;
  if (dirtyMeetingId) flushNoteEdits();
};

function flushNoteEdits() {
  clearTimeout(editTimer);
  if (!dirtyMeetingId || dirtyMeetingId !== meetingId) return;
  try {
    const previous = savedMeetings().find(item => item.id === meetingId);
    if (previous) writeMeetingHistory({...previous, ...currentMeetingRecord()});
    dirtyMeetingId = undefined;
  } catch { status(tr("Could not save meeting history. Export the transcript to keep a copy."), true); }
}

$('review').addEventListener('input', event => {
  if (!event.target.matches('#meeting-title, #personal-notes, #summary, #meeting-translation, #rows input, #rows textarea')) return;
  if (event.target.id === 'meeting-title') {
    meetingName = event.target.value.trim() || meetingName;
    meetingInfo = {...meetingInfo, autoTitle: false};
  }
  if (event.target.id === 'summary' && summarySources.length) {
    summarySources = [];
    $('source-quotes').hidden = true;
    $('summary-sources').replaceChildren();
  }
  dirtyMeetingId = meetingId;
  clearTimeout(editTimer);
  editTimer = setTimeout(flushNoteEdits, 400);
});
window.addEventListener('pagehide', flushNoteEdits);

function currentMeetingRecord() {
  const notes = {
    personal: $('personal-notes').value, summary: $('summary').value, translation: $('meeting-translation').value, sources: summarySources,
    summaryLanguage: $('summary').lang, translationLanguage: $('meeting-translation').lang,
    summaryTemplate,
  };
  return {id: meetingId, name: meetingName, rows: rows.map(row => ({...row})), notes,
    info: {autoTitle: meetingInfo?.autoTitle, duration: meetingInfo?.duration, app: meetingInfo?.app, created: meetingInfo?.created ?? Date.now(), language: meetingInfo?.language},
    ...(reviewDraftId ? {draftId: reviewDraftId} : {})};
}

function writeMeetingHistory(record) {
  const items = savedMeetings();
  const previous = items.find(item => item.id === record.id);
  if (previous?.flagged && record.flagged === undefined) record.flagged = true;
  if (previous?.unread && record.unread === undefined) record.unread = true;
  if (!record.rows.length && !record.state) record.state = previous?.state === 'failed' ? 'failed' : 'recorded';
  const saved = items.filter(item => item.id !== record.id);
  localStorage.setItem(historyKey, JSON.stringify([record, ...saved]));
  renderHistory();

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
  return {summary, translation, sources, personal: typeof notes?.personal === 'string' ? notes.personal.slice(0, 20000) : '',
    summaryTemplate: summary && summaryTemplates.includes(notes?.summaryTemplate) ? notes.summaryTemplate : undefined,
    summaryLanguage: textLanguages.includes(notes?.summaryLanguage) ? notes.summaryLanguage : '',
    translationLanguage: textLanguages.includes(notes?.translationLanguage) ? notes.translationLanguage : ''};
}

function readHistoryArchive(value) {
  const invalid = () => new Error(tr("Invalid or unsupported Sinwa history file."));
  if (value?.format !== historyKey || value.version !== 1 || !Array.isArray(value.meetings)) {
    throw invalid();
  }
  return value.meetings.map(meeting => {
    if (typeof meeting?.id !== 'string' || !meeting.id || meeting.id.length > 100
        || typeof meeting.name !== 'string' || meeting.name.length > 1024
        || !Array.isArray(meeting.rows) || (!meeting.rows.length && !['recorded', 'failed'].includes(meeting.state))) throw invalid();
    const rows = meeting.rows.map(row => {
      if (!Number.isFinite(row?.start) || !Number.isFinite(row.end) || row.start < 0
          || row.end < row.start || typeof row.speaker !== 'string' || typeof row.text !== 'string'
          || (row.speakerId !== undefined && typeof row.speakerId !== 'string')) throw invalid();
      return {start: row.start, end: row.end, speaker: row.speaker, speakerId: row.speakerId, text: row.text};
    });
    const created = meeting.info?.created;
    const app = typeof meeting.info?.app === 'string' ? meeting.info.app.slice(0, 100) : undefined;
    const language = typeof meeting.info?.language === 'string' && /^[a-z]{2,3}$/.test(meeting.info.language)
      ? meeting.info.language : undefined;
    const duration = Number.isFinite(meeting.info?.duration) && meeting.info.duration >= 0 ? meeting.info.duration : undefined;
    const info = {app, duration, created: Number.isFinite(created) && created > 0 && created < 8.64e15 ? created : undefined, language};
    return {id: meeting.id, name: meeting.name, rows, info, flagged: meeting.flagged === true,
      state: !rows.length ? 'recorded' : undefined, notes: readMeetingNotes(meeting.notes, rows)};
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
  if (deletingMeetingId) return;
  $('save').disabled = true;
  try {
    const id = meetingId;
    const media = reviewMedia;
    const video = reviewVideo;
    const draftId = reviewDraftId;
    const record = currentMeetingRecord();
    const retain = $('retain-media').checked && media;
    if (retain) {
      await meetingMedia('readwrite', store => store.put(video ? {primary: media, video} : media, id));
    }
    writeMeetingHistory(record);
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

async function openSavedMeeting(id) {
  if (busyMeetingId || importing || deletingMeetingId) return;
  flushNoteEdits();
  const saved = savedMeetings().find(item => item.id === id);
  if (!saved) return;
  const request = ++historyOpenRequest;
  let media;
  try {
    media = await meetingMedia('readonly', store => store.get(saved.id));
    if (!media && saved.draftId) {
      await finishingDrafts.get(saved.draftId);
      media = await restoreDraft(saved.draftId);
    }
  } catch {
    // The transcript may still be read when this OS profile cannot open the media store.
  }
  if (request !== historyOpenRequest || busyMeetingId || deletingMeetingId || importing) return;
  const current = markMeetingRead(id);
  if (current) showMeeting(current, media instanceof Blob ? {primary: media} : media || {}, current);
}

async function retrySavedMeeting(id) {
  if (job || busyMeetingId || importing || capture || requestingMic || finishingMeetingAudio) return;
  await openSavedMeeting(id);
  if (meetingId !== id || meetingPage !== 'review') return;
  if (!reviewMedia) return status(tr("No audio was recovered from this draft."), true);
  await processMeeting(recordingInfo?.id === id && recordingFile ? recordingFile : reviewMedia,
    $('auto-summary').checked, meetingRecognition(), id);
}
$('retry-note').onclick = () => retrySavedMeeting(meetingId);

function recordingStem(name) {
  if (typeof name !== 'string') return;
  const stem = name.replace(/(?:-screen)?\.(?:webm|m4a|mp4|ogg|wav)$/i, '').replace(/-screen$/, '');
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
  if (await confirmAction(tr("Delete the matching recovery copy?"),
    tr("This older meeting has a recovery copy with the same name."), {accept: "Delete copy", cancel: "Keep copy", danger: true})) return drafts[0].id;
}

async function deleteSavedMeeting(id) {
  const saved = savedMeetings().find(entry => entry.id === id);
  if (!saved || $('save').disabled || deletingMeetingId || busyMeetingId) return;
  let draftId;
  deletingMeetingId = id;
  try {
    draftId = await linkedDraftId(saved);
    await finishingDrafts.get(draftId);
    await removeMeetingMedia(id, draftId);
    localStorage.setItem(historyKey, JSON.stringify(savedMeetings().filter(item => item.id !== id)));
  } catch {
    status(tr("Could not remove the local recording."), true);
    return;
  } finally {
    deletingMeetingId = undefined;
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
    dirtyMeetingId = undefined;
    meetingId = undefined;
    meetingScreen('home');
    reviewMedia = reviewVideo = reviewDraftId = undefined;
    updateMeetingPlayback();
    $('review').hidden = true;
  }
  renderHistory();
  void renderDrafts();
  status(tr("Saved item deleted"));
}

meetingScreen('home');
window.addEventListener('storage', event => {
  if (event.storageArea === localStorage && (event.key === historyKey || event.key === null)) renderHistory();
});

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
  $('dictation-voice-filter-setting').hidden = input.value === 'live';
  input.disabled = false;
};
for (const [field, setting, fallback] of [
  ['shortcut-paste', 'shortcut_paste', 'auto'],
  ['dictation-silence', 'dictation_silence', 'off'],
  ['dictation-voice-filter', 'dictation_voice_filter', 'on'],
]) {
  const input = $(field);
  input.onchange = () => desktopCommand('settings', {
    [setting]: input.type === 'checkbox' ? (input.checked ? 'on' : 'off') : input.value || fallback,
  });
}

async function pollDesktop() {
  const state = await desktopCommand('state');
  if (state) {
    if (state.renderer && state.renderer !== $('about-runtime').dataset.renderer) {
      $('about-runtime').dataset.renderer = state.renderer;
      const runtime = (await session).runtime;
      setText('about-runtime', [runtime, state.renderer === 'qt' ? 'Qt WebEngine' : 'WebView2'].filter(Boolean).join(' · '));
    }
    const wasActive = nativeActive;
    const outputChanged = $('native-audio-setting').hidden === Boolean(state.loopbackAvailable);
    $('native-audio-setting').hidden = !state.loopbackAvailable;
    if (!nativeConfigured && state.loopbackAvailable && !$('include-system').checked &&
        localStorage.getItem('sinwa-include-native-audio') === null) {
      $('include-native-audio').checked = true;
    }
    if (!capture && outputChanged) renderMeetingSource();
    nativeActive = state.active;
    nativePhase = state.recordingPhase || 'recording';
    if (wasActive && !nativeActive && state.text) finished();
    renderActivity();
    nativePopup = state.meetingPopup === true;
    if (state.startMeeting) { popupSeen.add(state.startMeeting); rememberPrompt(); }
    meetingSignal(state.meetingWindows ?? state.meetingApp ?? '', state.endedMeetings ?? []);
    if (state.startMeeting) startDetected(state.startMeeting);
    setText('shortcut', 'Ctrl + Alt + ' + state.hotkey);
    if (!nativeConfigured) {
      nativeConfigured = true;
      if (localStorage.getItem('sinwa-detect-meetings') === null && state.detect_meetings !== undefined) {
        $('detect-meetings').checked = state.detect_meetings === 'on';
      } else if (state.detect_meetings !== undefined) {
        void desktopCommand('settings', {detect_meetings: $('detect-meetings').checked ? 'on' : 'off'});
      }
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
      setDictationMode(state.shortcut_activation);
      $('shortcut-paste').value = state.shortcut_paste || 'auto';
      $('dictation-silence').checked = state.dictation_silence === 'on';
      $('dictation-voice-filter').checked = state.dictation_voice_filter !== 'off';
      const recognition = $('dictation-recognition');
      recognition.value = recognition.dataset.savedMode = state.dictation_recognition === 'live' ? 'live' : 'quality';
      $('dictation-silence-setting').hidden = recognition.value !== 'live';
      $('dictation-voice-filter-setting').hidden = recognition.value === 'live';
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

async function pollMacMeetings() {
  try {
    const state = await api('/api/meet/observe', JSON.stringify({enabled: $('detect-meetings').checked}));
    meetingSignal(state.meetingWindows, state.endedMeetings ?? []);
    if (state.startMeeting) startDetected(state.startMeeting);
  } catch (error) { status(error.message, true); }
  setTimeout(pollMacMeetings, 1600);
}

session.then(({desktop, platform, speakerLabels, asrInstallation, meetingObserver, appVersion, runtime}) => {
  setText('about-version', appVersion ? 'v' + appVersion : '—');
  setText('about-runtime', [runtime, desktop ? 'Windows Desktop' : platform || 'Web'].filter(Boolean).join(' · '));
  updateAbout();
  native = Boolean(desktop);
  macos = platform === 'macos';
  if (macos) {
    $('mac-teams-hint').hidden = false;
    if (meetingObserver) {
      nativePopup = true;
      $('meeting-automation').hidden = false;
      void pollMacMeetings();
    }
    const unavailable = asrInstallation?.unavailable || [];
    for (const option of [...asrEngine.options]) {
      if (unavailable.includes(option.value)) option.remove();
    }
    if (unavailable.includes(activeAsrEngine)) {
      activeAsrEngine = 'paxa';
      localStorage.setItem('sinwa-asr-engine', activeAsrEngine);
    }
    if (!asrEngine.value) asrEngine.value = activeAsrEngine;
    if (!$('settings').hidden) void showAsrSettings();
    else showActiveAsr();
    setText('shortcut', 'Option + Shift + D');
    syncCaptureOptions(Boolean(capture?.meeting));
    if (speakerLabels === false) {
      $('include-live-speakers').checked = false;
      $('include-live-speakers').disabled = true;
      $('expected-speakers-setting').hidden = true;
      $('mac-speaker-note').hidden = false;
    }
  }
  if (native) {
    $('system-clips').hidden = false;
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
  const request = ++connectionRevision;
  button.disabled = true;
  setText('connection-status', tr("Checking the model connection…"));
  try {
    const {verified} = await api('/api/connection', JSON.stringify({
      provider: $('provider').value, model: $('model').value,
      apiKey: $('provider-key').value.trim(),
    }), {'Content-Type': 'application/json'});
    if (request === connectionRevision) setText('connection-status', {
      installed:tr("Model is installed. Use Test translation to check its output."),
      model:tr("Model is accessible"), key:tr("API key validated"), service:tr("Ollama is reachable"),
    }[verified] || '');
  } catch (error) {
    if (request === connectionRevision) setText('connection-status', error.message);
  } finally {
    if (request === connectionRevision) button.disabled = false;
  }
};

function clearModelTest() {
  connectionRevision++;
  $('test-provider').disabled = false;
  setText('connection-status', '');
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
  const current = textJob;
  if (!current || current.cancelled) return;
  current.cancelled = true;
  $('cancel-text').disabled = true;
  renderJobProgress();
  if (!current.sent) return;
  status(tr("Cancelling. A request already sent may finish first."));
  try {
    await api('/api/cancel/' + current.id, undefined, {}, AbortSignal.timeout(4000));
  } catch (error) {
    if (current === textJob && error.status !== 409) status(error.message, true);
  }
};

interfaceLanguage.addEventListener('change', () => {
  localStorage.setItem('sinwa-interface-language', applyLanguage(interfaceLanguage.value));
  setText('dictation-word-count', dictationWordCount.toLocaleString(interfaceLanguage.value));
  if (native) void desktopCommand('settings', {interface_language: interfaceLanguage.value});
  if (!$('clips').hidden) void renderClips();
  renderActivity();
  setText('status', localizeMessage($('status').textContent));
  setText('connection-status', localizeMessage($('connection-status').textContent));
  if (!$('settings').hidden) {
    void showAsrSettings();
    void updateCacheStats();
  }
  else showActiveAsr();
  renderCredential();
  renderAutomaticSummaryModel();
  renderMeetingImports();
  renderModels();
  if (!capture) renderMeetingSource();
  renderHistory();
  if (meetingCandidates.length) meetingSignal(meetingCandidates);
  for (const [index, row] of [...$('rows').children].entries()) {
    const speaker = row.querySelector('input');
    speaker.setAttribute('aria-label', tr('Speaker, row {n}', {n: index + 1}));
    speaker.value = speakerLabel(rows[index].speaker);
    row.querySelector('textarea')?.setAttribute('aria-label', tr('Transcript, row {n}', {n: index + 1}));
  }
  if (capture) setText('mic-state', tr('Recording audio'));
  else setText('mic-state', localizeMessage(lastNativeMessage) || tr('Ready to record'));
  const defaultDevice = [...$('device').options].find(option => option.value === (native ? 'System default' : ''));
  if (defaultDevice) defaultDevice.textContent = tr(native ? 'System default' : 'System default microphone');
});
