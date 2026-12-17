const languageButton = document.querySelector('#language-toggle');
const localized = [...document.querySelectorAll('[data-th]')].map(node => [node, node.textContent]);
const localizedAttributes = ['alt', 'src', 'aria-label'].flatMap(attribute =>
  [...document.querySelectorAll(attribute === 'src' ? '[data-th-src]' : attribute === 'alt' ? '[data-th-alt]' : '[data-th-aria]')].map(node => ({
    node, attribute, english: node.getAttribute(attribute), thai: node.dataset[attribute === 'src' ? 'thSrc' : attribute === 'alt' ? 'thAlt' : 'thAria'],
  })));
let language = 'en';

function changeLanguage(next) {
  language = next;
  document.documentElement.lang = language;
  const titles = document.body.dataset;
  document.title = next === 'th' ? (titles.thaiTitle || 'Sinwa Dtype — พิมพ์ด้วยเสียงและจดประชุม') :
    (titles.englishTitle || 'Sinwa Dtype — Voice to text on your device');
  for (const [node, english] of localized) node.textContent = next === 'th' ? node.dataset.th : english;
  for (const {node, attribute, english, thai} of localizedAttributes) node.setAttribute(attribute, next === 'th' ? thai : english);
  languageButton.textContent = next === 'th' ? 'EN' : 'ไทย';
  languageButton.lang = next === 'th' ? 'en' : 'th';
  languageButton.setAttribute('aria-label', next === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย');
}

try {
  changeLanguage(localStorage.getItem('sinwa-site-language') === 'th' ? 'th' : 'en');
} catch {
  changeLanguage('en');
}
languageButton.hidden = false;
languageButton.addEventListener('click', () => {
  changeLanguage(language === 'en' ? 'th' : 'en');
  try { localStorage.setItem('sinwa-site-language', language); } catch {}
});

const tabs = [...document.querySelectorAll('[role="tab"]')];

function selectTab(selected) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
  }
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', event => {
    const target = {ArrowLeft: tabs.length - 1, ArrowRight: 1, Home: -index, End: tabs.length - 1 - index}[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const selected = tabs[(index + target) % tabs.length];
    selectTab(selected);
    selected.focus();
  });
}
