// Run against a local Sinwa server. Desktop signals, ASR and the summary provider are deterministic fixtures.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function run() {
  const url = process.env.SINWA_URL || 'http://127.0.0.1:8766';
  const evidence = process.env.SINWA_MEETING_EVIDENCE;
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,
    args:['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-sandbox']});
  try {
    const ctx = await browser.newContext({viewport:{width:1240,height:920}, permissions:['microphone']});
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const snap = async name => {
      if (!evidence) return;
      await fs.mkdir(evidence, {recursive:true});
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({path:path.join(evidence, name + '.jpg'), type:'jpeg', quality:82, fullPage:true});
    };
    let windows = [], start = '', nativePrompt = false, renderer = 'qt';
    const prompted = [];
    const rows = [
      {speaker:'เมย์',start:0,end:5.4,text:'วันนี้เรามาตกลงวันทดสอบแอปกับทีมขายกันค่ะ'},
      {speaker:'นนท์',start:5.4,end:12,text:'ผมจะส่งคู่มือให้ทีมขายภายในวันพฤหัสบดี'},
      {speaker:'เมย์',start:12,end:18,text:'ตกลงค่ะ เราจะทดสอบร่วมกันเช้าวันศุกร์'},
    ];
    const title = 'เตรียมทดสอบแอปกับทีมขาย';
    const summary = {items:[{kind:'decision',row:3,start:12,quote:'เราจะทดสอบร่วมกันเช้าวันศุกร์',text:'ทดสอบแอปร่วมกับทีมขายเช้าวันศุกร์'},
      {kind:'action',row:2,start:5.4,quote:'ส่งคู่มือให้ทีมขายภายในวันพฤหัสบดี',text:'นนท์ส่งคู่มือให้ทีมขายภายในวันพฤหัสบดี'}]};
    await page.addInitScript(() => {
      if (!localStorage.getItem('journey-profile')) {
        localStorage.setItem('journey-profile','1');
        localStorage.setItem('sinwa-interface-language','th');
        localStorage.setItem('sinwa-model-local','fixture-model');
        localStorage.setItem('sinwa-provider','local');
        localStorage.setItem('sinwa-include-native-audio','0');
        localStorage.setItem('sinwa-meetings', JSON.stringify([{id:'legacy',name:'ประชุมแผนงานประจำสัปดาห์',
          rows:[{start:0,end:25,speaker:'เมย์',text:'ทบทวนแผนงานประจำสัปดาห์'}], info:{app:'Microsoft Teams',created:Date.now()-86400000}}]));
      }
    });
    await page.route('**/api/session', async route => {
      const res = await route.fetch(); await route.fulfill({json:{...await res.json(),desktop:true}});
    });
    await page.route('**/api/desktop/state', route => {
      const command = start; start = '';
      return route.fulfill({json:{meetingWindows:windows, meetingPopup:nativePrompt, startMeeting:command,
        hotkey:'D', active:false, devices:[['System default',null]], device:'System default', text:'', revision:0,
        vocabulary:'', message:'Ready', loopbackAvailable:true, renderer}});
    });
    await page.route('**/api/desktop/settings', route => route.fulfill({json:{}}));
    await page.route('**/api/desktop/meeting-prompt', route => {
      prompted.push(route.request().postDataJSON().id); return route.fulfill({json:{}});
    });
    let release, fail = true, failedImport = false, submissions = 0;
    await page.route('**/api/transcribe', async route => {
      ++submissions;
      assert.ok(route.request().postDataBuffer().length);
      assert.equal(route.request().headers()['x-meeting'], '1');
      if (submissions === 1) await new Promise(resolve => { release = resolve; });
      if (!failedImport && route.request().postDataBuffer().toString() === 'fixture-retry') {
        failedImport = true;
        return route.fulfill({status:503,json:{error:'Speech model unavailable'}});
      }
      if (fail) return route.fulfill({status:503,json:{error:'Speech model unavailable'}});
      return route.fulfill({json:{audioSeconds:18,language:'th',text:rows.map(row=>row.text).join(' '),rows}});
    });
    await page.route('**/api/text', route => {
      const data = route.request().postDataJSON();
      assert.equal(data.task,'summary'); assert.equal(data.provider,'local');
      assert.equal(data.rows.length,3);
      return route.fulfill({json:summary});
    });
    const click = id => page.locator('#' + id).click();
    const home = async () => { if (await page.locator('#meeting-back').isVisible()) await click('meeting-back'); };
    const record = () => page.locator('body[data-phase=recording]').waitFor();
    await page.goto(url);
    await page.locator('[data-panel=meetings]').click();
    await snap('01-library');
    await page.locator('[data-panel=settings]').click();
    const settings = page.locator('#meeting-settings');
    await settings.scrollIntoViewIfNeeded();
    if (evidence) await settings.screenshot({path:path.join(evidence,'20-settings.jpg'),quality:85});
    assert.equal(await page.locator('#detect-meetings').isChecked(),true);
    assert.equal(await page.locator('#auto-meeting').isChecked(),false);
    await page.locator('[data-panel=meetings]').click();
    await click('new-meeting'); await snap('02-sources');
    const sources = () => page.locator('.capture-options input').evaluateAll(inputs => inputs.map(el=>el.checked));
    for (const id of ['include-system', 'include-native-audio', 'include-video']) {
      const input = page.locator('#' + id);
      assert.equal(await input.isEnabled(), true);
      assert.ok((await input.locator('..').boundingBox()).height >= 44);
      await input.click();
      assert.equal(await input.isChecked(), true);
      await page.locator('#' + id + ' + span').click();
      assert.equal(await input.isChecked(), false);
      await input.focus();
      await page.keyboard.press('Space');
      assert.equal(await input.isChecked(), true);
      await page.keyboard.press('Space');
    }
    await click('include-system'); await click('include-video');
    await page.waitForTimeout(1750);
    assert.deepEqual(await sources(), [true, false, true]);
    await snap('22-shared');
    await page.evaluate(() => {
      navigator.mediaDevices.getDisplayMedia = async () => {
        const stream = document.createElement('canvas').captureStream();
        window.testVideoTrack = stream.getVideoTracks()[0];
        return stream;
      };
    });
    await click('record-meeting');
    await page.waitForFunction(() => window.testVideoTrack?.readyState === 'ended');
    assert.match(await page.locator('#meeting-capture-warning').innerText(), /ไม่ได้รับเสียงที่แชร์/);
    assert.equal(await page.locator('#recording-bar').isVisible(), false);
    await snap('23-no-audio');
    await click('include-native-audio');
    assert.deepEqual(await sources(), [false, true, true]);
    await click('include-system');
    assert.deepEqual(await sources(), [true, false, true]);
    await click('include-system'); await click('include-video');
    renderer = 'webview2';
    await home();
    windows = [{id:'teams-one',app:'Microsoft Teams',confirmed:false}];
    await page.locator('#meeting-detected').waitFor();
    await snap('03-teams');
    await click('dismiss-detected');
    await page.waitForTimeout(1700);
    assert.equal(await page.locator('#meeting-detected').isVisible(),false);
    assert.equal(await page.locator('#recording-bar').isVisible(),false);
    windows = [{id:'meet-one',app:'Google Meet',confirmed:true}];
    await page.locator('#meeting-detected').waitFor();
    await snap('04-google');
    await click('open-detected');
    await record();
    await page.locator('#capture-title').fill(title);
    await page.locator('#capture-notes').fill('ติดตามคู่มือก่อนวันทดสอบ');
    await snap('05-record');
    await click('pause-meeting');
    await page.locator('body[data-phase=paused]').waitFor();
    await snap('06-pause');
    await click('pause-meeting');
    await page.waitForTimeout(600);
    windows = [];
    await click('stop');
    await page.locator('body[data-phase=processing]').waitFor();
    await home();
    await page.locator('#history-rows li[data-state=working]').waitFor();
    await snap('07-processing');
    release();
    await page.locator('#history-rows li[data-state=failed]').waitFor();
    await snap('08-retry');
    await page.reload(); await page.locator('[data-panel=meetings]').click();
    fail = false;
    await page.locator('#history-rows li[data-state=failed] > button').nth(1).click();
    await page.locator('#summary').waitFor();
    assert.equal(await page.locator('#personal-notes').inputValue(),'ติดตามคู่มือก่อนวันทดสอบ');
    assert.equal(await page.locator('#meeting-title').inputValue(),title);
    assert.equal(await page.locator('#history-rows li').count(),2);
    await page.locator('#activity').waitFor({state:'hidden'});
    await snap('09-notes');
    await click('transcript-tab'); await snap('10-transcript');
    assert.ok((await page.locator('#rows textarea').first().boundingBox()).height < 60);
    await page.locator('#rows input').first().fill('เมย์ · ทีมผลิตภัณฑ์');
    assert.match(await page.locator('#rows input').last().inputValue(),/ทีมผลิตภัณฑ์/);
    await page.locator('#rows textarea').first().fill('ทบทวนแผนทดสอบแอปกับทีมขาย');
    await snap('11-edit');
    await click('notes-tab'); await page.locator('#summary').fill('ยืนยันวันทดสอบเป็นเช้าวันศุกร์');
    await home(); await page.reload(); await page.locator('[data-panel=meetings]').click();
    await page.locator('#meeting-search').fill(title);
    assert.equal(await page.locator('#history-rows li').count(),1);
    await page.locator('#history-rows button[aria-pressed]').click();
    await page.locator('#history-rows details summary').click();
    await snap('12-actions');
    await page.locator('#history-rows details button').click();
    await page.locator('#app-confirm').waitFor(); await snap('13-delete');
    await click('confirm-cancel');
    await page.locator('#history-rows .note-link').click();
    await page.locator('#review').waitFor();
    assert.equal(await page.locator('#summary').inputValue(),'ยืนยันวันทดสอบเป็นเช้าวันศุกร์');
    assert.equal(await page.locator('#rows textarea').first().inputValue(),'ทบทวนแผนทดสอบแอปกับทีมขาย');
    await home(); await page.locator('#meeting-search').clear(); await click('import-meeting');
    await page.locator('#meeting-file').setInputFiles([
      {name:'Team kickoff.wav',mimeType:'audio/wav',buffer:Buffer.from('fixture-a')},
      {name:'Voice memo.wav',mimeType:'audio/wav',buffer:Buffer.from('fixture-b')},
      {name:'Weekly sync.wav',mimeType:'audio/wav',buffer:Buffer.from('fixture-retry')},
      {name:'Empty.wav',mimeType:'audio/wav',buffer:Buffer.alloc(0)}]);
    await snap('14-import');
    await click('process-meeting'); await page.locator('#meeting-import-status').waitFor();
    await snap('15-queue');
    const retryImport = page.locator('#meeting-import-list li').filter({hasText:'Weekly sync.wav'});
    await retryImport.locator('button').click();
    await page.waitForFunction(() => document.querySelectorAll('#meeting-import-list button')[2]?.textContent === 'เปิด');
    assert.equal(await page.locator('#meeting-import-list li button').count(),3);
    assert.equal(await page.locator('#history-rows .unread-note').count(),3);
    await page.locator('#meeting-import-list li button').first().click();
    assert.equal(await page.locator('#history-rows .unread-note').count(),2);
    assert.equal(await page.locator('#meeting-title').inputValue(),'Team kickoff');
    await click('transcript-tab');
    await page.locator('#rows textarea').first().fill('แก้ไขบทถอดจากคิวนำเข้า');
    await home(); await click('import-meeting');
    await page.locator('#meeting-import-list li button').first().click();
    await click('transcript-tab');
    assert.equal(await page.locator('#rows textarea').first().inputValue(), 'แก้ไขบทถอดจากคิวนำเข้า');
    await home(); await page.locator('#meeting-search').clear();
    await page.locator('[data-panel=settings]').click();
    await page.locator('#theme-mode').selectOption('dark');
    await page.locator('[data-panel=meetings]').click(); await snap('16-dark');
    await page.setViewportSize({width:390,height:780});
    const overflow = await page.evaluate(() => Array.from(document.querySelectorAll('body *'))
      .filter(el => el.getBoundingClientRect().right > innerWidth + 1)
      .map(el => el.id || el.tagName));
    assert.deepEqual(overflow, []);
    await page.locator('#activity').waitFor({state:'hidden'});
    await snap('17-narrow');
    await click('new-meeting'); await click('include-native-audio'); await click('include-video');
    assert.deepEqual(await sources(), [false, true, true]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('#activity').waitFor({state:'hidden'});
    await snap('25-dark-sources');
    await click('include-native-audio'); await click('include-video'); await home();
    // A delayed native CTA for a closed window must never start capture.
    windows = []; nativePrompt = true; await page.waitForTimeout(1700);
    windows = [{id:'native-teams',app:'Microsoft Teams',confirmed:false}];
    await page.waitForTimeout(2100);
    assert.deepEqual(prompted.filter(id=>id === 'native-teams'),['native-teams']);
    start = 'closed-window'; await page.waitForTimeout(1600);
    assert.equal(await page.locator('#recording-bar').isVisible(),false);
    start = 'native-teams'; await record(); await page.waitForTimeout(700); await click('stop');
    await page.locator('#summary').waitFor();
    assert.equal(await page.locator('#meeting-title').inputValue(), rows[0].text);
    assert.equal(submissions,7);
    await page.addInitScript(() => { navigator.mediaDevices.getDisplayMedia = undefined; });
    await page.reload(); await page.locator('[data-panel=meetings]').click(); await click('new-meeting');
    await page.locator('#screen-unavailable').waitFor();
    assert.ok(await page.locator('#include-video').isDisabled());
    assert.ok(await page.locator('#include-system').isDisabled());
    await click('include-native-audio');
    assert.deepEqual(await sources(), [false, true, false]);
    await page.locator('[data-panel=settings]').click();
    const version = await page.evaluate(async () => (await (await fetch('/api/session')).json()).appVersion);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.equal(await page.locator('#about-version').textContent(), 'v' + version);
    assert.match(await page.locator('#about-runtime').textContent(), /Python/);
    await page.setViewportSize({width:1240,height:900});
    await page.locator('#theme-mode').selectOption('light');
    await page.locator('#provider').selectOption('openrouter');
    assert.equal((await page.locator('#about-settings .setting-row').first().boundingBox()).x,
      (await page.locator('#about-settings .about-links').boundingBox()).x);
    if (evidence) await page.locator('#about-settings').screenshot({path:path.join(evidence, '29-about.png')});
    await page.setViewportSize({width:390,height:780});
    await page.locator('#manual-model summary').click();
    await page.locator('#model').fill('fixture/saved-model');
    await page.locator('#provider-key').fill('fixture-secret');
    await page.route('**/api/models', route => route.fulfill({status:503, json:{error:'Service unavailable'}}));
    await page.locator('#refresh-models').click();
    await page.getByText('Service unavailable',{exact:true}).waitFor();
    assert.equal(await page.locator('#model-choices').inputValue(),'fixture/saved-model');
    assert.ok(!(await page.locator('#about-settings').textContent()).includes('fixture-secret'));
    await page.reload();
    await page.locator('[data-panel=settings]').click();
    assert.equal(await page.locator('#model').inputValue(),'fixture/saved-model');
    await page.evaluate(async () => {
      const {draftRecording} = await import('/meeting-media.js');
      const copy = draftRecording('test-copy','audio/webm','meeting-' + 'long-name-'.repeat(16),()=>{});
      copy.add(new Blob(['test']));
      await copy.finish(false);
    });
    await page.locator('[data-panel=meetings]').click();
    await page.locator('#recovery-recordings').waitFor();
    const gap = await page.evaluate(() => document.querySelector('#recovery-recordings').getBoundingClientRect().top -
      document.querySelector('.meeting-entries').getBoundingClientRect().bottom);
    assert.ok(gap >= 16);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await snap('28-recovery');
    await page.setViewportSize({width:1240,height:920});
    await snap('30-recovery-wide');
    assert.deepEqual(errors,[]);
    console.log('PASS meeting journey — source controls, missing audio, unavailable picker, prompt, suppression, stale CTA, pause, persistent failed note, retry, summary, edits, search, flag, delete cancellation, imports, themes and layout');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
