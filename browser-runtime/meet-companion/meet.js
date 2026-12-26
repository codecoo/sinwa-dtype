(() => {
  let previous;
  let debounce;
  let endTimer;
  function joined() {
    return [...document.querySelectorAll('button[aria-label], [role="button"][aria-label]')].some(button => {
      const label = button.getAttribute('aria-label').trim();
      return /^(leave (the )?call\b|ออกจากการโทร|ออกจากสาย|ออกจากการประชุม|退出通话|离开通话|離開通話|離開會議|退出会议)/i.test(label) &&
        !button.matches(':disabled,[aria-disabled="true"]') && getComputedStyle(button).visibility === 'visible' &&
        !button.closest('[aria-hidden="true"]') && button.getClientRects().length > 0;
    });
  }

  function inLobby() {
    return [...document.querySelectorAll('button, [role="button"]')].some(button => {
      const label = (button.getAttribute('aria-label') || button.textContent).trim();
      return /^(rejoin|join now|เข้าร่วมอีกครั้ง|เข้าร่วมเลย|重新加入|立即加入)$/i.test(label) &&
        button.getClientRects().length > 0 && getComputedStyle(button).visibility === 'visible' &&
        !button.closest('[aria-hidden="true"]');
    });
  }

  function send(joined, ended = false) {
    previous = joined;
    void chrome.runtime.sendMessage({action: 'signal', joined, ended}).catch(() => {});
  }

  function reportChange() {
    if (joined()) {
      clearTimeout(endTimer);
      endTimer = undefined;
      if (previous !== true) send(true);
    } else if (previous !== false && inLobby() && !endTimer) {
      endTimer = setTimeout(() => {
        endTimer = undefined;
        if (!joined() && inLobby()) send(false, true);
      }, 2500);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.action === 'check') {
      reportChange();
      // A temporarily missing call button does not report a hang-up.
      reply({joined: joined() ? true : null});
    }
  });
  new MutationObserver(() => {
    if (debounce) return;
    debounce = setTimeout(() => {
      debounce = null;
      reportChange();
    }, 400);
  }).observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label', 'aria-hidden', 'aria-disabled', 'hidden', 'disabled', 'class', 'style']});
  window.addEventListener('pagehide', () => {
    clearTimeout(endTimer);
    endTimer = undefined;
  });
  window.addEventListener('pageshow', reportChange);
  reportChange();
})();
