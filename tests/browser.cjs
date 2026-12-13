const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const fixtures = process.env.SINWA_FIXTURES;
const baseUrl = process.env.SINWA_URL || 'http://127.0.0.1:8766';

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH, args:[
    '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  ]});
  try {
    const context = await browser.newContext({permissions:['microphone', 'clipboard-read', 'clipboard-write']});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const waitStatus = (value) => page.waitForFunction(text => document.querySelector('#status').textContent.includes(text), value);
    await page.goto(baseUrl);
    assert.equal(await page.locator('#provider').inputValue(), 'openrouter');
    assert.equal(await page.locator('#model').inputValue(), 'openrouter/free');
    assert.equal(await page.locator('#auto-transcribe').isChecked(), true);
    await page.locator('[data-panel=settings]').click();
    await page.locator('#provider').selectOption('local');
    assert.equal(await page.locator('#asr-engine').inputValue(), 'paxa');
    await page.locator('#asr-test-file').setInputFiles(path.join(fixtures, 'test.wav'));
    await page.locator('#test-asr').click();
    await page.locator('#asr-test-result').waitFor();
    assert.match(await page.locator('#asr-test-result').inputValue(), /Hello/);
    await page.locator('#asr-engine').selectOption('openthai');
    await page.waitForFunction(() => document.querySelector('#asr-readiness').textContent.includes('encoder.int8.onnx'));
    assert.equal(await page.locator('#test-asr').isDisabled(), true);
    assert.equal(await page.locator('#apply-asr').isDisabled(), true);
    assert.match(await page.locator('#active-asr-engine').textContent(), /Paxa/);
    await page.route('**/api/asr/addons', route => route.fulfill({json:{
      whisper: {folder:'C:/Sinwa/asr/whisper', ready:true, missing:[]},
    }}));
    await page.route('**/api/transcribe', route => {
      assert.equal(route.request().headers()['x-asr-engine'], 'whisper');
      assert.equal(route.request().headers()['x-asr-cache'], '0');
      assert.equal(route.request().headers()['x-asr-language'], 'vi');
      return route.fulfill({json:{text:'Optional engine fixture', rows:[], language:'vi'}});
    });
    await page.locator('#asr-engine').selectOption('whisper');
    await page.locator('#asr-language').selectOption('vi');
    await page.locator('#test-asr').click();
    await page.locator('#asr-test-result').waitFor();
    assert.equal(await page.locator('#asr-test-result').inputValue(), 'Optional engine fixture');
    await waitStatus('Recognition language: Vietnamese');
    await page.locator('#apply-asr').click();
    assert.match(await page.locator('#active-asr-engine').textContent(), /Whisper Small/);
    await page.unroute('**/api/transcribe');
    await page.unroute('**/api/asr/addons');
    await page.locator('#asr-engine').selectOption('paxa');
    await page.locator('#apply-asr').click();
    await page.locator('#auto-transcribe').uncheck();
    await page.locator('#use-asr-cache').uncheck();
    await page.locator('[data-panel=dictation]').click();
    assert.equal(await page.title(), 'Sinwa Dtype');
    const stylesheet = await page.request.get(baseUrl + '/style.css');
    const cachedStylesheet = await page.request.get(baseUrl + '/style.css', {
      headers:{'If-None-Match':stylesheet.headers()['etag']},
    });
    assert.equal(cachedStylesheet.status(), 304);

    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.equal(await page.locator('#dictation h1').textContent(), 'Dictation');
    assert.ok(await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some(font => font.family === 'Sinwa Sans' && font.status === 'loaded');
    }));
    await page.keyboard.press('Alt+Shift+D');
    await page.locator('#recording-bar').waitFor();
    assert.equal(await page.locator('#activity-label').textContent(), 'Recording');
    await page.waitForTimeout(450);
    await page.locator('#stop').click();
    await waitStatus('Transcription complete');
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดีครับ Hello');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#name-dictionary').fill('สวัสดี => สวัสดีค่ะ\nC++ => C-plus-plus\nHello => Sinwa');
    await page.locator('[data-panel=dictation]').click();
    await page.locator('#dictated').fill('สวัสดี Hello HelloAgain C++');
    page.once('dialog', dialog => {
      assert.match(dialog.message(), /สวัสดี → สวัสดีค่ะ/);
      void dialog.dismiss();
    });
    await page.locator('#review-dictation-words').click();
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดี Hello HelloAgain C++');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#review-dictation-words').click();
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดีค่ะ Sinwa HelloAgain C-plus-plus');
    await page.locator('#undo-dictation-words').click();
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดี Hello HelloAgain C++');
    await page.locator('#dictated').fill('สวัสดีครับ Hello');
    console.log('PASS Thai and English name corrections require review and can be undone');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#provider').selectOption('openrouter');
    await page.locator('#provider-key').fill('fixture-key');
    await page.locator('[data-panel=dictation]').click();
    let freeRequests = 0;
    let releaseText;
    const delayedText = new Promise(resolve => { releaseText = resolve; });
    await page.route('**/api/text', async route => {
      const body = route.request().postDataJSON();
      assert.equal(body.provider, 'openrouter');
      assert.equal(body.model, 'openrouter/free');
      assert.equal(body.allowRemote, true);
      freeRequests++;
      if (freeRequests === 4) await delayedText;
      const text = body.task === 'en' ? 'Hello' : freeRequests === 1 ? '  ' : 'Free router response';
      return route.fulfill({json:{text}});
    });
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('#polish').click();
    await page.waitForFunction(() => document.querySelector('#dictation-text-status').textContent === 'Text submission cancelled');
    assert.equal(freeRequests, 0);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#polish').click();
    await page.waitForFunction(() => document.querySelector('#dictation-text-status').textContent === 'The text model returned no text. Try another model.');
    assert.equal(await page.locator('#polished').isVisible(), false);
    assert.match(await page.locator('#dictation-text-status').textContent(), /returned no text/);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#polish').click();
    await page.locator('#polished').waitFor();
    assert.equal(freeRequests, 2);
    assert.equal(await page.locator('#polished').inputValue(), 'Free router response');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#translate').click();
    await page.locator('#translation').waitFor();
    assert.equal(await page.locator('#translation').inputValue(), 'Hello');
    await page.getByRole('button', {name:'Copy translation'}).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Hello');
    await page.locator('#language').selectOption('th');
    assert.equal(await page.locator('#translation').isVisible(), false);
    assert.equal(await page.locator('#polished').isVisible(), true);
    await page.locator('#language').selectOption('en');
    page.once('dialog', dialog => dialog.accept());
    await Promise.all([page.waitForRequest('**/api/text'), page.locator('#translate').click()]);
    await page.locator('#dictated').fill('บทถอดใหม่');
    releaseText();
    await page.waitForFunction(() => document.querySelector('#dictation-text-status').textContent === 'The source text changed. Run the text action again.');
    assert.equal(await page.locator('#translation').isVisible(), false);
    await page.locator('#dictated').fill('สวัสดีครับ Hello');
    await page.unroute('**/api/text');
    await page.locator('[data-panel=settings]').click();
    await page.route('**/api/models', route => route.fulfill({json:{models:[
      {id:'fixture:latest', name:'Fixture'},
    ]}}));
    await page.locator('#provider').selectOption('local');
    await page.locator('#model-choices').selectOption('fixture:latest');
    await page.unroute('**/api/models');
    await page.locator('[data-panel=dictation]').click();
    console.log('PASS text consent, empty response feedback, polish and translation results');
    await page.locator('#interface-language').selectOption('th');
    assert.equal(await page.locator('html').getAttribute('lang'), 'th');
    assert.equal(await page.locator('#dictation h1').textContent(), 'พิมพ์ด้วยเสียง');
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดีครับ Hello');
    assert.equal(await page.evaluate(() => localStorage.getItem('sinwa-interface-language')), 'th');
    await page.locator('#copy').click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'สวัสดีครับ Hello');
    await page.locator('#mic').click();
    await page.locator('#discard').click();
    await waitStatus('ยกเลิกการอัดเสียงแล้ว');
    console.log('PASS fake microphone, shortcut, stop, copy, discard');
    await page.locator('[data-panel=meetings]').click();
    assert.equal(await page.locator('#status').textContent(), '');
    await page.locator('#include-live-caption').check();
    await page.locator('#record-meeting').click();
    await page.locator('#recording-bar').waitFor();
    await page.waitForFunction(() => document.querySelector('#live-caption-draft').textContent === '[00:00:00] คำบรรยายสด Live captions');
    await page.locator('#stop').click();
    await page.locator('#save-recording').waitFor();
    assert.equal(await page.locator('#live-caption').isVisible(), true);
    await page.locator('#transcribe-recording').click();
    await page.locator('#include-live-caption').uncheck();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    console.log('PASS live captions during recording and full transcript after stopping');
    await page.locator('#record-meeting').click();
    await page.locator('#recording-protection').waitFor();
    assert.equal(await page.locator('#recording-bar').isVisible(), false);
    assert.equal(await page.locator(':focus').getAttribute('id'), 'save-recording');
    await page.locator('#replace-recording').click();
    await page.locator('#recording-bar').waitFor();
    await page.locator('#discard').click();
    await page.locator('#recording-bar').waitFor({state:'hidden'});
    const [previousAudio] = await Promise.all([page.waitForEvent('download'), page.locator('#save-recording').click()]);
    assert.match(previousAudio.suggestedFilename(), /^meeting-/);
    assert.ok((await fs.stat(await previousAudio.path())).size > 0);
    console.log('PASS protects unsaved audio and still exports it after cancelling the replacement');
    await page.evaluate(() => {
      navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({audio: true});
    });
    await page.locator('#include-system').check();
    await page.locator('#include-live-caption').check();
    await page.route('**/api/live-caption/feed/**', route => route.abort());
    await page.locator('#record-meeting').click();
    await page.locator('#recording-bar').waitFor();
    await page.waitForFunction(() => document.querySelector('#live-caption-status').textContent.includes('ระบบยังอัดเสียงอยู่'));
    assert.equal(await page.locator('#recording-bar').isVisible(), true);
    await page.locator('#stop').click();
    await page.unroute('**/api/live-caption/feed/**');
    await page.locator('#include-live-caption').uncheck();
    await page.locator('#save-tracks').waitFor();
    for (const [value, name] of [['1', 'microphone'], ['2', 'shared-audio']]) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-tracks').selectOption(value)]);
      assert.match(download.suggestedFilename(), new RegExp('^' + name + '\\.'));
      assert.ok((await fs.stat(await download.path())).size > 0);
    }
    console.log('PASS audio and both original tracks survive live caption failure');
    await page.locator('#include-system').uncheck();
    await page.locator('#record-meeting').click();
    await page.locator('#replace-recording').click();
    await page.locator('#recording-bar').waitFor();
    await page.evaluate(() => {
      window.originalDateNow = Date.now;
      Date.now = () => window.originalDateNow() + 31 * 60 * 1000;
    });
    await page.waitForFunction(() => document.querySelector('#elapsed').textContent.startsWith('31:'));
    assert.equal(await page.locator('#recording-bar').isVisible(), true);
    await page.evaluate(() => {
      Date.now = () => window.originalDateNow() + 60 * 60 * 1000;
    });
    await page.locator('#recording-bar').waitFor({state: 'hidden'});
    await page.evaluate(() => { Date.now = window.originalDateNow; });
    console.log('PASS simulated clock permits meeting capture past 30 minutes and stops at one hour');
    for (const suffix of ['wav', 'm4a', 'mp4']) {
      await page.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.' + suffix));
      await page.locator('#process-meeting').click();
      await waitStatus('ถอดเสียงเสร็จแล้ว');
      assert.deepEqual(await page.locator('#rows textarea').evaluateAll(rows => rows.map(row => row.value)), ['สวัสดีครับ', 'Hello']);
    }
    await page.locator('#expected-speakers-setting summary').click();
    await page.locator('#expected-speakers').selectOption('2');
    await Promise.all([
      page.waitForRequest(request => request.url().endsWith('/api/transcribe') &&
        request.headers()['x-expected-speakers'] === '2' && request.headers()['x-meeting'] === '1'),
      page.locator('#process-meeting').click(),
    ]);
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    assert.deepEqual(await page.locator('#rows input').evaluateAll(fields => fields.map(field => field.value)),
      ['SPEAKER_00', 'SPEAKER_01']);
    const timestamps = await page.locator('#rows button').allTextContents();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#review-meeting-words').click();
    assert.equal(await page.locator('#rows textarea').last().inputValue(), 'Sinwa');
    assert.deepEqual(await page.locator('#rows button').allTextContents(), timestamps);
    await page.locator('#undo-meeting-words').click();
    assert.equal(await page.locator('#rows textarea').last().inputValue(), 'Hello');
    await page.locator('#expected-speakers').selectOption('');
    await page.locator('#rows input').first().fill('คุณเอ');
    await page.locator('#rows textarea').first().fill('แก้คำแล้ว');
    const exports = {
      srt: /00:00:00,000 --> 00:00:00,600\nคุณเอ: แก้คำแล้ว/,
      txt: /\[00:00:00\] คุณเอ: แก้คำแล้ว/,
      md: /\*\*\[00:00:00\] คุณเอ\*\*\n\nแก้คำแล้ว/,
    };
    for (const [format, expected] of Object.entries(exports)) {
      await page.locator('#format').selectOption(format);
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export').click()]);
      assert.match(await fs.readFile(await download.path(), 'utf8'), expected);
    }
    await page.route('**/api/text', async route => {
      const input = route.request().postDataJSON();
      assert.equal(input.task, 'summary');
      assert.equal(input.rows[0].text, 'แก้คำแล้ว');
      await route.fulfill({json: {items: [
        {kind: 'decision', text: 'แก้คำแล้ว', quote: 'แก้คำแล้ว', row: 1, start: 0},
      ], rejected: 1}});
    });
    await page.locator('#summarize').click();
    await waitStatus('ตัดรายการที่ตรวจหลักฐานไม่ได้ 1 รายการ');
    assert.match(await page.locator('#summary').inputValue(), /มติ \[00:00:00\] แก้คำแล้ว/);
    await page.locator('#summary-sources button').click();
    assert.equal(await page.locator('#rows textarea').first().evaluate(el => document.activeElement === el), true);
    await page.unroute('**/api/text');
    const [summaryExport] = await Promise.all([
      page.waitForEvent('download'), page.locator('#export-summary').click(),
    ]);
    assert.match(summaryExport.suggestedFilename(), /-summary[.]txt$/);
    assert.match(await fs.readFile(await summaryExport.path(), 'utf8'), /แก้คำแล้ว/);
    console.log('PASS summary source links and plain text export');
    await page.locator('#save').click();
    await page.reload();
    await page.locator('[data-panel=meetings]').click();
    await page.locator('#open-saved').click();
    await page.locator('#review').waitFor();
    assert.equal(await page.locator('#rows textarea').first().inputValue(), 'แก้คำแล้ว');
    assert.match(await page.locator('#summary').inputValue(), /แก้คำแล้ว/);
    await page.locator('#summary-sources button').click();
    assert.equal(await page.locator('#rows textarea').first().evaluate(el => document.activeElement === el), true);
    const [backup] = await Promise.all([
      page.waitForEvent('download'), page.locator('#export-history').click(),
    ]);
    const archive = await fs.readFile(await backup.path(), 'utf8');
    assert.equal(JSON.parse(archive).version, 1);
    await page.locator('#delete-saved').click();
    await page.locator('#saved-card').waitFor({state:'hidden'});
    const historyPage = await context.newPage();
    await historyPage.goto(baseUrl);
    await historyPage.locator('[data-panel=meetings]').click();
    assert.equal(await historyPage.locator('#export-history').isEnabled(), false);
    await page.locator('#history-file').setInputFiles({
      name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"version":2}'),
    });
    await waitStatus('รูปแบบไม่ถูกต้อง');
    await page.locator('#history-file').setInputFiles({
      name: 'archive.json', mimeType: 'application/json', buffer: Buffer.from(archive),
    });
    await waitStatus('นำเข้า 1 รายการ ข้ามรายการเดิม 0 รายการ');
    await page.locator('#open-saved').click();
    assert.equal(await page.locator('#rows textarea').first().inputValue(), 'แก้คำแล้ว');
    await page.locator('#history-file').setInputFiles({
      name: 'archive.json', mimeType: 'application/json', buffer: Buffer.from(archive),
    });
    await waitStatus('นำเข้า 0 รายการ ข้ามรายการเดิม 1 รายการ');
    await historyPage.close();
    console.log('PASS history JSON export, import, rejection, and duplicate handling');
    console.log('PASS WAV/M4A/MP4, speaker fixture, edit Unicode, SRT/TXT/Markdown export, save, reload, delete');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#vocabulary').fill('delay');
    await page.locator('[data-panel=meetings]').click();
    await page.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.wav'));
    await page.locator('#process-meeting').click();
    await page.waitForFunction(() => document.querySelector('#job-detail').textContent.includes('กำลังถอดเสียง'));
    await page.locator('#cancel-job').click();
    await waitStatus('ยกเลิกการถอดเสียงแล้ว');
    await page.locator('#cancel-job').waitFor({state:'hidden'});
    await page.locator('#meeting-file').setInputFiles({
      name:'bad.wav', mimeType:'audio/wav', buffer:Buffer.from('invalid audio')
    });
    await page.locator('#process-meeting').click();
    await waitStatus('เปิดไฟล์เสียงไม่ได้');
    console.log('PASS cancellation and malformed audio feedback');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#use-asr-cache').check();
    await page.locator('#vocabulary').fill('');
    await page.locator('[data-panel=meetings]').click();
    await page.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.wav'));
    await page.locator('#process-meeting').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    await page.locator('#process-meeting').click();
    await waitStatus('นำบทถอดเดิมจากแคชในเครื่องมาใช้แล้ว');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#clear-asr-cache').click();
    await waitStatus('ล้างแคชบทถอดแล้ว');
    await page.locator('[data-panel=meetings]').click();
    await page.locator('#process-meeting').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    console.log('PASS bundled Paxa test, missing add-on guidance, auto speakers, free model default, cache hit and clear');
    const result = await page.request.post(baseUrl + '/api/text', {data:{}});
    assert.equal(result.status(), 403);
    let detected = 'Google Meet';
    let meetingWindows = [];
    let windowsOutput = null;
    let fallback = '';
    let nativeRecording = {};
    let shortcutSettings;
    let automaticSummary;
    const desktopPage = await context.newPage();
    desktopPage.on('pageerror', error => errors.push(error.message));
    await desktopPage.addInitScript(() => {
      const record = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.meetingInputs = [];
      navigator.mediaDevices.getUserMedia = options => {
        window.meetingInputs.push(options);
        return record({audio: true});
      };
      navigator.mediaDevices.enumerateDevices = async () => [
        {kind: 'audioinput', deviceId: 'default', label: 'Default microphone'},
        {kind: 'audioinput', deviceId: 'usb-mic', label: 'USB meeting microphone'},
      ];
    });
    await desktopPage.route('**/api/session', route => route.fulfill({json:{
      token:'test', desktop:true,
    }}));
    await desktopPage.route('**/api/desktop/state', route => route.fulfill({json:{
      hotkey:'D', active:false, devices:[['System default', null]], device:'System default',
      text:'', fallback, revision:0, vocabulary:'', message:'Ready', meetingApp:detected, meetingWindows, loopbackAvailable: true,
      ...nativeRecording,
    }}));
    await desktopPage.route('**/api/desktop/settings', route => {
      shortcutSettings = route.request().postDataJSON();
      return route.fulfill({json:{}});
    });
    await desktopPage.route('**/api/text', route => {
      const payload = route.request().postDataJSON();
      if (payload.text === 'The meeting starts at nine.') {
        assert.equal(payload.model, 'typhoon:latest');
        assert.equal(payload.task, 'th');
        return route.fulfill({json:{text:'การประชุมเริ่มเวลาเก้าโมง'}});
      }
      if (payload.task === 'summary') {
        automaticSummary = payload;
        return route.fulfill({json:{items:[], rejected:0}});
      }
      if (payload.task === 'document') {
        assert.match(payload.text, /Follow-up meeting notes/);
        return route.fulfill({json:{text:'Please review the agenda.'}});
      }
      assert.equal(payload.task, 'th');
      assert.match(payload.text, /Review the draft/);
      return route.fulfill({json:{text:'ตรวจร่างเอกสาร'}});

    });
    await desktopPage.route('**/api/connection', route => {
      assert.equal(route.request().postDataJSON().model, 'typhoon:latest');
      return route.fulfill({json:{verified:'installed'}});
    });
    await desktopPage.route('**/api/models', route => {
      const {provider, apiKey} = route.request().postDataJSON();
      if (provider === 'local') return route.fulfill({json:{models:[
        {id:'typhoon:latest', name:'Typhoon'}, {id:'qwen:latest', name:'Qwen'},
      ]}});
      assert.equal(apiKey, 'test-key');
      const model = provider === 'openai' ? 'gpt-test' : 'org/test';
      return route.fulfill({json:{models:[{id:model, name:model}]}});
    });
    await desktopPage.goto(baseUrl);
    assert.equal(await desktopPage.locator('html').getAttribute('lang'), 'th');
    await desktopPage.locator('[data-panel=settings]').click();
    await desktopPage.locator('#meeting-devices').click();
    await desktopPage.locator('#meeting-device').selectOption('usb-mic');
    assert.equal(await desktopPage.evaluate(() => localStorage.getItem('sinwa-meeting-device')), 'usb-mic');
    assert.equal(await desktopPage.locator('#device').inputValue(), 'System default');
    await desktopPage.locator('#meeting-automation').waitFor();
    assert.equal(await desktopPage.locator('#dictation-recognition').inputValue(), 'quality');
    await desktopPage.locator('#dictation-recognition').selectOption('live');
    await desktopPage.locator('#dictation-silence-setting').waitFor();
    assert.equal(shortcutSettings.dictation_recognition, 'live');
    await desktopPage.locator('#dictation-recognition').selectOption('quality');
    await desktopPage.locator('#dictation-silence-setting').waitFor({state:'hidden'});
    await desktopPage.locator('#provider').selectOption('local');
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(),false);
    await desktopPage.locator('#model-choices option[value="typhoon:latest"]').waitFor({state:'attached'});
    await desktopPage.locator('#model-filter').fill('Typhoon');
    assert.equal(await desktopPage.locator('#model-choices option').count(), 2);
    await desktopPage.locator('#model-choices').selectOption('typhoon:latest');
    assert.equal(await desktopPage.locator('#model').inputValue(),'typhoon:latest');
    await desktopPage.locator('#test-provider').click();
    await desktopPage.waitForFunction(() => document.querySelector('#model-status').textContent.includes('พบโมเดลที่ติดตั้งแล้ว'));
    assert.equal(await desktopPage.locator('#model-test-output').isVisible(), false);
    await desktopPage.locator('#test-generation').click();
    await desktopPage.locator('#model-test-output').waitFor();
    assert.equal(await desktopPage.locator('#model-test-output').inputValue(), 'การประชุมเริ่มเวลาเก้าโมง');
    await Promise.all([
      desktopPage.waitForResponse(response => response.url().endsWith('/api/desktop/settings') &&
        response.request().postDataJSON().shortcut_mode === 'polish'),
      desktopPage.locator('#shortcut-mode').selectOption('polish'),
    ]);
    assert.deepEqual(shortcutSettings, {shortcut_mode:'polish', shortcut_model:'typhoon:latest'});
    await desktopPage.locator('#dictation-recognition').selectOption('live');
    await desktopPage.locator('#dictation-silence-setting').waitFor();
    for (const [field, name, value] of [
      ['shortcut-activation','shortcut_activation','hold'],
      ['shortcut-paste','shortcut_paste','clipboard'],
      ['dictation-silence','dictation_silence','on'],
    ]) {
      const input = desktopPage.locator('#' + field);
      await Promise.all([
        desktopPage.waitForResponse(response => response.url().endsWith('/api/desktop/settings') &&
          response.request().postDataJSON()[name] === value),
        value === 'on' ? input.check() : input.selectOption(value),
      ]);
    }
    await desktopPage.locator('#shortcut-presets-panel summary').click();
    await desktopPage.locator('#preset-instruction-1').fill('Rewrite as a list');
    await desktopPage.locator('#preset-window-1').fill('Notepad');
    await Promise.all([
      desktopPage.waitForResponse(response => response.url().endsWith('/api/desktop/settings') &&
        Boolean(response.request().postDataJSON().shortcut_presets)),
      desktopPage.locator('#save-shortcut-presets').click(),
    ]);
    assert.deepEqual(JSON.parse(shortcutSettings.shortcut_presets)[0], {
      instruction:'Rewrite as a list', window:'Notepad',
    });


    for (const [provider, model] of [['openai', 'gpt-test'], ['openrouter', 'org/test']]) {
      await desktopPage.locator('#provider').selectOption(provider);
      assert.equal(await desktopPage.locator('#provider-key').inputValue(), '');
      await desktopPage.locator('#provider-key').fill('test-key');
      await desktopPage.locator('#refresh-models').click();
      await desktopPage.locator('#model-choices').selectOption(model);
      assert.equal(await desktopPage.locator('#model').inputValue(), model);
      assert.equal(await desktopPage.evaluate(() => JSON.stringify(localStorage).includes('test-key')), false);
    }
    await desktopPage.locator('#provider').selectOption('local');
    assert.equal(await desktopPage.locator('#model').inputValue(), 'typhoon:latest');
    fallback = 'ผลจากคีย์ลัด';
    await desktopPage.locator('[data-panel=dictation]').click();
    await desktopPage.locator('#fallback-card').waitFor();
    assert.equal(await desktopPage.locator('#dictated').inputValue(), '');
    await desktopPage.locator('#copy-fallback').click();
    assert.equal(await desktopPage.evaluate(() => navigator.clipboard.readText()), fallback);
    await desktopPage.setViewportSize({width:390,height:780});
    await desktopPage.locator('[data-panel=settings]').click();
    assert.ok(await desktopPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    meetingWindows = [{id:'meet-1', app:'Google Meet'}, {id:'zoom-1', app:'Zoom'}];
    await desktopPage.locator('#auto-meeting').check();
    await desktopPage.waitForFunction(() => document.querySelector('#meeting-detected-label').textContent.includes('พบหลายหน้าต่าง'));
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), false);
    meetingWindows = [{id:'meet-1', app:'Google Meet', confirmed:false}];
    await desktopPage.waitForFunction(() => document.querySelector('#meeting-detected-label').textContent.includes('พบหน้าต่าง Google Meet'));
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), false);
    meetingWindows = [{id:'meet-1', app:'Google Meet', confirmed:true}];
    await desktopPage.locator('#recording-bar').waitFor();
    assert.deepEqual(await desktopPage.evaluate(() => window.meetingInputs.at(-1)), {audio:{deviceId:{exact:'usb-mic'}}});
    assert.equal(await desktopPage.locator('body').getAttribute('data-phase'),'recording');
    await desktopPage.waitForTimeout(600);
    meetingWindows = [{id:'meet-1', app:'Google Meet'}, {id:'zoom-1', app:'Zoom'}];
    await desktopPage.waitForFunction(() => document.querySelector('#meeting-detected-label').textContent.includes('พบหลายหน้าต่าง'));
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), true);
    meetingWindows = [{id:'zoom-1', app:'Zoom'}];
    await desktopPage.locator('#save-recording').waitFor();
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(),false);
    detected = 'Zoom';
    await desktopPage.locator('[data-panel=meetings]').click();
    await desktopPage.locator('#recording-protection').waitFor();
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), false);
    await desktopPage.locator('[data-panel=settings]').click();
    await desktopPage.locator('#auto-summary').check();
    await desktopPage.locator('#summary-language-default').selectOption('en');
    assert.equal(await desktopPage.locator('#auto-transcribe').isChecked(), true);
    await desktopPage.locator('#provider').selectOption('openrouter');
    await desktopPage.route('**/api/desktop/loopback-start', route => route.fulfill({json:{id:'windows-test-clip'}}));
    await desktopPage.route('**/api/desktop/loopback-stop', route => route.fulfill({json:{available: true}}));
    await desktopPage.route('**/api/desktop/loopback-download', route => route.fulfill({
      contentType:'audio/wav', path:path.join(fixtures, 'test.wav'),
    }));
    await desktopPage.route('**/api/transcribe', route => {
      windowsOutput = route.request().headers()['x-loopback-id'];
      return route.fulfill({json:{
        text:'Review the draft', rows:[{start:0, end:2, text:'Review the draft', speaker:'SPEAKER_00'}],
      }});
    });
    await desktopPage.locator('[data-panel=meetings]').click();
    await desktopPage.locator('#include-native-audio').check();
    await desktopPage.locator('#record-meeting').click();
    await desktopPage.locator('#replace-recording').click();
    await desktopPage.locator('#stop').waitFor();
    await desktopPage.waitForTimeout(600);
    await desktopPage.locator('#stop').click();
    await desktopPage.locator('#summary').waitFor();
    assert.equal(windowsOutput, 'windows-test-clip');
    const [windowsTrack] = await Promise.all([
      desktopPage.waitForEvent('download'), desktopPage.locator('#save-native-audio').click(),
    ]);
    assert.match(windowsTrack.suggestedFilename(), /windows-audio[.]wav$/);
    assert.equal(automaticSummary.provider, 'local');
    assert.equal(automaticSummary.model, 'typhoon:latest');
    assert.equal(automaticSummary.task, 'summary');
    assert.equal(automaticSummary.language, 'en');
    assert.equal(Object.hasOwn(automaticSummary, 'apiKey'), false);
    assert.equal(await desktopPage.locator('#save-recording').isVisible(), true);
    await desktopPage.locator('[data-panel=settings]').click();
    await desktopPage.locator('#provider').selectOption('local');
    await desktopPage.locator('[data-panel=meetings]').click();
    await desktopPage.locator('#summary-language').selectOption('th');
    await Promise.all([
      desktopPage.waitForResponse(response => response.url().endsWith('/api/text') &&
        response.request().postDataJSON().language === 'th'),
      desktopPage.locator('#summarize').click(),
    ]);
    assert.equal(automaticSummary.language, 'th');
    await desktopPage.locator('#meeting-translation-panel summary').click();
    await desktopPage.locator('#meeting-language').selectOption('th');
    await desktopPage.locator('#translate-meeting').click();
    await desktopPage.locator('#meeting-translation').waitFor();
    assert.equal(await desktopPage.locator('#meeting-translation').inputValue(), 'ตรวจร่างเอกสาร');
    await desktopPage.locator('#save').click();
    await desktopPage.waitForFunction(() => document.querySelector('#status').textContent.includes('บันทึกการประชุมลงประวัติแล้ว'));
    await desktopPage.locator('#open-saved').click();
    await desktopPage.locator('#player').waitFor({state:'hidden'});
    assert.equal(await desktopPage.locator('#meeting-translation').isVisible(), true);
    assert.equal(await desktopPage.locator('#meeting-translation').inputValue(), 'ตรวจร่างเอกสาร');
    await desktopPage.locator('#summary').fill('Follow-up meeting notes');
    await desktopPage.locator('#meeting-follow-up summary').click();
    await desktopPage.locator('#draft-follow-up').click();
    await desktopPage.waitForFunction(() => document.querySelector('#follow-up-draft').value === 'Please review the agenda.');
    await desktopPage.locator('#follow-up-draft').fill('Please review the edited agenda.');
    await desktopPage.locator('#follow-up-to').fill('person@example.com');
    await desktopPage.route('**/api/desktop/open-email-draft', route => {
      assert.equal(route.request().postDataJSON().body, 'Please review the edited agenda.');
      assert.equal(route.request().postDataJSON().recipient, 'person@example.com');
      return route.fulfill({json:{}});
    });
    await desktopPage.locator('#open-follow-up').click();
    await desktopPage.waitForFunction(() => document.querySelector('#status').textContent.includes('เปิดฉบับร่างในแอปอีเมล'));
    await desktopPage.route('**/api/desktop/clipboard-**', route => route.fulfill({json:{
      enabled: true, items:[{id:'clip-1', kind:'files', preview:'meeting.wav'}],
    }}));
    await desktopPage.locator('[data-panel=clips]').click();
    await desktopPage.getByText('meeting.wav', {exact:true}).waitFor();
    await desktopPage.locator('#search-clips').fill('unmatched text');
    assert.equal(await desktopPage.locator('#system-clip-list li').count(), 0);
    await desktopPage.locator('#search-clips').fill('');
    await desktopPage.locator('#system-clip-list li button').first().click();
    console.log('PASS multiple meeting candidates, Windows output handoff, clipboard controls and editable email handoff');
    await desktopPage.locator('[data-panel=meetings]').click();
    console.log('PASS automatic transcription, local summary, editable translation and audio remains available');
    assert.equal(await desktopPage.locator('#native-browser, #close-browser').count(), 0);
    assert.equal((await page.request.get(baseUrl + '/?view=browser')).status(), 404);
    nativeRecording = {active:true, recordingPhase:'loading', message:'Loading Paxa…'};
    await desktopPage.locator('body[data-phase=loading]').waitFor();
    assert.equal(await desktopPage.locator('#elapsed').textContent(), '');
    assert.equal(await desktopPage.locator('#activity-announcement').textContent(), 'กำลังโหลดโมเดลถอดเสียง');
    assert.equal(await desktopPage.locator('#stop').isVisible(), false);
    assert.equal(await desktopPage.locator('#discard').isEnabled(), true);
    nativeRecording = {active:true, recordingPhase:'recording', captureStarted:Date.now() - 5000};
    await desktopPage.locator('body[data-phase=recording]').waitFor();
    await desktopPage.waitForFunction(() => /^00:0[5-9]$/.test(document.querySelector('#elapsed').textContent));
    nativeRecording = {active:true, recordingPhase:'stopping'};
    await desktopPage.locator('body[data-phase=stopping]').waitFor();
    assert.equal(await desktopPage.locator('#stop').isDisabled(), true);
    assert.equal(await desktopPage.locator('#discard').isDisabled(), true);
    nativeRecording = {};
    await desktopPage.locator('#recording-bar').waitFor({state:'hidden'});
    await desktopPage.locator('[data-panel=dictation]').click();
    nativeRecording = {mode:'app',active:true,recordingPhase:'recording',text:'ข้อความระหว่างอัด',revision:1};
    await desktopPage.waitForFunction(() => document.querySelector('#dictated').value === 'ข้อความระหว่างอัด');
    assert.equal(await desktopPage.locator('#dictation-capture').getAttribute('data-state'), 'recording');
    await desktopPage.route('**/api/desktop/discard', route => {
      nativeRecording = {mode:'app',active:false,text:'',revision:2,message:'Cancelled'};
      return route.fulfill({json:{}});
    });
    await desktopPage.locator('#discard').click();
    await desktopPage.waitForFunction(() => document.querySelector('#dictated').value === '');
    assert.equal(await desktopPage.locator('#dictation-capture').getAttribute('data-state'), 'idle');
    await desktopPage.close();
    console.log('PASS meeting detection, provider list/filter, per-provider selection, shortcut fallback and responsive settings');
    const featurePage = await context.newPage();
    featurePage.on('pageerror', error => errors.push(error.message));
    await featurePage.goto(baseUrl);
    await featurePage.evaluate(() => {
      localStorage.setItem('sinwa-vocabulary', '');
      localStorage.setItem('sinwa-model-local', 'qwen:latest');
      localStorage.setItem('sinwa-auto-transcribe', '0');
      localStorage.setItem('sinwa-auto-summary', '0');
    });
    await featurePage.reload();
    await featurePage.locator('[data-panel=meetings]').click();
    await featurePage.evaluate(() => {
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const brush = canvas.getContext('2d');
        brush.fillStyle = '#195538';
        const stream = canvas.captureStream(10);
        const timer = setInterval(() => brush.fillRect(0, 0, 320, 180), 100);
        stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer));
        return stream;
      };
    });
    await featurePage.route('**/api/live-caption/feed/**', route => route.fulfill({json:{
      text:'ข้อความประกอบการทดสอบ', final:true, start:20,
      speakerUpdates:[{start:20,status:'ready',rows:[{start:20,speaker:'SPEAKER_00',text:'ข้อความประกอบการทดสอบ'}]}],
    }}));
    await featurePage.route('**/api/live-translation', route => {
      assert.deepEqual(route.request().postDataJSON(), {
        text:'ข้อความประกอบการทดสอบ', language:'en', model:'qwen:latest',
      });
      return route.fulfill({json:{text:'Example translated text'}});
    });
    await featurePage.locator('#include-system').uncheck();
    await featurePage.locator('#include-video').check();
    await featurePage.locator('#include-live-speakers').check();
    await featurePage.locator('#live-translation-language').selectOption('en');
    await featurePage.locator('#record-meeting').click();
    await featurePage.getByText('Example translated text', {exact:true}).first().waitFor();
    assert.match(await featurePage.locator('#live-caption-lines').textContent(), /00:00:20.*SPEAKER_00/);
    await featurePage.locator('#stop').click();
    await featurePage.locator('#save-video').waitFor();
    const [videoDownload] = await Promise.all([
      featurePage.waitForEvent('download'), featurePage.locator('#save-video').click(),
    ]);
    assert.match(videoDownload.suggestedFilename(), /-screen[.](mp4|webm)$/);
    assert.ok((await fs.stat(await videoDownload.path())).size > 0);
    await featurePage.locator('#transcribe-recording').click();
    await featurePage.locator('#player').waitFor();
    assert.equal(await featurePage.locator('#review-playback').inputValue(), 'primary');
    await featurePage.locator('#review-playback').selectOption('video');
    await featurePage.locator('#video-player').waitFor();
    await featurePage.waitForFunction(() => document.querySelector('#video-player').readyState >= 2);
    const [screenshot] = await Promise.all([
      featurePage.waitForEvent('download'), featurePage.locator('#capture-frame').click(),
    ]);
    assert.match(screenshot.suggestedFilename(), /-frame[.]png$/);
    await featurePage.locator('#retain-media').check();
    await featurePage.locator('#save').click();
    await featurePage.waitForFunction(() => document.querySelector('#status').textContent.includes('บันทึกการประชุมและไฟล์อัด'));
    await featurePage.reload();
    await featurePage.locator('[data-panel=meetings]').click();
    await featurePage.locator('#open-saved').click();
    await featurePage.locator('#player').waitFor();
    assert.equal(await featurePage.locator('#review-playback').inputValue(), 'primary');
    await featurePage.locator('#review-playback').selectOption('video');
    await featurePage.locator('#video-player').waitFor();
    await featurePage.waitForFunction(() => document.querySelector('#video-player').readyState >= 2);
    await featurePage.locator('#rows button').first().click();
    await featurePage.locator('#player').waitFor();
    assert.equal(await featurePage.locator('#review-playback').inputValue(), 'primary');
    console.log('PASS timed translation, PNG frame and full audio playback with separate saved video');

    await featurePage.locator('[data-panel=clips]').click();
    await featurePage.locator('#keep-clips').check();
    await featurePage.locator('#clip-entry').fill('ข้อความคลิปบอร์ด');
    await featurePage.locator('#add-clip').click();
    await featurePage.locator('#clip-list li').first().waitFor();
    await featurePage.locator('#clip-file').setInputFiles({
      name:'example.txt', mimeType:'text/plain', buffer:Buffer.from('local file'),
    });
    await featurePage.getByText('example.txt', {exact:true}).waitFor();
    await featurePage.locator('#clip-file').setInputFiles(await screenshot.path().then(async file => ({
      name:'frame.png', mimeType:'image/png', buffer:await fs.readFile(file),
    })));
    await featurePage.getByText('frame.png', {exact:true}).waitFor();
    await featurePage.reload();
    await featurePage.locator('[data-panel=clips]').click();
    await featurePage.locator('#search-clips').fill('คลิปบอร์ด');
    await featurePage.getByText('ข้อความคลิปบอร์ด', {exact:true}).waitFor();
    await featurePage.locator('#clip-list li button').first().click();
    assert.equal(await featurePage.evaluate(() => navigator.clipboard.readText()), 'ข้อความคลิปบอร์ด');
    await featurePage.locator('#keep-clips').uncheck();
    assert.equal(await featurePage.locator('#clip-capture').isVisible(), false);
    featurePage.once('dialog', dialog => dialog.accept());
    await featurePage.locator('#clear-clips').click();
    await featurePage.locator('#clips-empty').waitFor();
    await featurePage.route('**/api/text', route => {
      const payload = route.request().postDataJSON();
      assert.equal(payload.task, 'document');
      assert.equal(payload.provider, 'local');
      assert.equal(JSON.parse(payload.text).instructions, 'Draft a meeting agenda');
      return route.fulfill({json:{text:'# Meeting agenda'}});
    });
    await featurePage.locator('[data-panel=settings]').click();
    await featurePage.locator('#provider').selectOption('local');
    await featurePage.locator('[data-panel=dictation]').click();
    await featurePage.locator('#dictation details summary').click();
    await featurePage.locator('#document-instructions').fill('Draft a meeting agenda');
    await featurePage.locator('#draft-document').click();
    await featurePage.locator('#document-draft').waitFor();
    assert.equal(await featurePage.locator('#document-draft').inputValue(), '# Meeting agenda');
    const [draftFile] = await Promise.all([
      featurePage.waitForEvent('download'), featurePage.locator('#document-download').click(),
    ]);
    assert.equal(await fs.readFile(await draftFile.path(), 'utf8'), '# Meeting agenda\n');
    console.log('PASS document assistant generates a reviewable Markdown draft');
    await featurePage.close();
    console.log('PASS explicit text/image/file clips, search, copy, opt-out and delete');

    const recoveryContext = await browser.newContext({permissions:['microphone']});
    const recordingPage = await recoveryContext.newPage();
    await recordingPage.goto(baseUrl);
    await recordingPage.locator('[data-panel=meetings]').click();
    await recordingPage.locator('#record-meeting').click();
    await recordingPage.locator('#recording-bar').waitFor();
    let persisted = false;
    for (let attempt = 0; attempt < 30 && !persisted; attempt++) {
      persisted = await recordingPage.evaluate(async () => (await (await import('/meeting-media.js')).listDrafts()).length === 1);
      if (!persisted) await recordingPage.waitForTimeout(120);
    }
    assert.equal(persisted, true, 'The first audio chunk should be on disk before interrupting the renderer');
    // Reload interrupts the active renderer without invoking its Stop handler.
    await recordingPage.reload();
    const recoveredPage = recordingPage;
    await recoveredPage.locator('[data-panel=meetings]').click();
    await recoveredPage.locator('#recover-recording').click();
    await recoveredPage.locator('#transcribe-recording').click();
    await recoveredPage.locator('#rows textarea').first().waitFor();
    assert.equal(await recoveredPage.locator('#rows textarea').first().inputValue(), 'สวัสดีครับ');
    // Save the transcript, leaving audio in recovery. Deleting history should purge the linked copy.
    await recoveredPage.locator('#save').click();
    await recoveredPage.locator('#delete-saved').waitFor();
    assert.ok(await recoveredPage.evaluate(() => JSON.parse(localStorage.getItem('sinwa-meetings'))[0].draftId));
    await recoveredPage.evaluate(async () => {
      const {draftRecording} = await import('/meeting-media.js');
      const unrelated = draftRecording('unrelated', 'audio/webm', 'unrelated.webm', () => {});
      unrelated.add(new Blob(['other audio'], {type: 'audio/webm'}));
      await unrelated.finish(false);
    });
    await recoveredPage.locator('#delete-saved').click();
    await recoveredPage.locator('#saved-card').waitFor({state:'hidden'});
    await recoveredPage.reload();
    await recoveredPage.locator('[data-panel=meetings]').click();
    assert.deepEqual(await recoveredPage.evaluate(async () =>
      (await (await import('/meeting-media.js')).listDrafts()).map(item => item.id)), ['unrelated']);
    await recoveredPage.evaluate(async () => {
      const {draftRecording, meetingMedia} = await import('/meeting-media.js');
      const name = 'meeting-2026-01-02T03-04-05.006Z';
      const legacy = draftRecording('legacy-draft', 'audio/webm', name + '.webm', () => {});
      legacy.add(new Blob(['legacy audio'], {type: 'audio/webm'}));
      await legacy.finish(false);
      await meetingMedia('readwrite', store =>
        store.put(new File(['legacy video'], name + '-screen.mp4', {type: 'video/mp4'}), 'legacy-record'));
      localStorage.setItem('sinwa-meetings', JSON.stringify([{
        id: 'legacy-record', name: name + '-screen', rows: [{start: 0, end: 1, speaker: 'A', text: 'Legacy entry'}],
      }]));
    });
    await recoveredPage.reload();
    await recoveredPage.locator('[data-panel=meetings]').click();
    await recoveredPage.locator('#open-saved').click();
    await recoveredPage.locator('#video-player').waitFor();
    assert.equal(await recoveredPage.locator('#rows textarea').first().inputValue(), 'Legacy entry');
    await recoveredPage.locator('#delete-saved').click();
    await recoveredPage.locator('#saved-card').waitFor({state:'hidden'});
    assert.deepEqual(await recoveredPage.evaluate(async () =>
      (await (await import('/meeting-media.js')).listDrafts()).map(item => item.id)), ['unrelated']);
    await recoveredPage.evaluate(async () => {
      const {draftRecording} = await import('/meeting-media.js');
      const name = 'meeting-2026-01-02T03-04-05.007Z';
      const copy = draftRecording('legacy-transcript-draft', 'audio/webm', name + '.webm', () => {});
      copy.add(new Blob(['unlinked legacy audio'], {type: 'audio/webm'}));
      await copy.finish(false);
      localStorage.setItem('sinwa-meetings', JSON.stringify([{
        id: 'legacy-transcript-only', name, rows: [{start: 0, end: 1, speaker: 'A', text: 'Transcript only'}],
      }]));
    });
    await recoveredPage.reload();
    await recoveredPage.locator('[data-panel=meetings]').click();
    recoveredPage.once('dialog', dialog => dialog.accept());
    await recoveredPage.locator('#delete-saved').click();
    await recoveredPage.locator('#saved-card').waitFor({state:'hidden'});
    assert.deepEqual(await recoveredPage.evaluate(async () =>
      (await (await import('/meeting-media.js')).listDrafts()).map(item => item.id)), ['unrelated']);
    await recoveryContext.close();
    console.log('PASS recovery after renderer interruption, legacy media and deletion of only the linked recording');

    const quotaContext = await browser.newContext({permissions:['microphone']});
    const quotaPage = await quotaContext.newPage();
    const quotaSession = await quotaContext.newCDPSession(quotaPage);
    await quotaSession.send('Storage.overrideQuotaForOrigin', {origin:new URL(baseUrl).origin, quotaSize:1});
    await quotaPage.goto(baseUrl);
    await quotaPage.locator('[data-panel=settings]').click();
    await quotaPage.locator('#auto-transcribe').uncheck();
    await quotaPage.locator('[data-panel=meetings]').click();
    await quotaPage.locator('#record-meeting').click();
    await quotaPage.waitForFunction(() =>
      document.querySelector('#status').textContent.includes('Recovery storage is unavailable'), null, {timeout:10000});
    assert.equal(await quotaPage.locator('#recording-bar').isVisible(), true);
    await quotaPage.locator('#stop').click();
    const [quotaDownload] = await Promise.all([
      quotaPage.waitForEvent('download'), quotaPage.locator('#save-recording').click(),
    ]);
    assert.ok((await fs.stat(await quotaDownload.path())).size > 0);
    await quotaPage.locator('#transcribe-recording').click();
    await quotaPage.locator('#rows textarea').first().waitFor();
    assert.equal(await quotaPage.locator('#rows textarea').first().inputValue(), 'สวัสดีครับ');
    await quotaContext.close();
    console.log('PASS exhausted recording storage warns while capture, download and transcription remain available');

    assert.deepEqual(errors, []);
    console.log('PASS session guard and no browser errors');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
