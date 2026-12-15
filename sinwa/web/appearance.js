const appearance = (() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const defaultColor = '#195538';
  const read = (name) => localStorage.getItem('sinwa-' + name);
  let mode = ['system', 'dark', 'light'].includes(read('theme')) ? read('theme') : 'system';
  let color = /^#[0-9a-f]{6}$/i.test(read('primary-color')) ? read('primary-color') : defaultColor;
  const rgb = (hex) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  const light = [255, 255, 255];
  const black = [0, 0, 0];

  function luminance(channels) {
    return channels.reduce((sum, value, index) => {
      const srgb = value / 255;
      const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
  }

  function contrast(first, second) {
    const left = luminance(first) + 0.05;
    const right = luminance(second) + 0.05;
    return Math.max(left, right) / Math.min(left, right);
  }

  const mix = (start, end, amount) => start.map((part, index) =>
    Math.round(part + (end[index] - part) * amount));
  const token = (name, value) => root.style.setProperty('--' + name, 'rgb(' + value.join(' ') + ')');

  function paint() {
    const dark = mode === 'dark' || (mode === 'system' && system.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    const paper = rgb(dark ? '#18221e' : '#ffffff');
    const canvas = rgb(dark ? '#111916' : '#f4f6ef');
    const chosen = rgb(color);
    const toward = dark ? light : black;
    let accent = chosen;
    for (let step = 1; Math.min(contrast(accent, paper), contrast(accent, canvas)) < 5.7; step++) {
      accent = mix(chosen, toward, step / 20);
    }
    const onPrimary = contrast(accent, black) >= contrast(accent, light) ? black : light;
    token('primary', accent);
    token('primary-highlight', mix(accent, toward, 0.11));
    token('on-primary', onPrimary);
    token('accent-tint', mix(paper, accent, 0.12));
    token('focus', accent);
  }

  function setMode(value) {
    if (!['system', 'dark', 'light'].includes(value)) return;
    mode = value;
    localStorage.setItem('sinwa-theme', mode);
    paint();
  }

  function setColor(value) {
    if (!/^#[0-9a-f]{6}$/i.test(value)) return;
    color = value.toLowerCase();
    localStorage.setItem('sinwa-primary-color', color);
    paint();
  }

  system.addEventListener('change', paint);
  paint();
  return {get mode() { return mode; }, get color() { return color; }, setMode, setColor, defaultColor};
})();
