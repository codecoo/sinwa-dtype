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
    assert.equal(await page.title(), 'Sinwa Dtype');
    await page.keyboard.press('Alt+Shift+D');
    await page.locator('#recording-bar').waitFor();
    await page.waitForTimeout(450);
    await page.locator('#stop').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    assert.equal(await page.locator('#dictated').inputValue(), 'สวัสดีครับ Hello');
    await page.locator('#copy').click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'สวัสดีครับ Hello');
    await page.locator('#mic').click();
    await page.locator('#discard').click();
    await waitStatus('ยกเลิกการอัดเสียงแล้ว');
    console.log('PASS fake microphone, shortcut, stop, copy, discard');
    await page.locator('[data-panel=meetings]').click();
    await page.locator('#record-meeting').click();
    await page.locator('#recording-bar').waitFor();
    await page.waitForTimeout(550);
    await page.locator('#stop').click();
    await page.locator('#save-recording').waitFor();
    await page.locator('#process-meeting').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    console.log('PASS recorded meeting can be transcribed');
    await page.evaluate(() => {
      navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({audio: true});
    });
    await page.locator('#include-system').check();
    await page.locator('#record-meeting').click();
    await page.locator('#recording-bar').waitFor();
    await page.waitForTimeout(800);
    await page.locator('#stop').click();
    await page.locator('#save-tracks').waitFor();
    for (const [value, name] of [['1', 'microphone'], ['2', 'shared-audio']]) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-tracks').selectOption(value)]);
      assert.match(download.suggestedFilename(), new RegExp('^' + name + '\\.'));
      assert.ok((await fs.stat(await download.path())).size > 0);
    }
    console.log('PASS mixed meeting recording exports both original audio tracks');
    await page.locator('#include-system').uncheck();
    await page.locator('#record-meeting').click();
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
      assert.equal(await page.locator('#rows textarea').inputValue(), 'สวัสดีครับ Hello');
    }
    await page.locator('#separate').check();
    await page.locator('#process-meeting').click();
    await waitStatus('ถอดเสียงเสร็จแล้ว');
    assert.deepEqual(await page.locator('#rows input').evaluateAll(fields => fields.map(field => field.value)),
      ['SPEAKER_00', 'SPEAKER_01']);
    await page.locator('#separate').uncheck();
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
    console.log('PASS summary source link focuses the referenced transcript row');
    await page.locator('#save').click();
    await page.reload();
    await page.locator('[data-panel=meetings]').click();
    await page.locator('#open-saved').click();
    assert.equal(await page.locator('#rows textarea').first().inputValue(), 'แก้คำแล้ว');
    const [backup] = await Promise.all([
      page.waitForEvent('download'), page.locator('#export-history').click(),
    ]);
    const archive = await fs.readFile(await backup.path(), 'utf8');
    assert.equal(JSON.parse(archive).version, 1);
    await page.locator('#delete-saved').click();
    assert.equal(await page.locator('#saved-card').isVisible(), false);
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
    const result = await page.request.post(baseUrl + '/api/text', {data:{}});
    assert.equal(result.status(), 403);
    let detected = 'Google Meet';
    let fallback = '';
    const desktopPage = await context.newPage();
    await desktopPage.route('**/api/session', route => route.fulfill({json:{
      token:'test', desktop:true, browserASR:false,
    }}));
    await desktopPage.route('**/api/desktop/state', route => route.fulfill({json:{
      hotkey:'D', active:false, devices:[['System default', null]], device:'System default',
      text:'', fallback, revision:0, vocabulary:'', message:'Ready', meetingApp:detected,
    }}));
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
    await desktopPage.locator('[data-panel=settings]').click();
    await desktopPage.locator('#meeting-automation').waitFor();
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(),false);
    await desktopPage.locator('#model-choices option[value="typhoon:latest"]').waitFor({state:'attached'});
    await desktopPage.locator('#model-filter').fill('Typhoon');
    assert.equal(await desktopPage.locator('#model-choices option').count(), 2);
    await desktopPage.locator('#model-choices').selectOption('typhoon:latest');
    assert.equal(await desktopPage.locator('#model').inputValue(),'typhoon:latest');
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
    await desktopPage.locator('#auto-meeting').check();
    await desktopPage.locator('#recording-bar').waitFor();
    assert.equal(await desktopPage.locator('body').getAttribute('data-phase'),'recording');
    await desktopPage.waitForTimeout(600);
    detected = '';
    await desktopPage.locator('#save-recording').waitFor();
    assert.equal(await desktopPage.locator('#recording-bar').isVisible(),false);
    await desktopPage.goto(baseUrl + '/?view=browser');
    await desktopPage.locator('[data-panel=settings]').click();
    assert.equal(await desktopPage.locator('#meeting-automation').isVisible(),false);
    assert.equal(await desktopPage.locator('#separate').isEnabled(),true);
    await desktopPage.close();
    console.log('PASS meeting detection, provider list/filter, per-provider selection, shortcut fallback and responsive settings');
    assert.deepEqual(errors, []);
    console.log('PASS session guard and no browser errors');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
