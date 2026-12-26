// A throwaway HTTPS front for the real Portal. No developer accounts, production
// state, external listener, global trust store, or model traffic are needed.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { request } from 'node:http';
import { createServer as socket } from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const platform = process.argv[2];
if (!['android', 'ios', 'check'].includes(platform)) throw Error('Expected ios, android or check');
process.chdir(resolve(import.meta.dirname, '..'));
process.umask(0o077);
const dir = mkdtempSync(join(tmpdir(), 'mobile-portal-'));
const file = name => join(dir, name);
const host = '127.0.0.1';
const authority = platform === 'ios' ? 'localhost:8443' : '127.0.0.1:8443';
const user = 'owner', password = randomBytes(10).toString('hex');
const project = 'MobileProject', chat = 'MobileChat';
let portal, proxy, runner, stage = 'TLS';
let secureConnections = 0, tlsErrors = 0, loginPage = false, loggedIn = false, accepted = 0, loggedOut = false;

function certificates() {
  // A one-day CA confined to the emulator and a separate IP-SAN server leaf.
  const openssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
  writeFileSync(file('cert.cnf'), `[req]
distinguished_name=dn
prompt=no
[dn]
CN=Mobile fixture
[root]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
[server]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:127.0.0.1,DNS:localhost
authorityKeyIdentifier=keyid
`);
  const req = ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', 'cert.cnf'];
  openssl(...req, '-x509', '-days', '1', '-extensions', 'root', '-keyout', 'ca.key', '-out', 'ca.pem');
  openssl(...req, '-subj', '/CN=127.0.0.1', '-keyout', 'server.key', '-out', 'server.csr');
  openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
    '-CAcreateserial', '-days', '1', '-sha256', '-extfile', 'cert.cnf', '-extensions', 'server', '-out', 'server.pem');
  openssl('verify', '-CAfile', 'ca.pem', '-purpose', 'sslserver', 'server.pem');
  rmSync(file('ca.key'));
}

async function start() {
  const portProbe = socket().listen(0, host);
  await once(portProbe, 'listening');
  const port = portProbe.address().port;
  await new Promise(done => portProbe.close(done));
  const origin = 'http://' + host + ':' + port;
  mkdirSync(file('codex-home'));
  writeFileSync(file('codex-home/auth.json'), '{}');
  portal = spawn(process.execPath, ['src/server.mjs'], { stdio: 'ignore', env: {
    PATH: process.env.PATH, HOME: dir, DATA_DIR: dir, TMPDIR: dir, HOST: host, PORT: String(port),
    ADMIN_USERNAME: user, ADMIN_PASSWORD: password, PORTAL_MEMORY_ENABLED: 'false',
    WORK_GRAPH_DISPATCH_ENABLED: 'false', CODEX_BIN: resolve('test/fixtures/fake-codex.mjs'),
    TRUST_PROXY: 'true', COOKIE_SECURE: 'true', BOSS_PUBLIC_ORIGIN: 'https://' + authority,
  } });
  for (let i = 0; i < 150; i++) {
    if (portal.exitCode !== null) throw Error();
    try {
      if ((await (await fetch(origin + '/api/health')).json()).codexState === 'ready') break;
    } catch { /* wait for bind */ }
    await sleep(150);
  }
  let cookie = '', csrf = '';
  async function api(path, body) {
    stage = 'seed ' + path.split('/').slice(0,3).join('/');
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf, origin },
    });
    if (!response.ok) throw Error();
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return response.json();
  }
  await api('/api/boss/login', { username: user, password });
  csrf = (await api('/api/me')).csrfToken;
  const { project: { id } } = await api('/api/projects', { name: project });
  const { chat: thread } = await api('/api/projects/' + id + '/chats', { title: chat });
  await api('/api/logout', {});
  stage = 'loopback HTTPS';
  proxy = createServer({ key: readFileSync(file('server.key')), cert: readFileSync(file('server.pem')) }, (req, res) => {
    if (req.headers.host !== authority) { res.writeHead(421).end(); return; }
    const up = request({ hostname: host, port, method: req.method, path: req.url,
      headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': host } }, response => {
      if (req.method === 'GET' && req.url === '/boss/login' && response.statusCode === 200) loginPage = true;
      if (req.method === 'POST' && response.statusCode === 200) {
        if (req.url === '/api/boss/login') loggedIn = true;
        if (req.url === '/api/chats/' + thread.id + '/queue') accepted++;
        if (req.url === '/api/logout') loggedOut = true;
      }
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  }).listen(8443, host);
  proxy.on('tlsClientError', () => tlsErrors++);
  proxy.on('secureConnection', () => secureConnections++);
  await once(proxy, 'listening');
  if (platform === 'check') return;
  stage = platform + ' UI';
  runner = spawn('bash', ['mobile/' + platform + '/scripts/e2e.sh'], { stdio: 'inherit', env: {
    ...process.env, MOBILE_E2E_CA: file('ca.pem'), MOBILE_E2E_USER: user, MOBILE_E2E_PASSWORD: password,
  } });
  const [code] = await once(runner, 'exit');
  console.log('Portal receipts', { secureConnections, tlsErrors, loginPage, loggedIn, accepted, loggedOut });
  if (code !== 0 || !loginPage || !loggedIn || accepted !== 1 || !loggedOut) throw Error();
  await api('/api/boss/login', { username: user, password });
  csrf = (await api('/api/me')).csrfToken;
  const { messages } = await api('/api/chats/' + thread.id);
  stage = 'persisted history';
  const inputs = messages.filter(m => m.role === 'user');
  const replies = messages.filter(m => m.role === 'assistant');
  if (inputs.length !== 1 || replies.length !== 1 || !replies[0].content.includes('FAKE_CODEX_DONE')) throw Error();
  await api('/api/logout', {});
}

for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  runner?.kill(signal);
  portal?.kill(signal);
});
try {
  certificates();
  stage = 'Portal boot';
  await start();
  console.log('Mobile fixture passed:', platform);
} catch {
  console.error('Mobile fixture failed during', stage);
  process.exitCode = 1;
} finally {
  proxy?.close();
  proxy?.closeAllConnections();
  if (portal && portal.exitCode === null && !portal.signalCode) {
    const done = once(portal, 'exit');
    portal.kill();
    const timer = setTimeout(() => portal.kill('SIGKILL'), 8000);
    await done;
    clearTimeout(timer);
  }
  rmSync(dir, { recursive: true, force: true });
}
