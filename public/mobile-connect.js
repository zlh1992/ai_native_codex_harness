// Encode a canonical login URL only. Never copy the current query, fragment or session.
export function phoneEntry(page) {
  const url = new URL(page);
  if (url.protocol !== 'https:' || url.username || url.password ||
      /^(?:localhost|127(?:\.\d+){3}|\[.*\]|0\.0\.0\.0)$/i.test(url.hostname) ||
      url.hostname.endsWith('.')) return null;
  return url.origin + '/boss/login';
}

export function phoneImage(url, generator) {
  const qr = generator(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();
  return qr.createDataURL(7, 28);
}
