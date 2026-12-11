const $ = (id) => document.getElementById(id);
const session = fetch('/api/session').then(async response => {
  if (!response.ok) throw new Error('เปิดเซสชัน Sinwa ไม่สำเร็จ');
  return response.json();
});
let browserModel;
let browserASR = false;
let native = false;
let nativeActive = false;
let nativeFinishing = false;
let textJobs = 0;
let textJobId;
let completed = false;
let feedbackTimer;
let detectedMeeting = '';
let autoAttempted = false;
let nativeRevision = -1;
let recordingFile;
let recordingTracks = [];
let job = null;
let capture = null;
let requestingMic = false;
let rows = [];
let playerUrl;
let meetingId;
let meetingName = 'meeting';

function renderActivity() {
  const phase = capture?.stopping || nativeFinishing ? 'stopping' : capture || nativeActive ? 'recording' :
    requestingMic ? 'preparing' : job || textJobs ? 'processing' : completed ? 'complete' : 'idle';
  if (document.body.dataset.phase === phase) return;
  document.body.dataset.phase = phase;
  $('activity').hidden = phase === 'idle';
  $('activity-label').textContent = {
    idle: '', preparing: 'กำลังเตรียมไมโครโฟน', recording: 'กำลังบันทึกเสียง', stopping: 'กำลังปิดไฟล์เสียง',
    processing: 'กำลังประมวลผล', complete: 'เสร็จแล้ว',
  }[phase];
}

function finished() {
  completed = true;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { completed = false; renderActivity(); }, 1400);
  renderActivity();
}

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

function openPanel(id) {
  const changed = $(id).hidden;
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel.id !== id;
  if (changed) window.scrollTo(0, 0);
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
    throw new Error('เชื่อมต่อ Sinwa ไม่ได้ ตรวจว่าแอปยังเปิดอยู่แล้วลองใหม่');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `บริการตอบผิดพลาด (HTTP ${response.status})`);
  return data;
}

const stages = {
  receiving: 'กำลังรับไฟล์', decoding: 'กำลังแปลงเสียงด้วย FFmpeg',
  loading_asr: 'กำลังโหลดโมเดลถอดเสียง', transcribing: 'กำลังถอดเสียง',
  loading_speakers: 'กำลังโหลดโมเดลแยกผู้พูด', diarizing: 'กำลังแยกผู้พูด',
  formatting: 'กำลังจัดรูปแบบบทถอด', connecting: 'กำลังเชื่อมต่อโมเดลข้อความ',
  generating: 'โมเดลกำลังตอบกลับ', summarizing: 'โมเดลกำลังสรุปบทถอด',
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
        detail.textContent = `${stages[info.stage]}${batch} · ${info.seconds} วินาที`;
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
    if (detail.dataset.job === id) detail.textContent = '';
  };
}

async function transcribeInBrowser(file, boost, signal) {
  const { load, cues } = await import('/paxa/index.js');
  const {bundledPaxa} = await session;
  const url = bundledPaxa ? '/models/paxa/' : undefined;
  browserModel ??= load({device: 'cpu', url}).catch(error => {
    browserModel = undefined;
    throw error;
  });
  const model = await browserModel;
  if (signal.aborted) return null;
  const result = await model.transcribe(file, {boost, signal});
  return {text: result.text, rows: cues(result).map(cue => ({...cue, speaker: 'ไม่ระบุ'}))};
}

async function transcribe(file, separate, onResult) {
  if (job) return status('มีงานถอดเสียงกำลังทำงานอยู่', true);
  const id = crypto.randomUUID();
  const current = {id, cancelled: false, abort: new AbortController()};
  job = current;
  renderActivity();
  $('cancel-job').hidden = false;
  status('กำลังถอดเสียง… การใช้งานครั้งแรกอาจต้องดาวน์โหลดโมเดล');
  const stopProgress = browserASR ? () => {} : observeProgress(id);
  try {
    const boost = $('vocabulary').value.split('\n').map(value => value.trim()).filter(Boolean);
    const encoded = JSON.stringify(boost).replace(/[^\x20-\x7e]/g, char =>
      '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
    if (encoded.length > 6000) throw new Error('รายการคำศัพท์ยาวเกินไป');
    const data = browserASR ? await transcribeInBrowser(file, boost, current.abort.signal) : await api('/api/transcribe', file, {
      'X-Job': id, 'X-Boost': encoded, 'X-Separate': separate ? '1' : '0',
    });
    if (!current.cancelled) {
      onResult(data);
      finished();
      status(data.text ? 'ถอดเสียงเสร็จแล้ว' : 'ไม่พบคำพูดในไฟล์เสียง');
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

function showDictation(data) {
  $('dictated').value = data.text;
  $('translation').hidden = $('translation-label').hidden = true;
  $('translation').value = '';
  $('polished').hidden = $('polished-label').hidden = true;
  $('polished').value = '';
}

async function toggleMic(meeting = false, automatic = false) {
  if (capture) return finishMic(false);
  if (job || requestingMic || (nativeActive && meeting)) return;
  if (native && !meeting) return desktopCommand('record');
  requestingMic = true;
  renderActivity();
  let stream, shared, mixer;
  try {
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการอัดเสียง');
    }
    if (meeting && !automatic && $('include-system').checked) {
      if (!navigator.mediaDevices.getDisplayMedia) throw new Error('หน้าต่างนี้ไม่รองรับการแชร์เสียงระบบ');
      shared = await navigator.mediaDevices.getDisplayMedia({video: true, audio: true});
      if (!shared.getAudioTracks().length) throw new Error('กรุณาเลือกแชร์เสียงของแท็บหรือหน้าจอด้วย');
    }
    const deviceId = native ? '' : $('device').value;
    stream = await navigator.mediaDevices.getUserMedia({audio: deviceId ? {deviceId: {exact: deviceId}} : true});
    if (automatic && (!detectedMeeting || !$('auto-meeting').checked)) {
      throw new Error('ยกเลิกการเริ่มอัดอัตโนมัติ');
    }
    let input = stream;
    if (shared) {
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
    const tracks = shared ? [stream, shared].map(source => {
      const recorder = new MediaRecorder(new MediaStream(source.getAudioTracks()), recordingOptions);
      const chunks = [];
      const done = new Promise(resolve => {
        recorder.ondataavailable = ({data}) => { if (data.size) chunks.push(data); };
        recorder.onstop = () => resolve(new Blob(chunks, {type: recorder.mimeType}));
        recorder.onerror = () => resolve(null);
      });
      return {recorder, done};
    }) : [];
    const recorder = new MediaRecorder(input, recordingOptions);
    const entry = {recorder, stream, shared, mixer, input, chunks: [], tracks, automatic, started: Date.now(), discard: false};
    for (const track of [...stream.getTracks(), ...(shared?.getTracks() || [])]) {
      track.addEventListener('ended', () => { if (capture === entry) finishMic(false); });
    }
    recorder.ondataavailable = ({data}) => {
      if (data.size) entry.chunks.push(data);
    };
    recorder.onerror = () => {
      entry.discard = true;
      finishMic(true);
      status('ไมโครโฟนหยุดทำงาน', true);
    };
    recorder.onstop = async () => {
      for (const track of tracks) if (track.recorder.state !== 'inactive') track.recorder.stop();
      releaseMic(entry);
      if (!entry.discard && entry.chunks.length) {
        if (meeting) {
          const extension = recorder.mimeType.includes('mp4') ? 'm4a' : 'webm';
          recordingFile = new File(entry.chunks, `meeting-${new Date().toISOString().replaceAll(':', '-') }.${extension}`,
            {type: recorder.mimeType});
          const captured = recordingFile;
          recordingTracks = [];
          $('save-tracks').hidden = true;
          Promise.all(tracks.map(track => track.done)).then(blobs => {
            if (recordingFile !== captured) return;
            recordingTracks = blobs;
            $('save-tracks').hidden = !blobs.some(blob => blob?.size);
          });
          $('meeting-file').value = '';
          $('save-recording').hidden = false;
          finished();
          status('อัดเสียงเสร็จแล้ว กดถอดเสียงประชุมหรือบันทึกไฟล์เสียง');
        } else {
          transcribe(new Blob(entry.chunks, {type: recorder.mimeType}), false, showDictation);
        }
      }
    };
    for (const track of tracks) track.recorder.start(500);
    recorder.start(500);
    capture = entry;
    renderActivity();
    entry.timer = setInterval(() => {
      const seconds = (Date.now() - entry.started) / 1000;
      const clock = time(seconds);
      $('elapsed').textContent = seconds >= 3600 ? clock : clock.slice(3);
      if (seconds >= (meeting ? Number($('meeting-limit').value) || 60 : 30) * 60) finishMic(false);
    }, 250);
    $('elapsed').textContent = '00:00';
    $('recording-bar').hidden = false;
    $('mic-state').textContent = 'กำลังอัดเสียง';
    $('mic').setAttribute('aria-label', 'หยุดอัดเสียง');
    $('mic').querySelector('use').setAttribute('href', '#i-stop');
    if (meeting) $('record-meeting').textContent = 'หยุดอัดเสียงประชุม';
    status('');
  } catch (error) {
    for (const source of [stream, shared]) source?.getTracks().forEach(track => track.stop());
    if (mixer) void mixer.close();
    status(error.message, true);
  } finally {
    requestingMic = false;
    renderActivity();
  }
}

function releaseMic(entry) {
  clearInterval(entry.timer);
  if (capture !== entry) return;
  for (const source of new Set([entry.stream, entry.shared, entry.input])) {
    source?.getTracks().forEach(track => track.stop());
  }
  if (entry.mixer) void entry.mixer.close();
  $('record-meeting').textContent = 'อัดเสียงประชุม';
  capture = null;
  renderActivity();
  $('recording-bar').hidden = true;
  $('mic-state').textContent = 'พร้อมรับเสียง';
  $('mic').setAttribute('aria-label', 'เริ่มอัดเสียง');
  $('mic').querySelector('use').setAttribute('href', '#i-mic');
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
  if (discard) status('ยกเลิกการอัดเสียงแล้ว');
}

function time(seconds, srt = false) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const values = [Math.floor(milliseconds / 3600000), Math.floor(milliseconds / 60000) % 60,
    Math.floor(milliseconds / 1000) % 60];
  const stamp = values.map(value => String(value).padStart(2, '0')).join(':');
  return srt ? stamp + ',' + String(milliseconds % 1000).padStart(3, '0') : stamp;
}

function showMeeting(data, file, saved) {
  rows = data.rows;
  meetingId = saved?.id || crypto.randomUUID();
  meetingName = saved?.name || file.name.replace(/\.[^.]+$/, '') || 'meeting';
  if (playerUrl) URL.revokeObjectURL(playerUrl);
  playerUrl = file ? URL.createObjectURL(file) : null;
  $('player').hidden = !playerUrl;
  if (playerUrl) $('player').src = playerUrl;
  else {
    $('player').removeAttribute('src');
    $('player').load();
  }
  $('summary').value = '';
  $('summary-sources').replaceChildren();
  $('summary-sources').hidden = true;
  $('summary').hidden = $('summary-label').hidden = true;
  const container = $('rows');
  container.replaceChildren();
  for (const [index, row] of rows.entries()) {
    const item = document.createElement('div');
    item.className = 'row';
    const seek = document.createElement('button');
    seek.disabled = !file;
    seek.type = 'button';
    seek.textContent = time(row.start);
    seek.addEventListener('click', () => {
      $('player').currentTime = row.start;
      $('player').play().catch(() => status('เบราว์เซอร์เล่นไฟล์ต้นฉบับนี้ไม่ได้', true));
    });
    const speaker = document.createElement('input');
    speaker.value = row.speaker;
    speaker.setAttribute('aria-label', 'ผู้พูดแถว ' + (index + 1));
    speaker.addEventListener('input', () => {
      for (const other of rows) {
        if (other.speakerId === row.speakerId) other.speaker = speaker.value;
      }
      for (const [position, field] of container.querySelectorAll('input').entries()) {
        if (field !== speaker) field.value = rows[position].speaker;
      }
    });
    row.speakerId ??= row.speaker;
    const text = document.createElement('textarea');
    text.rows = 2;
    text.value = row.text;
    text.setAttribute('aria-label', 'ข้อความแถว ' + (index + 1));
    text.addEventListener('input', () => {
      row.text = text.value;
      if (!$('summary').hidden && !$('summary-sources').hidden) {
        $('summary-sources').hidden = true;
        status('บทถอดถูกแก้ไข กรุณาสรุปอีกครั้งเพื่อตรวจแหล่งอ้างอิง');
      }
    });
    item.append(seek, speaker, text);
    container.append(item);
  }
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
  if (provider === 'local') return config;
  const apiKey = $('provider-key').value.trim();
  if (!apiKey) throw new Error('กรุณาใส่ API key ในหน้าตั้งค่า');
  const name = $('provider').selectedOptions[0].textContent;
  if (!window.confirm(`ส่งข้อความหรือบทถอดไปยัง ${name} เพื่อประมวลผลหรือไม่?`)) return null;
  return {...config, apiKey, allowRemote: true};
}

let modelCatalog = [];
let modelRequest = 0;
let modelListLoaded = false;
let providerReady = false;

function savedModel() {
  const provider = $('provider').value;
  return localStorage.getItem('sinwa-model-' + provider) ??
    (provider === 'local' ? localStorage.getItem('sinwa-model') || '' : '');
}

function renderModels() {
  const select = $('model-choices');
  const query = $('model-filter').value.trim().toLowerCase();
  const current = savedModel();
  const visible = modelCatalog.filter(model => (model.name + ' ' + model.id).toLowerCase().includes(query));
  select.replaceChildren(new Option('เลือกจากรายการ', ''), ...visible.map(model =>
    new Option(model.name === model.id ? model.id : model.name + ' · ' + model.id, model.id)));
  select.value = current;
  if (!select.value) select.selectedIndex = 0;
  select.disabled = !visible.length;
  $('model-filter-group').hidden = modelCatalog.length < 2;
  if (modelListLoaded) {
    $('model-status').textContent = !modelCatalog.length ?
      ($('provider').value === 'local' ? 'ยังไม่มีโมเดลใน Ollama ดาวน์โหลดโมเดลแล้วกดโหลดรายการ' : 'ผู้ให้บริการไม่ส่งรายการโมเดล') :
      query && !visible.length ? 'ไม่พบโมเดลตรงกับคำค้น' : `พบ ${visible.length} โมเดล`;
    if (current && !modelCatalog.some(model => model.id === current)) {
      $('model-status').textContent += ' · รหัสที่เคยเลือก ' + current;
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
    'โหลดรายการโมเดลที่ติดตั้งใน Ollama' : 'กรอก API key แล้วกดโหลดรายการ';
}

function showProvider() {
  const local = $('provider').value === 'local';
  $('remote-settings').hidden = local;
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
    $('model-status').textContent = 'กรอก API key แล้วกดโหลดรายการ';
    $('provider-key').focus();
    return;
  }
  const request = ++modelRequest;
  const button = $('refresh-models');
  button.disabled = true;
  $('model-status').textContent = 'กำลังโหลดรายการโมเดล…';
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

$('provider').value = localStorage.getItem('sinwa-provider') || 'local';
if (!$('provider').value) $('provider').value = 'local';
$('provider').onchange = () => {
  localStorage.setItem('sinwa-provider', $('provider').value);
  showProvider();
  if ($('provider').value === 'local') void refreshModels();
};
$('provider-key').oninput = resetModelList;
$('refresh-models').onclick = refreshModels;
$('model-filter').oninput = renderModels;
$('model-choices').onchange = () => {
  $('model').value = $('model-choices').value;
  localStorage.setItem('sinwa-model-' + $('provider').value, $('model').value);
};
$('model').oninput = () => {
  localStorage.setItem('sinwa-model-' + $('provider').value, $('model').value.trim());
  renderModels();
};
showProvider();

for (const id of ['detect-meetings', 'auto-meeting']) {
  $(id).checked = localStorage.getItem('sinwa-' + id) === '1';
  $(id).onchange = () => {
    localStorage.setItem('sinwa-' + id, $(id).checked ? '1' : '0');
    if (id === 'auto-meeting' && $(id).checked) {
      $('detect-meetings').checked = true;
      localStorage.setItem('sinwa-detect-meetings', '1');
    }
    if (!$(id).checked && capture?.automatic) finishMic(false);
  };
}
$('meeting-limit').value = localStorage.getItem('sinwa-meeting-limit') || '60';
$('meeting-limit').onchange = () => localStorage.setItem('sinwa-meeting-limit', $('meeting-limit').value);
$('open-detected').onclick = () => openPanel('meetings');

function meetingSignal(name) {
  if (!$('detect-meetings').checked) name = '';
  if (name !== detectedMeeting) {
    if (!name && capture?.automatic) finishMic(false);
    detectedMeeting = name;
    autoAttempted = false;
  }
  $('meeting-detected').hidden = !name;
  $('meeting-detected-label').textContent = name ? `พบหน้าต่าง ${name}` : '';
  if (name && $('auto-meeting').checked && !autoAttempted && !capture && !nativeActive && !job && !requestingMic) {
    autoAttempted = true;
    openPanel('meetings');
    void toggleMic(true, true);
  }
}

async function textTask(button, task, text, output) {
  if (!text.trim()) return status('ยังไม่มีข้อความ', true);
  if (textJobs) return status('มีงานข้อความกำลังทำงานอยู่', true);
  button.disabled = true;
  textJobs++;
  const id = crypto.randomUUID();
  textJobId = id;
  $('cancel-text').hidden = false;
  $('cancel-text').disabled = false;
  const stopProgress = observeProgress(id);
  renderActivity();
  status('กำลังประมวลผลข้อความ…');
  try {
    const config = textProvider();
    if (!config) return status('ยกเลิกการส่งข้อความ');
    const data = await api('/api/text', JSON.stringify({task, text, ...config}), {
      'Content-Type': 'application/json', 'X-Job': id,
    });
    $(output).value = data.text;
    $(output).hidden = $(output + '-label').hidden = false;
    finished();
    status('ประมวลผลข้อความเสร็จแล้ว');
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

for (const button of document.querySelectorAll('[data-panel]')) {
  button.onclick = () => openPanel(button.dataset.panel);
}
for (const field of ['vocabulary']) {
  $(field).value = localStorage.getItem('sinwa-' + field) || '';
  $(field).oninput = () => localStorage.setItem('sinwa-' + field, $(field).value);
}

$('mic').onclick = () => toggleMic();
$('record-meeting').onclick = () => toggleMic(true);
function downloadFile(file, name) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('save-recording').onclick = () => {
  if (recordingFile) downloadFile(recordingFile, recordingFile.name);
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
  if ($('mic-file').files[0]) transcribe($('mic-file').files[0], false, showDictation);
  $('mic-file').value = '';
};
$('process-meeting').onclick = () => {
  const file = $('meeting-file').files[0] || recordingFile;
  if (!file) return status('กรุณาเลือกไฟล์ประชุม', true);
  transcribe(file, $('separate').checked, data => showMeeting(data, file));
};
$('cancel-job').onclick = async () => {
  const current = job;
  if (!current) return;
  current.cancelled = true;
  if (browserASR) {
    current.abort.abort();
    status('ยกเลิกการถอดเสียงแล้ว');
    return;
  }
  status('กำลังยกเลิก…');
  try {
    await api('/api/cancel/' + current.id);
    status('ยกเลิกการถอดเสียงแล้ว');
  } catch (error) {
    current.cancelled = false;
    status(error.message, true);
  }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('dictated').value);
    status('คัดลอกข้อความแล้ว');
  } catch {
    $('dictated').select();
    status('เลือกข้อความแล้ว กด Ctrl+C เพื่อคัดลอก', true);
  }
};
$('polish').onclick = () => textTask($('polish'), 'polish', $('dictated').value, 'polished');
$('translate').onclick = () => textTask($('translate'), $('language').value, $('dictated').value, 'translation');
$('summarize').onclick = async () => {
  if (textJobs) return status('มีงานข้อความกำลังทำงานอยู่', true);
  const snapshot = rows;
  const transcript = rows.map(({start, text}) => ({start, text}));
  if (!transcript.some(row => row.text.trim())) return status('ยังไม่มีข้อความ', true);
  const button = $('summarize');
  button.disabled = true;
  textJobs++;
  const id = crypto.randomUUID();
  textJobId = id;
  $('cancel-text').hidden = false;
  $('cancel-text').disabled = false;
  const stopProgress = observeProgress(id);
  renderActivity();
  status('กำลังสรุปและตรวจแหล่งอ้างอิง…');
  try {
    const config = textProvider();
    if (!config) return status('ยกเลิกการส่งบทถอด');
    const data = await api('/api/text', JSON.stringify({
      task: 'summary', rows: transcript, ...config,
    }), {'Content-Type': 'application/json', 'X-Job': id});
    if (rows !== snapshot || rows.some((row, i) => row.text !== transcript[i].text)) {
      return status('บทถอดเปลี่ยนระหว่างสรุป กรุณากดสรุปอีกครั้ง');
    }
    const sourceList = $('summary-sources');
    sourceList.replaceChildren();
    const lines = [];
    for (const item of data.items) {
      const label = item.kind === 'decision' ? 'มติ' : 'งานที่ต้องทำ';
      lines.push(`${label} [${time(item.start)}] ${item.text}`);
      const block = document.createElement('div');
      block.className = 'summary-source';
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = time(item.start);
      jump.onclick = () => {
        const row = $('rows').children[item.row - 1];
        row.scrollIntoView({block: 'center'});
        row.querySelector('textarea').focus({preventScroll: true});
        if (!$('player').hidden) $('player').currentTime = item.start;
      };
      const quote = document.createElement('span');
      quote.textContent = item.quote;
      block.append(jump, quote);
      sourceList.append(block);
    }
    sourceList.hidden = !data.items.length;
    $('summary').value = lines.join('\n') || 'ไม่พบมติหรืองานที่มีหลักฐานในบทถอด';
    $('summary').hidden = $('summary-label').hidden = false;
    finished();
    status(data.rejected ? `ตัดรายการที่ตรวจหลักฐานไม่ได้ ${data.rejected} รายการ` :
      'สรุปพร้อมแหล่งอ้างอิงแล้ว กรุณาตรวจความหมายก่อนใช้');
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
$('devices').onclick = async () => {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio: true});
    const devices = await navigator.mediaDevices.enumerateDevices();
    $('device').replaceChildren(new Option('ไมโครโฟนเริ่มต้น', ''));
    for (const device of devices.filter(item => item.kind === 'audioinput' && item.deviceId !== 'default')) {
      $('device').add(new Option(device.label || 'ไมโครโฟน', device.deviceId));
    }
  } catch (error) {
    status(error.message, true);
  } finally {
    stream?.getTracks().forEach(track => track.stop());
  }
};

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

function readHistoryArchive(value) {
  const invalid = () => new Error('ไฟล์ประวัติ Sinwa มีรูปแบบไม่ถูกต้องหรือเป็นเวอร์ชันที่ไม่รองรับ');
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
    return {id: meeting.id, name: meeting.name, rows};
  });
}

$('export-history').onclick = () => {
  const archive = {format: historyKey, version: 1, meetings: savedMeetings()};
  downloadFile(new Blob([JSON.stringify(archive)], {type: 'application/json'}), 'sinwa-meetings.json');
};
$('import-history').onclick = () => $('history-file').click();
$('history-file').onchange = async () => {
  const input = $('history-file');
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('ไฟล์ประวัติต้องมีขนาดไม่เกิน 5 MB');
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
    status(`นำเข้า ${added} รายการ ข้ามรายการเดิม ${imported.length - added} รายการ`);
  } catch (error) {
    status(error.name === 'SyntaxError' ? 'ไฟล์ประวัติ Sinwa มี JSON ไม่ถูกต้อง' : error.message, true);
  }
};

$('save').onclick = () => {
  try {
    const saved = savedMeetings().filter(item => item.id !== meetingId);
    saved.unshift({id: meetingId, name: meetingName, rows});
    localStorage.setItem(historyKey, JSON.stringify(saved));
    renderHistory();
    status('บันทึกบทถอดเสียงแล้ว (ไม่รวมไฟล์เสียง)');
  } catch (error) {
    status(error.message, true);
  }
};

$('open-saved').onclick = () => {
  const saved = savedMeetings().find(item => item.id === $('saved-meetings').value);
  if (saved) showMeeting(saved, null, saved);
};

$('delete-saved').onclick = () => {
  const id = $('saved-meetings').value;
  localStorage.setItem(historyKey, JSON.stringify(savedMeetings().filter(item => item.id !== id)));
  if (meetingId === id) $('review').hidden = true;
  renderHistory();
  status('ลบรายการที่บันทึกแล้ว');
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

async function pollDesktop(initial = false) {
  const state = await desktopCommand('state');
  if (state) {
    const wasActive = nativeActive;
    nativeActive = state.active;
    nativeFinishing = state.active && /^(Finishing|Cancelling)/.test(state.message);
    if (wasActive && !nativeActive && state.text) finished();
    renderActivity();
    meetingSignal(state.meetingApp || '');
    $('shortcut').textContent = 'Ctrl + Alt + ' + state.hotkey;
    if (initial) {
      $('desktop-hotkey').hidden = false;
      $('meeting-automation').hidden = false;
      $('hotkey').value = state.hotkey;
      $('vocabulary').value = state.vocabulary;
      $('devices').hidden = true;
      $('device').replaceChildren(...state.devices.map(([name]) => new Option(name, name)));
      $('device').value = state.device;
      for (const field of ['hotkey', 'vocabulary', 'device']) {
        $(field).addEventListener('change', () => desktopCommand('settings', {[field]: $(field).value}));
      }
    }
    $('fallback-card').hidden = !state.fallback;
    $('fallback-text').value = state.fallback || '';
    if (state.revision !== nativeRevision) {
      nativeRevision = state.revision;
      if (state.text || (state.active && state.mode !== 'shortcut')) showDictation(state);
    }
    if (!capture) {
      $('mic-state').textContent = state.message;
      $('mic').setAttribute('aria-label', state.active ? 'หยุดอัดเสียง' : 'เริ่มอัดเสียง');
      $('mic').querySelector('use').setAttribute('href', state.active ? '#i-stop' : '#i-mic');
      $('recording-bar').hidden = !state.active;
      $('elapsed').textContent = state.active ? 'กำลังถอดสด' : '';
    }
  }
  setTimeout(pollDesktop, nativeActive ? 220 : 800);
}

session.then(({browserASR: enabled, desktop}) => {
  native = Boolean(desktop) && new URLSearchParams(location.search).get('view') !== 'browser';
  $('native-browser').hidden = !native;
  if (native) void pollDesktop(true);
  browserASR = enabled;
  providerReady = !enabled;
  $('close-browser').hidden = !enabled;
  if (!enabled && !$('settings').hidden && $('provider').value === 'local') void refreshModels();
  if (!enabled) return;
  for (const control of document.querySelectorAll('[data-desktop-only]')) control.hidden = true;
  $('browser-notice').hidden = false;
}).catch(error => status(error.message, true));

$('copy-fallback').onclick = async () => {
  const field = $('fallback-text');
  try {
    await navigator.clipboard.writeText(field.value);
    status('คัดลอกข้อความสำรองแล้ว');
  } catch {
    field.focus();
    field.select();
    status('เลือกข้อความแล้ว กด Ctrl+C เพื่อคัดลอก');
  }
};

$('close-browser').onclick = async () => {
  if (job || capture || requestingMic) return status('หยุดงานที่ทำอยู่ก่อนปิด Sinwa', true);
  try {
    await api('/api/browser/close');
    status('ปิดบริการ Sinwa แล้ว ปิดแท็บนี้ได้');
    $('close-browser').disabled = true;
  } catch (error) {
    status(error.message, true);
  }
};

$('native-browser').onclick = () => desktopCommand('open-browser');
$('health-check').onclick = async () => {
  const button = $('health-check');
  button.disabled = true;
  try {
    const {checks} = await api('/api/health');
    const list = $('health-result');
    list.replaceChildren(...checks.map(({name, ready, detail}) => {
      const item = document.createElement('li');
      item.textContent = ready ? `${name} · ตรวจเบื้องต้นผ่าน` : `${name} · ${detail}`;
      return item;
    }));
    list.hidden = false;
    status('ตรวจความพร้อมเบื้องต้นแล้ว');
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
  $('model-status').textContent = 'กำลังตรวจการเชื่อมต่อโมเดล…';
  try {
    const {verified} = await api('/api/connection', JSON.stringify({
      provider: $('provider').value, model: $('model').value,
      apiKey: $('provider-key').value.trim(),
    }), {'Content-Type': 'application/json'});
    if (request === modelRequest) $('model-status').textContent = {
      model:'เข้าถึงโมเดลได้', key:'ตรวจ API key ผ่าน', service:'ติดต่อ Ollama ได้',
    }[verified];
  } catch (error) {
    if (request === modelRequest) $('model-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

$('cancel-text').onclick = async () => {
  const id = textJobId;
  if (!id) return;
  $('cancel-text').disabled = true;
  try {
    await api('/api/cancel/' + id);
    if (id === textJobId) status('กำลังยกเลิก งานที่ส่งไปแล้วจะรอให้โมเดลตอบกลับ');
  } catch (error) {
    if (id === textJobId) {
      $('cancel-text').disabled = false;
      status(error.message, true);
    }
  }
};
