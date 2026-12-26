const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

const base = process.env.SINWA_URL;
const extension = path.resolve(__dirname, '../browser-runtime/meet-companion');

async function main() {
  if (!base) throw new Error('Set SINWA_URL to a running local Sinwa server.');
  const session = await (await fetch(base + '/api/session')).json();
  async function post(route) {
    const response = await fetch(base + route, {method: 'POST', headers: {'X-Sinwa-Token': session.token}});
    assert.equal(response.status, 200);
    return response.json();
  }
  async function waitForTabs(count) {
    const deadline = Date.now() + 7000;
    for (;;) {
      const {meetings} = await post('/api/meet/status');
      if (meetings.length === count) return meetings;
      if (Date.now() >= deadline) throw new Error('Expected ' + count + ' Meet tabs, found ' + meetings.length);
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'sinwa-meet-extension-'));
  const context = await chromium.launchPersistentContext(folder, {
    channel:'chromium',
    ignoreDefaultArgs:['--disable-extensions', '--disable-component-extensions-with-background-pages'],
    executablePath:process.env.CHROMIUM_PATH,
    args:['--no-sandbox', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  try {
    const companionWorker = worker => new URL(worker.url()).pathname === '/worker.js';
    const worker = context.serviceWorkers().find(companionWorker) ||
      await context.waitForEvent('serviceworker', {predicate:companionWorker, timeout:10000});
    const extensionId = new URL(worker.url()).hostname;
    const pairing = await post('/api/meet/pair');
    await context.route('https://meet.google.com/**', route => route.fulfill({
      contentType:'text/html', body:'<!doctype html><h1>Test call lobby</h1>',
    }));
    const meet = await context.newPage();
    await meet.goto('https://meet.google.com/abc-defg-hij');
    const options = await context.newPage();
    await options.goto('chrome-extension://' + extensionId + '/popup.html');
    await options.locator('#code').fill(JSON.stringify(pairing));
    await options.locator('#pair').click();
    await options.getByText('Paired. Meeting signals stay on this computer.').waitFor({timeout:10000});
    await waitForTabs(0);
    await meet.evaluate(() => {
      const button = document.createElement('button');
      button.id = 'leave';
      button.setAttribute('aria-label', 'Leave call');
      const lobby = document.createElement('button');
      lobby.id = 'lobby';
      lobby.textContent = 'Rejoin';
      lobby.hidden = true;
      document.body.append(button, lobby);
    });
    const ids = new Set();
    for (const label of ['Leave call', 'ออกจากการโทร', '离开通话']) {
      await meet.evaluate(text => {
        const button = document.querySelector('#leave');
        button.setAttribute('aria-label', text);
        document.querySelector('#lobby').hidden = true;
        button.hidden = false;
      }, label);
      const [call] = await waitForTabs(1);
      ids.add(call.id);
      await meet.evaluate(() => { document.querySelector('#leave').hidden = true; });
      assert.equal((await waitForTabs(1))[0].id, call.id);
      assert.ok(!(await post('/api/meet/status')).endedMeetings.includes(call.id));
      await meet.evaluate(() => { document.querySelector('#lobby').hidden = false; });
      await waitForTabs(0);
      assert.ok((await post('/api/meet/status')).endedMeetings.includes(call.id));
    }
    await meet.evaluate(() => {
      document.querySelector('#lobby').hidden = true;
      document.querySelector('#leave').hidden = false;
    });
    const [closing] = await waitForTabs(1);
    await meet.close();
    await waitForTabs(0);
    assert.ok((await post('/api/meet/status')).endedMeetings.includes(closing.id));
    assert.equal(ids.size, 3);
    console.log('PASS Chromium extension pairs, ignores the lobby, signals joining and leaving from a background Meet tab');
  } finally {
    await context.close();
    await fs.rm(folder, {recursive:true, force:true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
