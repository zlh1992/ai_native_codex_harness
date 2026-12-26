import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseHTML } from 'linkedom';
import { phoneEntry, phoneImage } from '../public/mobile-connect.js';
import { createStaticAssets } from '../src/static-assets.mjs';

test('mobile handoff strips all context and rejects cleartext or local-only entries', () => {
  assert.equal(phoneEntry('https://BOSS.example.org:7443/boss?project=42#chat'),
    'https://boss.example.org:7443/boss/login');
  for (const site of ['http://boss.example.org', 'https://localhost', 'https://127.1',
    'https://[::1]', 'https://example.org.', 'https://name@boss.example.org']) {
    assert.equal(phoneEntry(site), null);
  }
});

test('only the boss dashboard has a connection dialog and serves the offline QR module in the same snapshot', async () => {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const assets = createStaticAssets({ rootDir, publicDir: path.join(rootDir, 'public') });
  const get = name => {
    let content;
    assert.ok(assets.serve({ writeHead() {}, end: body => { content = body.toString(); } }, name));
    return content;
  };
  const boss = parseHTML(get('/boss.html')).document;
  assert.ok(boss.querySelector('#connect-phone'));
  assert.ok(boss.querySelector('#phone-dialog #phone-code'));
  assert.ok(!get('/index.html').includes('connect-phone'));
  const prefix = '/assets/' + assets.version;
  assert.match(get(prefix + '/boss.js'), /import\('\.\/vendor\/qrcode\.js'\)/);
  const module = get(prefix + '/vendor/qrcode.js');
  const { default: generator } = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
  const entry = phoneEntry('https://boss.example.org/boss');
  assert.match(phoneImage(entry, generator), /^data:image\/gif;base64,R0lG/);
});
