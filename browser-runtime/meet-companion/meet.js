(() => {
  let previous;
  let debounce;
  function joined() {
    return [...document.querySelectorAll('button[aria-label], [role="button"][aria-label]')].some(button => {
      const label = button.getAttribute('aria-label').trim();
      return /^(leave (the )?call\b|ออกจากการโทร|ออกจากสาย|ออกจากการประชุม|退出通话|离开通话|離開通話|離開會議|退出会议)/i.test(label) &&
        !button.matches(':disabled,[aria-disabled="true"]') && getComputedStyle(button).visibility === 'visible' &&
        !button.closest('[aria-hidden="true"]') && button.getClientRects().length > 0;
    });
  }

  function reportChange() {
    const present = joined();
    if (present !== previous) {
      previous = present;
      void chrome.runtime.sendMessage({action: 'signal', joined: present}).catch(() => {});
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.action === 'check') reply({joined: joined()});
  });
  new MutationObserver(() => {
    if (debounce) return;
    debounce = setTimeout(() => {
      debounce = null;
      reportChange();
    }, 400);
  }).observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label', 'aria-hidden', 'aria-disabled', 'hidden', 'disabled', 'class', 'style']});
  window.addEventListener('pagehide', () => {
    if (previous) void chrome.runtime.sendMessage({action: 'signal', joined: false}).catch(() => {});
    previous = undefined;
  });
  window.addEventListener('pageshow', reportChange);
  reportChange();
})();
