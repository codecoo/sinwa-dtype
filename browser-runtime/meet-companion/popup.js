import { readPairing } from './pair.mjs';

const code = document.querySelector('#code');
const status = document.querySelector('#status');
const {pairing: active} = await chrome.storage.session.get('pairing');
status.textContent = active ? 'Paired for this browser session.' : 'Pair this extension from Sinwa Settings.';
document.querySelector('#pair').onclick = async () => {
  try {
    const pairing = readPairing(code.value);
    const result = await chrome.runtime.sendMessage({action: 'pair', pairing});
    if (!result.ok) throw new Error('Sinwa did not accept the pairing code.');
    code.value = '';
    status.textContent = 'Paired. Meeting signals stay on this computer.';
  } catch (error) {
    status.textContent = error.message;
  }
};
document.querySelector('#disconnect').onclick = async () => {
  await chrome.runtime.sendMessage({action: 'disconnect'});
  status.textContent = 'Disconnected.';
};
