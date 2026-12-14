import {cropTile} from './tiles.mjs';

const button = document.querySelector('#capture');
const status = document.querySelector('#status');
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export async function runScript(tabId, func, args = []) {
  const [response] = await chrome.scripting.executeScript({target: {tabId}, func, args});
  return response.result;
}

export function pagePosition() {
  const root = document.scrollingElement;
  return {x: window.scrollX, y: window.scrollY, height: root.scrollHeight, viewport: innerHeight};
}

function scrollToPosition(x, y) {
  window.scrollTo({left: x, top: y, behavior: 'instant'});
  return {y: window.scrollY, viewport: innerHeight};
}

async function photograph(tab) {
  const [active] = await chrome.tabs.query({active: true, windowId: tab.windowId});
  if (active?.id !== tab.id) throw new Error('Return to the original tab and try again.');
  const url = await chrome.tabs.captureVisibleTab(tab.windowId, {format: 'png'});
  return createImageBitmap(await (await fetch(url)).blob());
}

export async function capturePage(tab, page) {
  let covered = 0;
  let scale = 1;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  for (let requested = 0; requested < page.height; requested += page.viewport) {
    const position = await runScript(tab.id, scrollToPosition, [0, requested]);
    if (position.viewport !== page.viewport) throw new Error('The viewport changed. Try again.');
    await wait(600); // Chrome limits captureVisibleTab to two calls per second.
    const bitmap = await photograph(tab);
    try {
      if (requested === 0) {
        scale = bitmap.height / position.viewport;
        canvas.width = bitmap.width;
        const height = Math.ceil(page.height * scale);
        if (height > 28000 || height * canvas.width > 48_000_000) {
          throw new Error('This page is too large for one image.');
        }
        canvas.height = height;
      }
      if (canvas.width !== bitmap.width) throw new Error('The viewport changed. Try again.');
      const tile = cropTile(Math.round(position.y * scale), bitmap.height, covered, canvas.height);
      if (tile) {
        context.drawImage(bitmap, 0, tile.sourceY, bitmap.width, tile.height,
          0, tile.targetY, bitmap.width, tile.height);
        covered = tile.targetY + tile.height;
      }
    } finally {
      bitmap.close();
    }
    status.textContent = Math.min(100, Math.round(100 * covered / canvas.height)) + '%';
    if (covered >= canvas.height) break;
  }
  if (covered !== canvas.height) throw new Error('The page changed while capturing.');
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Could not encode the PNG.')), 'image/png',
  ));
}

button.onclick = async () => {
  button.disabled = true;
  status.textContent = 'Starting capture…';
  let tab, page;
  try {
    [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    if (!tab?.id) throw new Error('Open a web page first.');
    page = await runScript(tab.id, pagePosition);
    const image = await capturePage(tab, page);
    const url = URL.createObjectURL(image);
    try {
      await chrome.downloads.download({url, filename: 'sinwa-page.png', saveAs: true});
      status.textContent = 'PNG ready to save.';
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  } catch (error) {
    status.textContent = error.message || 'Could not capture this page.';
  } finally {
    if (tab && page) await runScript(tab.id, scrollToPosition, [page.x, page.y]).catch(() => {});
    button.disabled = false;
  }
};
