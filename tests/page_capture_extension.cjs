const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sinwa-page-test-'));
  const extension = path.join(root, 'extension');
  const files = path.resolve(__dirname, '../browser-runtime/page-capture');
  await fs.cp(files, extension, {recursive:true});
  const manifestPath = path.join(extension, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  // A real click on the extension action grants activeTab. Simulate that permission
  // for the client launched by Playwright, whose browser chrome cannot be clicked.
  manifest.host_permissions = ['<all_urls>'];
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  let context;
  try {
    context = await chromium.launchPersistentContext(path.join(root,'profile'), {
      channel:'chromium', executablePath:process.env.CHROMIUM_PATH,
      ignoreDefaultArgs:['--disable-extensions'],
      viewport:{width:800,height:600},
      args:['--no-sandbox','--disable-extensions-except=' + extension,'--load-extension=' + extension],
    });
    const control = await context.newPage();
    await control.goto('chrome://extensions');
    const item = control.locator('extensions-item').filter({hasText:'Sinwa Page Capture'});
    await item.waitFor();
    const id = await item.getAttribute('id');
    assert.match(id, /^[a-p]{32}$/);
    await control.goto('chrome-extension://' + id + '/popup.html');
    const page = await context.newPage();
    const url = 'https://example.com/long-capture-page';
    await page.route(url, route => route.fulfill({contentType:'text/html', body:
      '<!doctype html><style>body{margin:0}div{height:620px}</style>' +
      '<div style="background:red"></div><div style="background:lime"></div><div style="background:blue"></div>',
    }));
    await page.goto(url);
    await page.bringToFront();
    const result = await control.evaluate(async address => {
      const {capturePage, runScript, pagePosition} = await import('./popup.js');
      const [tab] = await chrome.tabs.query({url:address});
      const position = await runScript(tab.id, pagePosition);
      const shot = await capturePage(tab, position);
      const bitmap = await createImageBitmap(shot);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      return {height: canvas.height, colors:[150, 950, 1750].map(y => [...ctx.getImageData(200,y,1,1).data])};
    }, url);
    assert.equal(result.height, 1860);
    assert.deepEqual(result.colors, [[255,0,0,255],[0,255,0,255],[0,0,255,255]]);
    console.log('PASS Chrome extension stitches and exports three colored sections into a full-page PNG');
  } finally {
    if (context) await context.close();
    await fs.rm(root, {recursive:true,force:true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
