const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'],
  });
  try {
    const page = await browser.newPage({ignoreHTTPSErrors: process.env.SINWA_TEST_PROXY === '1'});
    page.on('requestfailed', request => console.error(request.failure()?.errorText, request.url()));
    const posts = [];
    page.on('request', request => {
      if (request.method() === 'POST') posts.push(request.url());
    });
    await page.goto(process.env.SINWA_URL || 'http://127.0.0.1:8765');
    await page.locator('#browser-notice').waitFor();
    await page.locator('[data-panel=meetings]').click();
    assert.equal(await page.locator('#separate').isVisible(), false);
    await page.locator('#meeting-file').setInputFiles(process.env.SINWA_AUDIO);
    await page.locator('#process-meeting').click();
    await page.waitForFunction(() => !document.querySelector('#cancel-job').hidden ||
      document.querySelector('#status').textContent.includes('ถอดเสียงเสร็จแล้ว'));
    await page.locator('#cancel-job').waitFor({state: 'hidden', timeout: 120000});
    assert.match(await page.locator('#status').textContent(), /ถอดเสียงเสร็จแล้ว/);
    assert.ok(await page.locator('#rows textarea').count() > 0);
    const transcript = await page.locator('#rows textarea').evaluateAll(items => items.map(item => item.value).join(' '));
    console.log('Browser CPU transcript:', transcript);
    assert.deepEqual(posts, []);
    const completed = page.waitForEvent('download');
    await page.locator('#format').selectOption('srt');
    await page.locator('#export').click();
    assert.match(await fs.readFile(await (await completed).path(), 'utf8'), /--> /);
    console.log('PASS browser CPU, meeting rows, SRT, no audio upload');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
