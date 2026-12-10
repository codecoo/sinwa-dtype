const $ = (id) => document.getElementById(id);
const session = fetch('/api/session').then(async response => {
  if (!response.ok) throw new Error('เปิดเซสชัน Sinwa ไม่สำเร็จ');
  return response.json();
});
let browserModel;
let browserASR = false;
let job = null;
let capture = null;
let requestingMic = false;
let rows = [];
let playerUrl;
let meetingId;
let meetingName = 'meeting';

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

function openPanel(id) {
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel.id !== id;
  for (const item of document.querySelectorAll('[data-panel]')) {
    if (item.dataset.panel === id) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
}

async function api(path, body, headers = {}) {
  const response = await fetch(path, {
    method: 'POST', body,
    headers: {'X-Sinwa-Token': (await session).token, ...headers},
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'ทำรายการไม่สำเร็จ');
  return data;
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
  $('cancel-job').hidden = false;
  status('กำลังถอดเสียง… การใช้งานครั้งแรกอาจต้องดาวน์โหลดโมเดล');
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
      status(data.text ? 'ถอดเสียงเสร็จแล้ว' : 'ไม่พบคำพูดในไฟล์เสียง');
    }
  } catch (error) {
    if (!current.cancelled) status(error.message, true);
  } finally {
    job = null;
    $('cancel-job').hidden = true;
  }
}

function showDictation(data) {
  $('dictated').value = data.text;
  $('translation').hidden = $('translation-label').hidden = true;
  $('translation').value = '';
}

async function toggleMic() {
  if (capture) return finishMic(false);
  if (job || requestingMic) return;
  requestingMic = true;
  let stream;
  try {
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการอัดเสียง');
    }
    const deviceId = $('device').value;
    stream = await navigator.mediaDevices.getUserMedia({audio: deviceId ? {deviceId: {exact: deviceId}} : true});
    const recorder = new MediaRecorder(stream);
    const entry = {recorder, stream, chunks: [], started: Date.now(), discard: false};
    recorder.ondataavailable = ({data}) => {
      if (data.size) entry.chunks.push(data);
    };
    recorder.onerror = () => {
      entry.discard = true;
      finishMic(true);
      status('ไมโครโฟนหยุดทำงาน', true);
    };
    recorder.onstop = () => {
      releaseMic(entry);
      if (!entry.discard && entry.chunks.length) {
        transcribe(new Blob(entry.chunks, {type: recorder.mimeType}), false, showDictation);
      }
    };
    recorder.start(500);
    capture = entry;
    entry.timer = setInterval(() => {
      $('elapsed').textContent = time((Date.now() - entry.started) / 1000).slice(3);
      if (Date.now() - entry.started >= 30 * 60 * 1000) finishMic(false);
    }, 250);
    $('elapsed').textContent = '00:00';
    $('recording-bar').hidden = false;
    $('mic-state').textContent = 'กำลังอัดเสียง';
    $('mic').setAttribute('aria-label', 'หยุดอัดเสียง');
    $('mic').querySelector('use').setAttribute('href', '#i-stop');
    status('');
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    status(error.message, true);
  } finally {
    requestingMic = false;
  }
}

function releaseMic(entry) {
  clearInterval(entry.timer);
  entry.stream.getTracks().forEach(track => track.stop());
  if (capture !== entry) return;
  capture = null;
  $('recording-bar').hidden = true;
  $('mic-state').textContent = 'พร้อมรับเสียง';
  $('mic').setAttribute('aria-label', 'เริ่มอัดเสียง');
  $('mic').querySelector('use').setAttribute('href', '#i-mic');
}

function finishMic(discard) {
  if (!capture) return;
  const entry = capture;
  entry.discard ||= discard;
  if (entry.recorder.state !== 'inactive') entry.recorder.stop();
  releaseMic(entry);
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

async function textTask(button, task, text, output) {
  if (!text.trim()) return status('ยังไม่มีข้อความ', true);
  button.disabled = true;
  status('กำลังประมวลผลข้อความ…');
  try {
    const data = await api('/api/text', JSON.stringify({task, text, model: $('model').value}), {
      'Content-Type': 'application/json',
    });
    $(output).value = data.text;
    $(output).hidden = $(output + '-label').hidden = false;
    status('ประมวลผลข้อความเสร็จแล้ว');
  } catch (error) {
    status(error.message, true);
  } finally {
    button.disabled = false;
  }
}

for (const button of document.querySelectorAll('[data-panel]')) {
  button.onclick = () => openPanel(button.dataset.panel);
}
for (const field of ['vocabulary', 'model']) {
  $(field).value = localStorage.getItem('sinwa-' + field) || '';
  $(field).oninput = () => localStorage.setItem('sinwa-' + field, $(field).value);
}

$('mic').onclick = toggleMic;
$('stop').onclick = () => finishMic(false);
$('discard').onclick = () => finishMic(true);
$('mic-import').onclick = () => $('mic-file').click();
$('mic-file').onchange = () => {
  if ($('mic-file').files[0]) transcribe($('mic-file').files[0], false, showDictation);
  $('mic-file').value = '';
};
$('process-meeting').onclick = () => {
  const file = $('meeting-file').files[0];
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
$('translate').onclick = () => textTask($('translate'), $('language').value, $('dictated').value, 'translation');
$('summarize').onclick = async () => {
  const snapshot = rows;
  const transcript = rows.map(({start, text}) => ({start, text}));
  if (!transcript.some(row => row.text.trim())) return status('ยังไม่มีข้อความ', true);
  const button = $('summarize');
  button.disabled = true;
  status('กำลังสรุปและตรวจแหล่งอ้างอิง…');
  try {
    const data = await api('/api/text', JSON.stringify({
      task: 'summary', rows: transcript, model: $('model').value,
    }), {'Content-Type': 'application/json'});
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
    status(data.rejected ? `ตัดรายการที่ตรวจหลักฐานไม่ได้ ${data.rejected} รายการ` :
      'สรุปพร้อมแหล่งอ้างอิงแล้ว กรุณาตรวจความหมายก่อนใช้');
  } catch (error) {
    status(error.message, true);
  } finally {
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
  if (!event.repeat && event.altKey && event.shiftKey && event.code === 'KeyD') {
    event.preventDefault();
    openPanel('dictation');
    toggleMic();
  }
});

const historyKey = 'sinwa-meetings';

function savedMeetings() {
  try {
    return JSON.parse(localStorage.getItem(historyKey) || '[]');
  } catch {
    return [];
  }
}

function renderHistory() {
  const saved = savedMeetings();
  $('saved-card').hidden = !saved.length;
  $('saved-meetings').replaceChildren(...saved.map(item => new Option(item.name, item.id)));
}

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

session.then(({browserASR: enabled}) => {
  browserASR = enabled;
  if (!enabled) return;
  for (const control of document.querySelectorAll('[data-desktop-only]')) control.hidden = true;
  $('browser-notice').hidden = false;
}).catch(error => status(error.message, true));
