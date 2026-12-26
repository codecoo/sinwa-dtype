const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const fixtures = process.env.SINWA_FIXTURES;
const baseUrl = process.env.SINWA_URL || 'http://127.0.0.1:8766';

async function meetingPage(page, view) {
  if (await page.locator('#meetings').getAttribute('data-screen') === view) return;
  if (await page.locator('#meeting-back').isVisible()) await page.locator('#meeting-back').click();
  if (view !== 'home') {
    const entry = {record:'new-meeting', import:'import-meeting', review:'resume-note'}[view];
    await page.locator('#' + entry).click();
  }
}

async function deleteFirstMeeting(page) {
  await meetingPage(page, 'home');
  const menu = page.locator('#history-rows details').first();
  await menu.locator('summary').click();
  await menu.locator('button').click();
  await page.locator('#confirm-accept').click();
}

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH, args:[
    '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  ]});
  try {
    const context = await browser.newContext({permissions:['microphone', 'clipboard-read', 'clipboard-write']});
    const library = await browser.newPage();
    await library.goto(baseUrl);
    await library.evaluate(() => localStorage.setItem('sinwa-meetings', JSON.stringify(
      Array.from({length: 500}, (_, i) => ({id: String(i), name: 'Meeting ' + i, info: {created:i}, rows:[]})))));
    await library.reload();
    assert.equal(await library.locator('#history-rows li').count(), 0);
    await library.locator('[data-panel=meetings]').click();
    assert.equal(await library.locator('#history-rows li').count(), 500);
    await library.locator('#meeting-search').fill('Meeting 499');
    assert.equal(await library.locator('#history-rows li').count(), 1);
    await library.close();
    console.log('PASS defer 500 saved meetings until the library opens and retain search');
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const waitStatus = (value) => page.waitForFunction(text => document.querySelector('#status').textContent.includes(text), value);
    await page.goto(baseUrl);
    assert.equal(await page.getByRole('heading', {name: 'Don’t Type. Just speak.'}).isVisible(), true);
    assert.equal(await page.locator('#dictation-word-count').textContent(), '0');
    assert.equal(await page.locator('#shortcut').textContent(), 'Alt + Shift + D');
    assert.equal(await page.locator('#welcome-hold').isVisible(), true);
    assert.equal(await page.locator('#mic').isVisible(), true);
    assert.equal(await page.locator('#provider').inputValue(), 'openrouter');
    assert.equal(await page.locator('#model').inputValue(), 'openrouter/free');
    assert.equal(await page.locator('#auto-transcribe').isChecked(), true);
    assert.equal(await page.locator('#auto-summary').isChecked(), true);
    assert.equal(await page.locator('#auto-save-meeting').isChecked(), true);
    await page.locator('[data-panel=settings]').click();
    await page.locator('#provider').selectOption('local');
    assert.equal(await page.locator('#asr-engine').inputValue(), 'paxa');
    await page.locator('#asr-test-file').setInputFiles(path.join(fixtures, 'test.wav'));
    await page.locator('#test-asr').click();
    await page.locator('#asr-test-result').waitFor();
    assert.match(await page.locator('#asr-test-result').inputValue(), /Hello/);
    await page.locator('#asr-engine').selectOption('lomasub');
    await page.waitForFunction(() => document.querySelector('#asr-readiness').textContent.includes('ggml-lomasub-open-q4_0.bin'));
    assert.match(await page.locator('#asr-instructions code').first().textContent(), /pywhispercpp==1.5.1/);
    assert.equal(await page.locator('#apply-asr').isDisabled(), true);
    assert.equal(await page.locator('#lomasub-help').isVisible(), true);
    await page.locator('#asr-engine').selectOption('openthai');
    assert.equal(await page.locator('#lomasub-help').isVisible(), false);
    await page.waitForFunction(() => document.querySelector('#asr-readiness').textContent.includes('encoder.int8.onnx'));
    assert.equal(await page.locator('#test-asr').isDisabled(), true);
    assert.equal(await page.locator('#apply-asr').isDisabled(), true);
    assert.match(await page.locator('#active-asr-engine').textContent(), /Paxa/);
    await page.route('**/api/asr/addons', route => route.fulfill({json:{
      whisper: {folder:'C:/Sinwa/asr/whisper', ready:true, missing:[]},
      openthai21: {folder:'C:/Sinwa/asr/openthai21', ready:true, missing:[]},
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
    await page.route('**/api/transcribe', route => {
      assert.equal(route.request().headers()['x-asr-engine'], 'openthai21');
      assert.equal(route.request().headers()['x-asr-language'], 'en');
      return route.fulfill({json:{text:'OpenThai offline fixture', language:'en',
        rows:[{start:0,end:1,speaker:'SPEAKER_00',text:'OpenThai offline fixture'}]}});
    });
    await page.locator('#asr-engine').selectOption('openthai21');
    assert.equal(await page.locator('#openthai21-language').inputValue(), 'th');
    await page.locator('#openthai21-language').selectOption('en');
    assert.match(await page.locator('#asr-instructions code').first().textContent(), /transformers==4.57.6/);
    await page.locator('#test-asr').click();
    await page.locator('#asr-test-result').waitFor();
    assert.equal(await page.locator('#asr-test-result').inputValue(), 'OpenThai offline fixture');
    await page.locator('#apply-asr').click();
    assert.match(await page.locator('#active-asr-engine').textContent(), /OpenThai 2.1/);
    await page.unroute('**/api/transcribe');
    await page.unroute('**/api/asr/addons');
    await page.locator('#asr-engine').selectOption('paxa');
    await page.locator('#apply-asr').click();
    await page.locator('#auto-transcribe').uncheck();
    await page.locator('#auto-save-meeting').uncheck();
    await page.locator('#use-asr-cache').uncheck();
    await page.locator('[data-panel=dictation]').click();
    assert.equal(await page.title(), 'Sinwa Dtype');
    const stylesheet = await page.request.get(baseUrl + '/style.css');
    const cachedStylesheet = await page.request.get(baseUrl + '/style.css', {
      headers:{'If-None-Match':stylesheet.headers()['etag']},
    });
    assert.equal(cachedStylesheet.status(), 304);

    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.ok(await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some(font => font.family === 'Sinwa Sans' && font.status === 'loaded');
    }));
    assert.equal(await page.locator('#dictation-mode').inputValue(), 'hold');
    await page.keyboard.down('Alt');
    await page.keyboard.down('Shift');
    await page.keyboard.down('KeyD');
    await page.locator('#recording-bar').waitFor();
    assert.equal(await page.locator('#activity-label').textContent(), 'Recording');
    await page.waitForTimeout(450);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('Shift');
    await page.keyboard.up('Alt');
    await waitStatus('Transcription complete');
    await page.locator('#mic').hover();
    await page.mouse.down();
    await page.locator('#recording-bar').waitFor();
    await page.waitForTimeout(350);
    await page.mouse.up();
    await waitStatus('Transcription complete');
    await page.locator('#dictation-mode').selectOption('toggle');
    assert.equal(await page.locator('#welcome-toggle').isVisible(), true);
    assert.equal(await page.locator('#welcome-hold').isVisible(), false);
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดีครับ Hello');
    assert.equal(await page.locator('#dictation-word-count').textContent(), '3');
    await page.locator('#dictated').fill('One, two. Three!');
    assert.equal(await page.locator('#dictation-word-count').textContent(), '3');
    await page.locator('#dictated').fill('');
    assert.equal(await page.locator('#dictation-word-count').textContent(), '0');
    console.log('PASS welcome screen, recording mode and live transcript word count');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#name-dictionary').fill('สวัสดี => สวัสดีค่ะ\nC++ => C-plus-plus\nHello => Sinwa');
    await page.locator('[data-panel=dictation]').click();
    await page.locator('#dictated').fill('สวัสดี Hello HelloAgain C++');
    await page.locator('#review-dictation-words').click();
    assert.match(await page.locator('#confirm-detail').textContent(), /สวัสดี → สวัสดีค่ะ/);
    assert.equal(await page.locator(':focus').getAttribute('id'), 'confirm-cancel');
    await page.keyboard.press('Escape');
    await page.locator('#app-confirm').waitFor({state:'hidden'});
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดี Hello HelloAgain C++');
    await page.locator('#review-dictation-words').click();
    await page.locator('#confirm-accept').click();
    await page.waitForFunction(() => document.querySelector('#dictated').value === 'สวัสดีค่ะ Sinwa HelloAgain C-plus-plus');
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
    let releaseCancelledText;
    const delayedText = new Promise(resolve => { releaseText = resolve; });
    const delayedCancellation = new Promise(resolve => { releaseCancelledText = resolve; });
    await page.route('**/api/text', async route => {
      const body = route.request().postDataJSON();
      assert.equal(body.provider, 'openrouter');
      assert.equal(body.model, 'openrouter/free');
      assert.equal(body.allowRemote, true);
      freeRequests++;
      if (freeRequests === 4) await delayedText;
      if (freeRequests === 5) await delayedCancellation;
      const text = body.task === 'en' ? 'Hello' : freeRequests === 1 ? '  ' : 'Free router response';
      return route.fulfill({json:{text}});
    });
    await page.locator('#polish').click();
    await page.locator('#confirm-cancel').click();
    await page.waitForFunction(() => document.querySelector('#dictation-text-status').textContent === 'Text submission cancelled');
    assert.equal(freeRequests, 0);
    await page.locator('#polish').click();
    await page.locator('#confirm-accept').click();
    await page.waitForFunction(() => document.querySelector('#dictation-text-status').textContent === 'The text model returned no text. Try another model.');
    assert.equal(await page.locator('#polished').isVisible(), false);
    assert.match(await page.locator('#dictation-text-status').textContent(), /returned no text/);
    await page.locator('#polish').click();
    await page.locator('#confirm-accept').click();
    await page.locator('#polished').waitFor();
    assert.equal(freeRequests, 2);
    assert.equal(await page.locator('#polished').inputValue(), 'Free router response');
    await page.locator('#translate').click();
    await page.locator('#confirm-accept').click();
    await page.locator('#translation').waitFor();
    assert.equal(await page.locator('#translation').inputValue(), 'Hello');
    await page.getByRole('button', {name:'Copy translation'}).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Hello');
    await page.locator('#language').selectOption('th');
    assert.equal(await page.locator('#translation').isVisible(), false);
    assert.equal(await page.locator('#polished').isVisible(), true);
    await page.locator('#language').selectOption('en');
    await page.locator('#translate').click();
    await Promise.all([page.waitForRequest('**/api/text'), page.locator('#confirm-accept').click()]);
    await page.locator('#dictated').fill('บทถอดใหม่');
    releaseText();
    await page.waitForFunction(() => document.querySelector('#dictation-text-status').textContent === 'The source text changed. Run the text action again.');
    assert.equal(await page.locator('#translation').isVisible(), false);
    await page.locator('#dictated').fill('สวัสดีครับ Hello');
    await page.route('**/api/cancel/**', route => route.fulfill({json:{}}));
    await page.locator('#translate').click();
    await Promise.all([page.waitForRequest('**/api/text'), page.locator('#confirm-accept').click()]);
    await page.locator('#cancel-text').click();
    releaseCancelledText();
    await page.waitForFunction(() => document.querySelector('#dictation-text-status').textContent === 'Text submission cancelled');
    assert.equal(await page.locator('#translation').isVisible(), false);
    assert.equal(await page.locator('#job-detail').textContent(), '');
    await page.unroute('**/api/cancel/**');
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
    assert.equal(await page.locator('.welcome-title span').first().getAttribute('lang'), 'en');
    assert.equal(await page.locator('html').getAttribute('lang'), 'th');
    assert.equal(await page.getByRole('heading', {name: 'Don’t Type. แค่พูดก็พอ'}).isVisible(), true);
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
    await page.evaluate(() => {
      localStorage.setItem('sinwa-include-live-caption', '1');
      localStorage.setItem('sinwa-include-live-speakers', '1');
      localStorage.setItem('sinwa-live-translation', 'th');
    });
    await page.reload();
    await page.locator('[data-panel=meetings]').click();
    let liveStarts = 0;
    page.on('request', request => { if (request.url().endsWith('/api/live-caption/start')) liveStarts++; });
    await meetingPage(page, 'record');
    await page.locator('#record-meeting').click();
    await page.locator('#recording-bar').waitFor();
    await page.locator('#discard').click();
    await page.locator('#recording-bar').waitFor({state:'hidden'});
    assert.equal(liveStarts, 0);
    assert.equal(await page.locator('#live-caption').isVisible(), false);
    await meetingPage(page, 'record');
    await page.locator('#meeting-settings-link').click();
    assert.equal(await page.locator('#include-live-caption').isChecked(), false);
    await page.locator('#include-live-caption').check();
    await page.locator('#include-live-speakers').uncheck();
    await page.locator('#live-translation-language').selectOption('');
    await page.locator('[data-panel=meetings]').click();
    await meetingPage(page, 'record');
    await page.locator('#record-meeting').click();
    await page.locator('#recording-bar').waitFor();
    await page.waitForFunction(() => document.querySelector('#live-caption-draft').textContent === '[00:00:00] คำบรรยายสด Live captions');
    await page.locator('#pin-captions').click();
    assert.equal(await page.locator('#live-caption').evaluate(panel => getComputedStyle(panel).position), 'fixed');
    assert.equal(await page.locator('#pause-meeting').isVisible(), false);
    await page.locator('#stop').click();
    await page.locator('#save-recording').waitFor();
    await page.locator('#live-caption-lines [data-caption-start="0"]').waitFor();
    assert.equal(await page.locator('#live-caption').isVisible(), true);
    assert.equal(await page.locator('#pin-captions').getAttribute('aria-pressed'), 'false');
    await page.locator('#transcribe-recording').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#include-live-caption').uncheck();
    await page.locator('[data-panel=meetings]').click();
    console.log('PASS live captions during recording and full transcript after stopping');
    await meetingPage(page, 'record');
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
    await meetingPage(page, 'record');
    await page.locator('#include-system').check();
    await page.locator('[data-panel=settings]').click();
    await page.locator('#include-live-caption').check();
    await page.locator('[data-panel=meetings]').click();
    await page.route('**/api/live-caption/feed/**', route => route.abort());
    await meetingPage(page, 'record');
    await page.locator('#record-meeting').click();
    await page.locator('#recording-bar').waitFor();
    await page.waitForFunction(() => document.querySelector('#live-caption-status').textContent.includes('ระบบยังอัดเสียงอยู่'));
    assert.equal(await page.locator('#recording-bar').isVisible(), true);
    await page.locator('#stop').click();
    await page.unroute('**/api/live-caption/feed/**');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#include-live-caption').uncheck();
    await page.locator('[data-panel=meetings]').click();
    await meetingPage(page, 'record');
    await page.locator('#save-tracks').waitFor();
    for (const [value, name] of [['1', 'microphone'], ['2', 'shared-audio']]) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-tracks').selectOption(value)]);
      assert.match(download.suggestedFilename(), new RegExp('^' + name + '\\.'));
      assert.ok((await fs.stat(await download.path())).size > 0);
    }
    console.log('PASS audio and both original tracks survive live caption failure');
    await meetingPage(page, 'record');
    await page.locator('#include-system').uncheck();
    await meetingPage(page, 'record');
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
      await meetingPage(page, 'import');
      await page.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.' + suffix));
      await meetingPage(page, 'import');
      await page.locator('#process-meeting').click();
      await waitStatus('ถอดเสียงเสร็จแล้ว');
      assert.deepEqual(await page.locator('#rows textarea').evaluateAll(rows => rows.map(row => row.value)), ['สวัสดีครับ', 'Hello']);
    }
    await meetingPage(page, 'import');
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
    await meetingPage(page, 'review');
    const timestamps = await page.locator('#rows button').allTextContents();
    await meetingPage(page, 'review');
    await page.locator('#review-meeting-words').click();
    await page.locator('#confirm-accept').click();
    await page.waitForFunction(() => [...document.querySelectorAll('#rows textarea')].at(-1).value === 'Sinwa');
    assert.deepEqual(await page.locator('#rows button').allTextContents(), timestamps);
    await page.locator('#undo-meeting-words').click();
    assert.equal(await page.locator('#rows textarea').last().inputValue(), 'Hello');
    await meetingPage(page, 'import');
    await page.locator('#expected-speakers').selectOption('');
    await meetingPage(page, 'review');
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
      assert.equal(input.template, 'brief');
      assert.equal(input.rows[0].text, 'แก้คำแล้ว');
      await route.fulfill({json: {items: [
        {kind: 'decision', text: 'แก้คำแล้ว', quote: 'แก้คำแล้ว', row: 1, start: 0},
      ], rejected: 1}});
    });
    await page.locator('#notes-tab').click();
    await page.locator('#summary-template').selectOption('brief');
    await page.locator('#summarize').click();
    await waitStatus('ตัดรายการที่ตรวจหลักฐานไม่ได้ 1 รายการ');
    assert.match(await page.locator('#summary').inputValue(), /มติ \[00:00:00\] แก้คำแล้ว/);
    await page.locator('#source-quotes summary').click();
    await page.locator('#summary-sources button').click();
    assert.equal(await page.locator('#rows textarea').first().evaluate(el => document.activeElement === el), true);
    await page.unroute('**/api/text');
    await page.locator('#notes-tab').focus();
    await page.keyboard.press('Home');
    assert.equal(await page.locator('#notes-tab').getAttribute('aria-selected'), 'true');
    const [summaryExport] = await Promise.all([
      page.waitForEvent('download'), page.locator('#export-summary').click(),
    ]);
    assert.match(summaryExport.suggestedFilename(), /-summary[.]txt$/);
    assert.match(await fs.readFile(await summaryExport.path(), 'utf8'), /แก้คำแล้ว/);
    console.log('PASS summary source links and plain text export');
    await page.locator('#save').click();
    await page.reload();
    await page.locator('[data-panel=meetings]').click();
    await meetingPage(page, 'home');
    await page.locator('#history-rows .note-link').first().click();
    await page.locator('#review').waitFor();
    assert.equal(await page.locator('#rows textarea').first().inputValue(), 'แก้คำแล้ว');
    assert.match(await page.locator('#summary').inputValue(), /แก้คำแล้ว/);
    await page.locator('#notes-tab').click();
    assert.equal(await page.locator('#summary-template').inputValue(), 'brief');
    await page.locator('#source-quotes summary').click();
    await page.locator('#summary-sources button').click();
    assert.equal(await page.locator('#rows textarea').first().evaluate(el => document.activeElement === el), true);
    await meetingPage(page, 'home');
    await page.locator('#library-options summary').click();
    const [backup] = await Promise.all([
      page.waitForEvent('download'), page.locator('#export-history').click(),
    ]);
    const archive = await fs.readFile(await backup.path(), 'utf8');
    assert.equal(JSON.parse(archive).version, 1);
    await deleteFirstMeeting(page);
    await meetingPage(page, 'home');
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
    await meetingPage(page, 'home');
    await page.locator('#history-rows .note-link').first().click();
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
    await meetingPage(page, 'import');
    await page.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.wav'));
    await meetingPage(page, 'import');
    await page.locator('#process-meeting').click();
    await page.waitForFunction(() => document.querySelector('#job-detail').textContent.includes('กำลังถอดเสียง'));
    await page.locator('#cancel-job').click();
    await waitStatus('ยกเลิกการถอดเสียงแล้ว');
    await page.locator('#cancel-job').waitFor({state:'hidden'});
    assert.equal(await page.locator('#job-detail').textContent(), '');
    assert.equal(await page.locator('#job-time').textContent(), '');
    await meetingPage(page, 'import');
    await page.locator('#meeting-file').setInputFiles({
      name:'bad.wav', mimeType:'audio/wav', buffer:Buffer.from('invalid audio')
    });
    await meetingPage(page, 'import');
    await page.locator('#process-meeting').click();
    await waitStatus('เปิดไฟล์เสียงไม่ได้');
    console.log('PASS cancellation and malformed audio feedback');
    await page.locator('[data-panel=settings]').click();
    await page.locator('#use-asr-cache').check();
    await page.locator('#vocabulary').fill('');
    await page.locator('[data-panel=meetings]').click();
    await meetingPage(page, 'import');
    await page.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.wav'));
    await meetingPage(page, 'import');
    await page.locator('#process-meeting').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    await meetingPage(page, 'import');
    await page.locator('#process-meeting').click();
    await waitStatus('นำบทถอดเดิมจากแคชในเครื่องมาใช้แล้ว');
    await page.locator('[data-panel=settings]').click();
    await page.waitForFunction(() => /บทถอดในแคช [1-9]/.test(document.querySelector('#asr-cache-stats').textContent));
    await page.locator('#clear-asr-cache').click();
    await waitStatus('ล้างแคชบทถอดแล้ว');
    assert.match(await page.locator('#asr-cache-stats').textContent(), /บทถอดในแคช 0 รายการ/);
    await page.locator('[data-panel=meetings]').click();
    await meetingPage(page, 'import');
    await page.locator('#process-meeting').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    console.log('PASS bundled Paxa test, missing add-on guidance, auto speakers, free model default, cache hit and clear');
    const result = await page.request.post(baseUrl + '/api/text', {data:{}});
    assert.equal(result.status(), 403);
    let detected = 'Google Meet';
    let meetingWindows = [];
    let endedMeetings = [];
    let windowsOutput = null;
    let fallback = '';
    let nativeRecording = {};
    let shortcutSettings;
    let automaticSummary;
    const desktopPage = await context.newPage();
    desktopPage.on('pageerror', error => errors.push(error.message));
    await desktopPage.addInitScript(() => {
      localStorage.setItem('sinwa-include-native-audio', '0');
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
      text:'', fallback, revision:0, vocabulary:'', message:'Ready', meetingApp:detected, meetingWindows, endedMeetings, loopbackAvailable: true,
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
        return route.fulfill({json:{items: [
          {kind:'discussion', start:0, row:1, text:'Review the draft', quote:'Review the draft'},
        ], rejected:0}});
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
    await desktopPage.waitForFunction(() => document.querySelector('#shortcut').textContent === 'Ctrl + Alt + D');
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
    await desktopPage.waitForFunction(() => document.querySelector('#connection-status').textContent.includes('พบโมเดลที่ติดตั้งแล้ว'));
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
    meetingWindows = [{id:'meet-1', app:'Google Meet', confirmed:false, endTrackable:true}];
    await desktopPage.waitForFunction(() => document.querySelector('#meeting-detected-label').textContent.includes('พบหน้าต่าง Google Meet'));
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), false);
    await desktopPage.locator('#auto-title-hints').check();
    await desktopPage.locator('#recording-bar').waitFor();
    assert.deepEqual(await desktopPage.evaluate(() => window.meetingInputs.at(-1)), {audio:{deviceId:{exact:'usb-mic'}}});
    assert.equal(await desktopPage.locator('body').getAttribute('data-phase'),'recording');
    await desktopPage.waitForTimeout(600);
    const inputCount = await desktopPage.evaluate(() => window.meetingInputs.length);
    meetingWindows = [{id:'meet:confirmed:1', app:'Google Meet', confirmed:true, replaces:'meet-1'}];
    await desktopPage.waitForFunction(() =>
      document.querySelector('#meeting-detected-label').textContent === 'เข้าร่วมสาย Google Meet แล้ว');
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), true);
    assert.equal(await desktopPage.evaluate(() => window.meetingInputs.length), inputCount);
    meetingWindows = [{id:'meet:confirmed:1', app:'Google Meet', confirmed:true}, {id:'zoom-1', app:'Zoom'}];
    await desktopPage.waitForFunction(() => document.querySelector('#meeting-detected-label').textContent.includes('พบหลายหน้าต่าง'));
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), true);
    meetingWindows = [];
    await desktopPage.waitForFunction(() => document.querySelector('#meeting-capture-warning').textContent.includes('อาจจบ'));
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), true);
    meetingWindows = [{id:'meet-1', app:'Google Meet', confirmed:false, endTrackable:true}, {id:'zoom-1', app:'Zoom'}];
    await desktopPage.waitForFunction(() => !document.querySelector('#meeting-capture-warning').textContent);
    endedMeetings = ['zoom-1', 'meet:confirmed:1'];
    await desktopPage.waitForResponse('**/api/desktop/state');
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), true);
    meetingWindows = [{id:'zoom-1', app:'Zoom'}];
    endedMeetings = ['meet-1'];
    await desktopPage.locator('#save-recording').waitFor();
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(),false);
    detected = 'Zoom';
    await desktopPage.locator('[data-panel=meetings]').click();
    await meetingPage(desktopPage, 'record');
    await desktopPage.locator('#recording-protection').waitFor();
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), false);
    await desktopPage.locator('[data-panel=settings]').click();
    await desktopPage.locator('#auto-summary').check();
    await desktopPage.locator('#auto-save-meeting').check();
    await desktopPage.locator('#summary-language-default').selectOption('en');
    assert.equal(await desktopPage.locator('#auto-transcribe').isChecked(), true);
    await desktopPage.locator('#provider').selectOption('openrouter');
    await desktopPage.route('**/api/desktop/loopback-start', route => route.fulfill({json:{id:'windows-test-clip'}}));
    await desktopPage.route('**/api/desktop/loopback-stop', route => route.fulfill({json:{available: true}}));
    let mixingRequest;
    await desktopPage.route('**/api/desktop/loopback-mix', route => {
      mixingRequest = route.request();
      return route.fulfill({contentType:'audio/webm', path:path.join(fixtures, 'meeting.webm')});
    });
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
    await meetingPage(desktopPage, 'record');
    await desktopPage.locator('#include-native-audio').check();
    await Promise.all([desktopPage.waitForEvent('download'), desktopPage.locator('#save-recording').click()]);
    meetingWindows = [{id:'meet-2', app:'Google Meet', confirmed:true}];
    await desktopPage.locator('#stop').waitFor();
    await desktopPage.waitForTimeout(600);
    meetingWindows = [];
    endedMeetings = ['meet-2'];
    await desktopPage.locator('#notes-tab').click();
    await desktopPage.locator('#summary').waitFor();
    assert.equal(mixingRequest.headers()['x-loopback-id'], 'windows-test-clip');
    assert.equal(windowsOutput, undefined);
    assert.ok(mixingRequest.postDataBuffer().length > 0);
    await desktopPage.waitForFunction(() =>
      JSON.parse(localStorage.getItem('sinwa-meetings') || '[]').some(meeting =>
        meeting.info?.app === 'Google Meet' && meeting.notes.summary.includes('Review the draft')));
    await meetingPage(desktopPage, 'home');
    await desktopPage.locator('#meeting-search').fill('Google Meet');
    assert.equal(await desktopPage.locator('#history-rows li').count(), 1);
    await meetingPage(desktopPage, 'home');
    await desktopPage.locator('#meeting-search').fill('missing meeting');
    assert.equal(await desktopPage.locator('#no-matching').isVisible(), true);
    await meetingPage(desktopPage, 'home');
    await desktopPage.locator('#meeting-search').clear();
    await meetingPage(desktopPage, 'record');
    const [windowsTrack] = await Promise.all([
      desktopPage.waitForEvent('download'), desktopPage.locator('#save-native-audio').click(),
    ]);
    assert.match(windowsTrack.suggestedFilename(), /windows-audio[.]wav$/);
    assert.equal(await desktopPage.locator('#save-tracks option[value="2"]').isDisabled(), true);
    const [microphoneTrack] = await Promise.all([
      desktopPage.waitForEvent('download'), desktopPage.locator('#save-tracks').selectOption('1'),
    ]);
    assert.match(microphoneTrack.suggestedFilename(), /^microphone[.](webm|m4a)$/);
    assert.equal(automaticSummary.provider, 'local');
    assert.equal(automaticSummary.model, 'typhoon:latest');
    assert.equal(automaticSummary.task, 'summary');
    assert.equal(automaticSummary.language, 'en');
    assert.equal(Object.hasOwn(automaticSummary, 'apiKey'), false);
    assert.equal(await desktopPage.locator('#save-recording').isVisible(), true);
    await desktopPage.locator('[data-panel=settings]').click();
    await desktopPage.locator('#provider').selectOption('local');
    await desktopPage.locator('[data-panel=meetings]').click();
    await meetingPage(desktopPage, 'review');
    await desktopPage.locator('#notes-tab').click();
    await desktopPage.locator('#summary-language').selectOption('th');
    await Promise.all([
      desktopPage.waitForResponse(response => response.url().endsWith('/api/text') &&
        response.request().postDataJSON().language === 'th'),
      desktopPage.locator('#summarize').click(),
    ]);
    assert.equal(automaticSummary.language, 'th');
    await desktopPage.locator('#transcript-tab').click();
    await desktopPage.locator('#meeting-translation-panel summary').click();
    await desktopPage.locator('#meeting-language').selectOption('th');
    await desktopPage.locator('#translate-meeting').click();
    await desktopPage.locator('#meeting-translation').waitFor();
    assert.equal(await desktopPage.locator('#meeting-translation').inputValue(), 'ตรวจร่างเอกสาร');
    await desktopPage.locator('#meeting-title').fill('Project planning');
    await desktopPage.locator('#save').click();
    await desktopPage.waitForFunction(() => document.querySelector('#status').textContent.includes('บันทึกการประชุมลงประวัติแล้ว'));
    await meetingPage(desktopPage, 'home');
    await desktopPage.locator('#meeting-search').fill('Project planning');
    assert.match(await desktopPage.locator('#history-rows li').first().textContent(), /Project planning/);
    await meetingPage(desktopPage, 'home');
    await desktopPage.locator('#history-rows .note-link').first().click();
    await desktopPage.locator('#transcript-tab').click();
    await desktopPage.locator('#player').waitFor();
    assert.equal(await desktopPage.locator('#meeting-translation').isVisible(), true);
    assert.equal(await desktopPage.locator('#meeting-translation').inputValue(), 'ตรวจร่างเอกสาร');
    assert.equal(await desktopPage.locator('#meeting-follow-up').count(), 0);
    assert.equal(await desktopPage.locator('#notes-tab').isVisible(), true);
    await desktopPage.route('**/api/desktop/clipboard-**', route => route.fulfill({json:{
      enabled: true, items:[{id:'clip-1', kind:'files', preview:'meeting.wav'}],
    }}));
    await desktopPage.locator('[data-panel=clips]').click();
    await desktopPage.getByText('meeting.wav', {exact:true}).waitFor();
    await desktopPage.locator('#search-clips').fill('unmatched text');
    assert.equal(await desktopPage.locator('#system-clip-list li').count(), 0);
    await desktopPage.locator('#search-clips').fill('');
    await desktopPage.locator('#system-clip-list li button').first().click();
    console.log('PASS multiple meeting candidates, Windows output handoff, clipboard controls and meeting notes');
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
    await desktopPage.locator('[data-panel=meetings]').click();
    await meetingPage(desktopPage, 'record');
    const beforeRetry = await desktopPage.evaluate(() => localStorage.getItem('sinwa-meetings'));
    await desktopPage.locator('#transcribe-recording').click();
    await desktopPage.locator('#confirm-cancel').click();
    assert.equal(await desktopPage.evaluate(() => localStorage.getItem('sinwa-meetings')), beforeRetry);
    await desktopPage.locator('#transcribe-recording').click();
    await desktopPage.locator('#confirm-accept').click();
    await desktopPage.locator('#review').waitFor();
    const replaced = await desktopPage.evaluate(() => JSON.parse(localStorage.getItem('sinwa-meetings'))[0]);
    assert.equal(replaced.id, JSON.parse(beforeRetry)[0].id);
    assert.equal(replaced.notes.summary, '');
    assert.equal(replaced.notes.translation, '');
    assert.equal(replaced.notes.personal, JSON.parse(beforeRetry)[0].notes.personal);
    await desktopPage.locator('[data-panel=settings]').click();
    await desktopPage.locator('#auto-meeting').uncheck();
    await desktopPage.locator('#auto-transcribe').uncheck();
    await desktopPage.locator('[data-panel=meetings]').click();
    await meetingPage(desktopPage, 'record');
    // Abort only the replacement transaction, after the microphone draft was committed.
    await desktopPage.evaluate(() => {
      const original = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function(key) {
        const request = original.call(this, key);
        if (this.name === 'drafts') {
          IDBObjectStore.prototype.delete = original;
          request.onsuccess = () => { window.mixAborted = true; this.transaction.abort(); };
        }
        return request;
      };
    });
    await desktopPage.locator('#record-meeting').click();
    await desktopPage.locator('#stop').waitFor();
    await desktopPage.waitForTimeout(600);
    await desktopPage.locator('#stop').click();
    await desktopPage.waitForFunction(() => window.mixAborted && !document.querySelector('#save-recording').disabled);
    await desktopPage.locator('#record-meeting').click();
    await desktopPage.locator('#recording-protection').waitFor();
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(), false);
    const [preserved] = await Promise.all([
      desktopPage.waitForEvent('download'), desktopPage.locator('#save-recording').click(),
    ]);
    assert.deepEqual(await fs.readFile(await preserved.path()), await fs.readFile(path.join(fixtures, 'meeting.webm')));
    console.log('PASS recording retry cancellation and recovery after failed Windows mixed draft write');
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
    let captionSent = false;
    await featurePage.route('**/api/live-caption/feed/**', route => {
      if (captionSent) return route.fulfill({json:{text:'', final:false, start:21}});
      captionSent = true;
      return route.fulfill({json:{
        text:'ข้อความประกอบการทดสอบ', final:true, start:20,
        speakerUpdates:[{start:20,status:'ready',rows:[{start:20,speaker:'SPEAKER_00',text:'ข้อความประกอบการทดสอบ'}]}],
      }});
    });
    await featurePage.route('**/api/live-caption/finish/**', route => route.fulfill({json:{
      text:'ข้อความช่วงท้าย', final:true, start:21, speakersPending:true,
    }}));
    await featurePage.route('**/api/live-caption/speakers/**', route => route.fulfill({json:{
      speakersPending:false, speakerUpdates:[
        {start:21,status:'ready',rows:[{start:21,speaker:'SPEAKER_01',text:'ข้อความช่วงท้าย'}]},
      ],
    }}));
    let releaseFirstTranslation;
    const firstTranslation = new Promise(resolve => { releaseFirstTranslation = resolve; });
    let markFirstTranslationRequested;
    const firstTranslationRequested = new Promise(resolve => { markFirstTranslationRequested = resolve; });
    const translationsRequested = [];
    await featurePage.route('**/api/live-translation', async route => {
      const {text, language, model} = route.request().postDataJSON();
      assert.equal(language, 'en');
      assert.equal(model, 'qwen:latest');
      assert.ok(['ข้อความประกอบการทดสอบ', 'ข้อความช่วงท้าย'].includes(text));
      translationsRequested.push(text);
      if (text === 'ข้อความประกอบการทดสอบ') {
        markFirstTranslationRequested();
        await firstTranslation;
      }
      return route.fulfill({json:{text:text === 'ข้อความช่วงท้าย' ? 'Final translated caption' : 'Example translated text'}});
    });
    await meetingPage(featurePage, 'record');
    await featurePage.locator('#include-system').uncheck();
    await featurePage.locator('#include-video').check();
    await featurePage.locator('[data-panel=settings]').click();
    await featurePage.locator('#include-live-caption').check();
    await featurePage.locator('#include-live-speakers').check();
    await featurePage.locator('#live-translation-language').selectOption('en');
    await featurePage.locator('[data-panel=meetings]').click();
    await meetingPage(featurePage, 'record');
    await featurePage.locator('#record-meeting').click();
    await featurePage.locator('#live-caption-lines [data-caption-start="20"]').first().waitFor();
    await firstTranslationRequested;
    assert.match(await featurePage.locator('#live-caption-lines').textContent(), /00:00:20.*SPEAKER_00/);
    await featurePage.locator('#stop').click();
    await featurePage.locator('#save-video').waitFor();
    await featurePage.locator('#live-caption-lines [data-caption-start="21"]').waitFor();
    assert.deepEqual(translationsRequested, ['ข้อความประกอบการทดสอบ']);
    releaseFirstTranslation();
    await featurePage.getByText('Example translated text', {exact:true}).waitFor();
    await featurePage.getByText('Final translated caption', {exact:true}).waitFor();
    await featurePage.locator('#live-caption-lines [data-caption-start="21"]').getByText(/SPEAKER_01/).waitFor();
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
    await meetingPage(featurePage, 'home');
    await featurePage.locator('#history-rows .note-link').first().click();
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
    await featurePage.locator('#clear-clips').click();
    await featurePage.locator('#confirm-accept').click();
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
    await meetingPage(recordingPage, 'record');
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
    await meetingPage(recoveredPage, 'home');
    await recoveredPage.locator('#history-rows li').waitFor();
    assert.ok(await recoveredPage.evaluate(() => JSON.parse(localStorage.getItem('sinwa-meetings'))[0].draftId));
    await recoveredPage.evaluate(async () => {
      const {draftRecording} = await import('/meeting-media.js');
      const unrelated = draftRecording('unrelated', 'audio/webm', 'unrelated.webm', () => {});
      unrelated.add(new Blob(['other audio'], {type: 'audio/webm'}));
      await unrelated.finish(false);
    });
    await deleteFirstMeeting(recoveredPage);
    await meetingPage(recoveredPage, 'home');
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
    await meetingPage(recoveredPage, 'home');
    await recoveredPage.locator('#history-rows .note-link').first().click();
    await recoveredPage.locator('#video-player').waitFor();
    assert.equal(await recoveredPage.locator('#rows textarea').first().inputValue(), 'Legacy entry');
    await deleteFirstMeeting(recoveredPage);
    await meetingPage(recoveredPage, 'home');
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
    await deleteFirstMeeting(recoveredPage);
    await recoveredPage.locator('#confirm-accept').click();
    await meetingPage(recoveredPage, 'home');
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
    await meetingPage(quotaPage, 'record');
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

    const macContext = await browser.newContext({permissions:['microphone']});
    const macPage = await macContext.newPage();
    macPage.on('pageerror', error => errors.push(error.message));
    await macPage.addInitScript(() => {
      localStorage.setItem('sinwa-asr-engine', 'gemma');
      localStorage.setItem('sinwa-auto-meeting', '1');
      localStorage.setItem('sinwa-auto-title-hints', '1');
      localStorage.setItem('sinwa-detect-meetings', '1');
      localStorage.setItem('sinwa-auto-transcribe', '0');
      window.MediaRecorder = class extends window.MediaRecorder {
        constructor(stream, options) { super(stream, {...options, mimeType:'audio/mp4'}); }
        get mimeType() { return ''; }
      };
    });
    await macPage.route('**/api/session', async route => {
      const response = await route.fetch();
      return route.fulfill({json:{...await response.json(), platform:'macos', speakerLabels:false, meetingObserver:true,
        asrInstallation:{python:'/Users/Test User/Sinwa/bin/python', unavailable:['gemma']}}});
    });
    await macPage.route('**/api/asr/addons', route => route.fulfill({json:{
      whisper:{folder:"/Users/Test User/O'Brian/asr/whisper", ready:false, missing:['model/model.bin']},
    }}));
    let macPrompts = 0;
    let macWindows = [{id:'teams-title', app:'Microsoft Teams', confirmed:false}];
    let macEnded = [];
    await macPage.route('**/api/meet/observe', route => route.fulfill({json:{
      meetingWindows:macWindows, endedMeetings:macEnded,
    }}));
    await macPage.route('**/api/meet/prompt', route => {
      if (route.request().postDataJSON().id === 'teams-title') macPrompts++;
      return route.fulfill({json:{}});
    });
    await Promise.all([macPage.waitForResponse('**/api/meet/prompt'), macPage.goto(baseUrl)]);
    await macPage.waitForResponse('**/api/meet/observe');
    assert.equal(macPrompts, 1);
    assert.equal(await macPage.locator('#recording-bar').isVisible(), false);
    console.log('PASS macOS Teams title alone only prompts despite automatic recording preferences');
    await macPage.locator('[data-panel=settings]').click();
    await macPage.locator('#asr-engine option[value=gemma]').waitFor({state:'detached'});
    assert.equal(await macPage.locator('#asr-engine option[value=gemma]').count(), 0);
    assert.equal(await macPage.locator('#asr-engine').inputValue(), 'paxa');
    await macPage.locator('#asr-engine').selectOption('whisper');
    const installCommand = macPage.locator('#asr-instructions li:first-child code');
    await installCommand.waitFor();
    assert.match(await installCommand.textContent(), /'\/Users\/Test User\/Sinwa\/bin\/python' -m pip/);
    assert.ok((await installCommand.textContent()).includes(`O'"'"'Brian`));
    await macPage.locator('#auto-meeting').uncheck();
    assert.equal(await macPage.locator('#auto-stop-meeting').isChecked(), true);
    macWindows = [{id:'mac-meet-1', app:'Google Meet', confirmed:true}];
    await macPage.waitForFunction(() => document.querySelector('#meeting-detected-label').textContent.includes('Joined'));
    await macPage.locator('[data-panel=meetings]').click();
    await meetingPage(macPage, 'record');
    await macPage.locator('#record-meeting').click();
    await macPage.locator('#stop').waitFor();
    await macPage.waitForTimeout(600);
    await macPage.locator('#pause-meeting').click();
    await macPage.locator('[data-panel=settings]').click();
    await macPage.locator('#auto-stop-meeting').uncheck();
    macWindows = [];
    macEnded = ['mac-meet-1'];
    await macPage.waitForResponse('**/api/meet/observe');
    assert.equal(await macPage.locator('#recording-bar').isVisible(), true);
    await macPage.locator('#auto-stop-meeting').check();
    await macPage.locator('[data-panel=meetings]').click();
    await macPage.locator('#save-recording').waitFor();
    assert.equal(await macPage.locator('#recording-bar').isVisible(), false);
    await meetingPage(macPage, 'record');
    const [mp4Audio] = await Promise.all([
      macPage.waitForEvent('download'), macPage.locator('#save-recording').click(),
    ]);
    assert.match(mp4Audio.suggestedFilename(), /\.m4a$/);
    assert.equal((await fs.readFile(await mp4Audio.path())).subarray(4, 8).toString(), 'ftyp');
    const draft = await macPage.evaluate(async () => (await (await import('/meeting-media.js')).listDrafts())[0]);
    assert.equal(draft.name, mp4Audio.suggestedFilename());
    assert.match(draft.type, /^audio\/mp4/);
    await macContext.close();
    console.log('PASS manual meeting auto-stop while paused, opt-out, and macOS MP4 download and recovery');

    const chineseContext = await browser.newContext({permissions:['microphone', 'clipboard-read', 'clipboard-write'],
      viewport:{width:1170,height:850}});
    const chinesePage = await chineseContext.newPage();
    chinesePage.on('pageerror', error => errors.push(error.message));
    await chinesePage.addInitScript(() => {
      localStorage.setItem('sinwa-provider', 'local');
      localStorage.setItem('sinwa-model-local', 'qwen:latest');
    });
    const recognitionHeaders = [];
    const original = '张伟确认周五交付，金额为1500元。';
    const traditional = '張偉確認週五交付，金額為1500元。';
    let whisperReady = false;
    await chinesePage.route('**/api/asr/addons', route => route.fulfill({json:{whisper:{ready:whisperReady}}}));
    await chinesePage.route('**/api/transcribe', route => {
      const headers = route.request().headers();
      recognitionHeaders.push(headers);
      return route.fulfill({json:{language:'zh', text:original, rows:[
        {start:1.25,end:4,speaker:'SPEAKER_00',text:original},
      ]}});
    });
    await chinesePage.route('**/api/text', route => {
      const payload = route.request().postDataJSON();
      if (payload.task === 'summary') {
        assert.equal(payload.language, 'zh-Hans');
        assert.equal(payload.rows[0].text, original);
        return route.fulfill({json:{items:[{kind:'decision',start:1.25,row:1,text:'周五交付',quote:'张伟确认周五交付'}], rejected:0}});
      }
      assert.equal(payload.task, 'zh-Hant');
      assert.ok(payload.text.includes(original));
      return route.fulfill({json:{text:traditional}});
    });
    await chinesePage.goto(baseUrl);
    await chinesePage.locator('#interface-language').selectOption('zh-Hans');
    assert.equal(await chinesePage.getByRole('heading', {name: 'Don’t Type. 开口就好。'}).isVisible(), true);
    await chinesePage.locator('#dictation-mode').selectOption('toggle');
    await chinesePage.locator('#dictation-input').selectOption('zh');
    await chinesePage.locator('#mic').click();
    await chinesePage.waitForFunction(() => /安装 Whisper Small/.test(document.querySelector('#status').textContent));
    assert.equal(recognitionHeaders.length, 0);
    whisperReady = true;
    await chinesePage.locator('#mic').click();
    await chinesePage.locator('#stop').waitFor();
    await chinesePage.waitForTimeout(600);
    await chinesePage.locator('#stop').click();
    await chinesePage.waitForFunction(text => document.querySelector('#dictated').value === text, original);
    assert.equal(recognitionHeaders[0]['x-asr-engine'], 'whisper');
    assert.equal(recognitionHeaders[0]['x-asr-language'], 'zh');
    await chinesePage.locator('#copy').click();
    assert.equal(await chinesePage.evaluate(() => navigator.clipboard.readText()), original);
    await chinesePage.locator('[data-panel=meetings]').click();
    assert.equal(await chinesePage.locator('#meeting-home h1').textContent(), '会议笔记');
    await meetingPage(chinesePage, 'import');
    await chinesePage.locator('#meeting-input').selectOption('zh');
    await meetingPage(chinesePage, 'import');
    await chinesePage.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.wav'));
    await meetingPage(chinesePage, 'import');
    await chinesePage.locator('#process-meeting').click();
    await chinesePage.locator('#review').waitFor();
    assert.equal(recognitionHeaders[1]['x-meeting'], '1');
    assert.equal(recognitionHeaders[1]['x-asr-engine'], 'whisper');
    assert.equal(recognitionHeaders[1]['x-asr-language'], 'zh');
    if (!await chinesePage.locator('#meeting-language').isVisible()) await chinesePage.locator('#meeting-translation-panel summary').click();
    await chinesePage.locator('#meeting-language').selectOption('zh-Hant');
    await chinesePage.locator('#translate-meeting').click();
    await chinesePage.locator('#meeting-translation').waitFor();
    await chinesePage.locator('#notes-tab').click();
    await meetingPage(chinesePage, 'review');
    await chinesePage.locator('#summary-language').selectOption('zh-Hans');
    await chinesePage.locator('#summarize').click();
    await chinesePage.locator('#summary').waitFor();
    assert.match(await chinesePage.locator('#summary-sources').textContent(), /张伟确认周五交付/);
    await chinesePage.locator('#personal-notes').fill('私密笔记');
    await chinesePage.locator('#save').click();
    await chinesePage.locator('[data-panel=settings]').click();
    await chinesePage.locator('#auto-save-meeting').uncheck();
    await chinesePage.locator('[data-panel=meetings]').click();
    await meetingPage(chinesePage, 'import');
    const originalHistory = await chinesePage.evaluate(() => localStorage.getItem('sinwa-meetings'));
    await chinesePage.locator('#process-meeting').click();
    await chinesePage.locator('#confirm-cancel').click();
    await chinesePage.locator('#meeting-import-list button').waitFor();
    assert.equal(recognitionHeaders.length, 2);
    assert.equal(await chinesePage.evaluate(() => localStorage.getItem('sinwa-meetings')), originalHistory);
    console.log('PASS cancelling a repeat import preserves the saved summary and translation with history off');
    await meetingPage(chinesePage, 'home');
    await chinesePage.locator('#saved-card').waitFor();
    await chinesePage.reload();
    await chinesePage.locator('[data-panel=meetings]').click();
    await meetingPage(chinesePage, 'home');
    await chinesePage.locator('#history-rows .note-link').first().click();
    await chinesePage.locator('#review').waitFor();
    assert.equal(await chinesePage.locator('#rows textarea').inputValue(), original);
    assert.equal(await chinesePage.locator('#rows input').inputValue(), 'SPEAKER_00');
    assert.equal(await chinesePage.locator('#rows button').textContent(), '00:00:01');
    assert.equal(await chinesePage.locator('#meeting-translation').inputValue(), traditional);
    assert.equal(await chinesePage.locator('#meeting-translation').getAttribute('lang'), 'zh-Hant');
    assert.equal(await chinesePage.locator('#summary').getAttribute('lang'), 'zh-Hans');
    assert.equal(await chinesePage.locator('#summary-language').inputValue(), 'zh-Hans');
    await chinesePage.locator('#format').selectOption('srt');
    const [chineseExport] = await Promise.all([
      chinesePage.waitForEvent('download'), chinesePage.locator('#export').click(),
    ]);
    assert.match(await fs.readFile(await chineseExport.path(), 'utf8'), /00:00:01,250 --> 00:00:04,000\nSPEAKER_00: 张伟/);
    await chinesePage.setViewportSize({width:390,height:850});
    assert.ok(await chinesePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await meetingPage(chinesePage, 'import');
    await chinesePage.locator('#meeting-input').selectOption('auto');
    await meetingPage(chinesePage, 'import');
    await chinesePage.locator('#meeting-file').setInputFiles(path.join(fixtures, 'test.wav'));
    const [autoRequest] = await Promise.all([
      chinesePage.waitForRequest('**/api/transcribe'), chinesePage.locator('#process-meeting').click(),
    ]);
    assert.equal(autoRequest.headers()['x-asr-engine'], 'whisper');
    assert.equal(autoRequest.headers()['x-asr-language'], undefined);
    await chineseContext.close();
    console.log('PASS Mandarin dictation, Chinese meeting translation and summary, saved history, and SRT');

    const appearanceContext = await browser.newContext({viewport:{width:390,height:850}, colorScheme:'dark'});
    const appearancePage = await appearanceContext.newPage();
    appearancePage.on('pageerror', error => errors.push(error.message));
    await appearancePage.goto(baseUrl);
    await appearancePage.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'dark');
    assert.ok(await appearancePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await appearancePage.locator('[data-panel=settings]').click();
    assert.equal(await appearancePage.locator('#theme-mode').inputValue(), 'system');
    await appearancePage.locator('#theme-mode').selectOption('light');
    assert.equal(await appearancePage.locator('html').getAttribute('data-theme'), 'light');
    await appearancePage.locator('#primary-color').fill('#fff1bd');
    assert.equal(await appearancePage.locator('#primary-value').textContent(), '#FFF1BD');
    await appearancePage.locator('#theme-mode').selectOption('dark');
    await appearancePage.emulateMedia({colorScheme:'light'});
    assert.equal(await appearancePage.locator('html').getAttribute('data-theme'), 'dark');
    await appearancePage.reload();
    await appearancePage.locator('[data-panel=settings]').click();
    assert.equal(await appearancePage.locator('#primary-color').inputValue(), '#fff1bd');
    assert.equal(await appearancePage.locator('#theme-mode').inputValue(), 'dark');
    await appearancePage.locator('#theme-mode').selectOption('system');
    assert.equal(await appearancePage.locator('html').getAttribute('data-theme'), 'light');
    await appearancePage.emulateMedia({colorScheme:'dark'});
    await appearancePage.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await appearancePage.locator('#reset-color').click();
    assert.equal(await appearancePage.locator('#primary-color').inputValue(), '#195538');
    assert.ok(await appearancePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await appearancePage.locator('#interface-language').selectOption('zh-Hans');
    assert.match(await appearancePage.locator('#active-asr-engine').textContent(), /当前文件转录引擎/);
    await appearancePage.locator('#interface-language').selectOption('en');
    assert.match(await appearancePage.locator('#active-asr-engine').textContent(), /Active file engine/);
    assert.equal(await appearancePage.locator('[data-site-page=licenses]').getAttribute('href'),
      'https://codecoo.github.io/sinwa-dtype/about.html#licenses');
    console.log('PASS System/Light/Dark, custom color and reset, narrow Settings and About links');

    const appearanceProvider = appearancePage.locator('#provider');
    await appearanceProvider.selectOption('openai');
    await appearancePage.locator('#provider-key').fill('fake-retained-openai');
    await appearancePage.locator('#save-provider-key').click();
    await appearancePage.locator('#forget-provider-key').waitFor();
    assert.equal(await appearancePage.locator('#provider-key').inputValue(), '');
    await appearanceProvider.selectOption('openrouter');
    assert.equal(await appearancePage.locator('#forget-provider-key').isVisible(), false);
    await appearancePage.reload();
    await appearancePage.locator('[data-panel=settings]').click();
    await appearanceProvider.selectOption('openai');
    await appearancePage.locator('#forget-provider-key').waitFor();
    assert.equal(await appearancePage.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage]).includes('fake-retained-openai')), false);
    await appearancePage.locator('#manual-model summary').click();
    const appearanceModel = appearancePage.locator('#model');
    await appearanceModel.fill('model-a');
    let releaseCheck;
    let markCheck;
    const checkReleased = new Promise(resolve => { releaseCheck = resolve; });
    const checkSeen = new Promise(resolve => { markCheck = resolve; });
    await appearancePage.route('**/api/connection', async route => {
      assert.equal(route.request().postDataJSON().model, 'model-a');
      markCheck();
      await checkReleased;
      await route.fulfill({json:{verified:'model'}});
    });
    await appearancePage.locator('#test-provider').click();
    await checkSeen;
    await appearanceModel.fill('model-b');
    const checkResponse = appearancePage.waitForResponse('**/api/connection');
    releaseCheck();
    await checkResponse;
    await appearancePage.waitForFunction(() => document.querySelector('#connection-status').textContent === '');
    await appearancePage.locator('#forget-provider-key').click();
    await appearancePage.locator('#forget-provider-key').waitFor({state:'hidden'});
    await appearanceContext.close();
    console.log('PASS per-provider session key, reload, forget and stale connection result');

    const credentialPage = await browser.newPage();
    credentialPage.on('pageerror', error => errors.push(error.message));
    let statusReads = 0;
    await credentialPage.route('**/api/provider-keys', route => route.fulfill({json: ++statusReads === 1 ?
      {configured:['openrouter'], remembered:['openrouter'], canRemember:true, unavailable:['openai']} :
      {configured:['openai', 'openrouter'], remembered:['openai', 'openrouter'], canRemember:true}}));
    await credentialPage.route('**/api/models', route => {
      assert.deepEqual(route.request().postDataJSON(), {provider:'openai', apiKey:''});
      return route.fulfill({json:{models:[{id:'fixture-model', name:'Fixture model'}]}});
    });
    await credentialPage.goto(baseUrl);
    await credentialPage.locator('[data-panel=settings]').click();
    await credentialPage.waitForFunction(() => document.querySelector('#credential-status').textContent.includes('Key saved'));
    await credentialPage.locator('#provider').selectOption('openai');
    assert.match(await credentialPage.locator('#credential-status').textContent(), /temporarily unavailable/);
    await credentialPage.locator('#refresh-models').click();
    await credentialPage.locator('#model-choices option[value="fixture-model"]').waitFor({state:'attached'});
    assert.equal(await credentialPage.locator('#provider-key').inputValue(), '');
    assert.equal(statusReads, 2);
    await credentialPage.close();
    console.log('PASS locked credential is retried without asking for an already saved key');

    const queueContext = await browser.newContext({permissions:['microphone']});
    const queuePage = await queueContext.newPage();
    queuePage.on('pageerror', error => errors.push(error.message));
    await queuePage.goto(baseUrl);
    await queuePage.locator('[data-panel=meetings]').click();
    const wav = [...await fs.readFile(path.join(fixtures, 'test.wav'))];
    await meetingPage(queuePage, 'import');
    await queuePage.locator('#meeting-drop').evaluate((target, bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], 'valid-one.wav', {type:'audio/wav'}));
      transfer.items.add(new File(['broken'], 'broken.wav', {type:'audio/wav'}));
      transfer.items.add(new File([new Uint8Array(bytes)], 'valid-two.wav', {type:'audio/wav'}));
      transfer.items.add(new File([], 'empty.wav', {type:'audio/wav'}));
      target.dispatchEvent(new DragEvent('drop', {dataTransfer:transfer, bubbles:true, cancelable:true}));
    }, wav);
    assert.equal(await queuePage.locator('#meeting-import-list li').count(), 4);
    await meetingPage(queuePage, 'import');
    await queuePage.locator('#process-meeting').click();
    await queuePage.getByText('2 of 4 files transcribed', {exact:true}).waitFor();
    assert.equal(await queuePage.locator('#history-rows li').count(), 2);
    const failedImport = queuePage.locator('#meeting-import-list li').filter({hasText:'broken.wav'});
    assert.match(await failedImport.textContent(), /Transcription failed/);
    assert.match(await queuePage.locator('#meeting-import-list li').last().textContent(), /file is empty/);
    const retry = failedImport.getByRole('button', {name:'Retry'});
    await Promise.all([queuePage.waitForResponse(response => response.url().endsWith('/api/transcribe') &&
      response.status() === 400), retry.click()]);
    await retry.waitFor();
    assert.equal(await queuePage.locator('#history-rows li').count(), 2);
    console.log('PASS dropped batch, valid files survive failures, empty input skipped and retry isolated');
    await meetingPage(queuePage, 'home');
    assert.equal(await queuePage.locator('#history-rows .unread-note').count(), 2);
    await queuePage.locator('#history-rows .note-link').first().click();
    await queuePage.locator('#review').waitFor();
    await meetingPage(queuePage, 'home');
    assert.equal(await queuePage.locator('#history-rows .unread-note').count(), 1);
    await queuePage.locator('#library-options summary').click();
    await queuePage.locator('#mark-meetings-read').click();
    assert.equal(await queuePage.locator('#history-rows .unread-note').count(), 0);
    assert.equal(await queuePage.locator('#history-rows li').count(), 2);
    await queuePage.evaluate(() => {
      const key = 'sinwa-meetings';
      const items = JSON.parse(localStorage.getItem(key));
      items[0].state = 'working'; // Old or interrupted persistent marker.
      items[1].info.created = Number.MAX_SAFE_INTEGER; // Out of the Date range.
      localStorage.setItem(key, JSON.stringify([...items, null]));
    });
    await queuePage.reload();
    await queuePage.locator('[data-panel=meetings]').click();
    await queuePage.locator('#history-rows li').first().waitFor();
    assert.equal(await queuePage.locator('#history-rows li[data-state=ready]').count(), 2);
    assert.equal(await queuePage.locator('#history-rows [data-state=working]').count(), 0);
    assert.equal(await queuePage.locator('#history-rows').getAttribute('aria-busy'), 'false');
    console.log('PASS meeting New clears on open or mark all, survives reload, and stale Processing renders ready');


    await meetingPage(queuePage, 'record');
    await queuePage.locator('#meeting-settings-link').click();
    await queuePage.locator('#auto-transcribe').uncheck();
    await queuePage.locator('[data-panel=meetings]').click();
    await meetingPage(queuePage, 'record');
    await queuePage.locator('#record-meeting').click();
    await queuePage.locator('#pause-meeting').waitFor();
    await queuePage.waitForTimeout(600);
    await queuePage.locator('#pause-meeting').click();
    await queuePage.locator('body[data-phase=paused]').waitFor();
    await queuePage.waitForTimeout(300);
    const pausedAt = await queuePage.locator('#elapsed').textContent();
    await queuePage.waitForTimeout(1100);
    assert.equal(await queuePage.locator('#elapsed').textContent(), pausedAt);
    await queuePage.locator('#pause-meeting').click();
    await queuePage.locator('body[data-phase=recording]').waitFor();
    await queuePage.waitForTimeout(650);
    await queuePage.locator('#stop').click();
    const [pausedRecording] = await Promise.all([
      queuePage.waitForEvent('download'), queuePage.locator('#save-recording').click(),
    ]);
    assert.ok((await fs.stat(await pausedRecording.path())).size > 0);
    let releaseCancelledResponse;
    const cancelledResponse = new Promise(resolve => { releaseCancelledResponse = resolve; });
    await queuePage.route('**/api/transcribe', async route => {
      await cancelledResponse;
      await route.abort().catch(() => {});
    });
    await queuePage.route('**/api/progress/*', route => route.fulfill({json:{stage:'transcribing', seconds:2}}));
    await queuePage.route('**/api/cancel/*', route => route.fulfill({json:{}}));
    await queuePage.locator('#transcribe-recording').click();
    await queuePage.waitForFunction(() => document.querySelector('#job-time').textContent === '2s');
    await queuePage.locator('#cancel-job').click();
    await queuePage.locator('#cancel-job').waitFor({state:'hidden'});
    releaseCancelledResponse();
    await queuePage.unroute('**/api/transcribe');
    await queuePage.unroute('**/api/progress/*');
    await queuePage.unroute('**/api/cancel/*');
    assert.equal(await queuePage.locator('#job-detail').textContent(), '');
    assert.equal(await queuePage.locator('#job-time').textContent(), '');
    await meetingPage(queuePage, 'home');
    assert.equal(await queuePage.locator('#history-rows [data-state=working], #history-rows [data-state=failed]').count(), 0);
    assert.equal(await queuePage.locator('#history-rows [data-state=recorded]').count(), 1);
    await meetingPage(queuePage, 'record');
    await queuePage.locator('#transcribe-recording').click();
    await queuePage.waitForFunction(() => document.querySelector('#status').textContent.includes('Transcription complete'));
    console.log('PASS cancelling a saved recording clears Processing and timing, retains the draft and permits retry');
    await queueContext.close();
    console.log('PASS microphone pause freezes the clock, resumes, exports and decodes through FFmpeg');

    assert.deepEqual(errors, []);
    console.log('PASS session guard and no browser errors');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
