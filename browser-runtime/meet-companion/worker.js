import {readPairing} from './pair.mjs';

async function heartbeat(pairing, tab, joined, ended = false) {
  const response = await fetch(pairing.url + '/api/meet/heartbeat', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Sinwa-Meet-Token': pairing.token},
    body: JSON.stringify({tab, joined, ended}),
  });
  if (!response.ok) throw new Error('Sinwa rejected the Meet signal.');
}

async function currentPairing() {
  return (await chrome.storage.session.get('pairing')).pairing;
}

async function refresh(disconnect = false) {
  const pairing = await currentPairing();
  if (!pairing) return;
  const tabs = await chrome.tabs.query({url: 'https://meet.google.com/*'});
  await Promise.all(tabs.map(async tab => {
    try {
      const result = disconnect ? null : await chrome.tabs.sendMessage(tab.id, {action: 'check'});
      if (disconnect || result?.joined === true) await heartbeat(pairing, tab.id, !disconnect);
    } catch {
      // Tabs may be navigating. Sinwa expires signals when heartbeats stop.
    }
  }));
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  async function handle() {
    if (message.action === 'pair' && sender.url === chrome.runtime.getURL('popup.html')) {
      const pairing = readPairing(JSON.stringify(message.pairing));
      await heartbeat(pairing, 0, false);
      await chrome.storage.session.set({pairing});
      await refresh();
    } else if (message.action === 'disconnect' && sender.url === chrome.runtime.getURL('popup.html')) {
      await refresh(true);
      await chrome.storage.session.remove('pairing');
    } else if (message.action === 'signal' && sender.frameId === 0 && sender.tab?.id !== undefined &&
               sender.url?.startsWith('https://meet.google.com/') && typeof message.joined === 'boolean') {
      const pairing = await currentPairing();
      if (pairing) await heartbeat(pairing, sender.tab.id, message.joined, message.ended === true);
    }
  }
  handle().then(() => reply({ok:true}), () => reply({ok:false}));
  return true;
});
chrome.tabs.onRemoved.addListener(async tab => {
  const pairing = await currentPairing();
  if (pairing) void heartbeat(pairing, tab, false, true).catch(() => {});
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'meet-signal') void refresh();
});
function registerAlarm() {
  chrome.alarms.create('meet-signal', {periodInMinutes: 0.5});
}
chrome.runtime.onInstalled.addListener(registerAlarm);
chrome.runtime.onStartup.addListener(registerAlarm);
