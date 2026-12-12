export function readPairing(value) {
  const parsed = JSON.parse(value);
  const url = new URL(parsed.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/' ||
      url.username || url.password || url.search || url.hash ||
      !/^[A-Za-z0-9_-]{43}$/.test(parsed.token)) {
    throw new Error('Use the pairing code shown by Sinwa Dtype.');
  }
  return {url: url.origin, token: parsed.token};
}
