import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';

async function address() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const host = '127.0.0.1:' + listener.address().port;
  await new Promise(done => listener.close(done));
  return host;
}

async function until(ready, reason) {
  for (let i = 0; i < 150; i++) {
    if (await ready()) return;
    await sleep(150);
  }
  assert.fail(reason);
}

test('Alma team on loopback with real Portal, SQLite and worktrees', { timeout: 90000 }, async t => {
  await access('.tools/alma-server');
  const dir = await mkdtemp(join(tmpdir(), 'harness-team-'));
  const children = [], sockets = new Set();
  const password = () => randomBytes(24).toString('hex') + 'Za!';
  const secret = password();
  const backend = await address(), listen = await address();
  const origin = 'http://' + listen;
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    for (const child of children.reverse()) {
      if (child.exitCode !== null || child.signalCode) continue;
      const done = once(child, 'exit');
      child.kill();
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      await done;
      clearTimeout(timer);
    }
    await rm(dir, { recursive: true, force: true });
  });
  function run(binary, args, extra = {}) {
    const proc = spawn(binary, args, { stdio: 'ignore', env: {
      PATH: process.env.PATH, HOME: dir, TMPDIR: tmpdir(), ...extra,
    } });
    children.push(proc);
    return proc;
  }
  // The fake provider only needs the bootstrap file to exist. Never read the user's home.
  await mkdir(join(dir, 'codex-home'), { mode: 0o700 });
  await writeFile(join(dir, 'codex-home/auth.json'), '{}', { mode: 0o600 });
  const portal = run(process.execPath, ['src/server.mjs'], {
    DATA_DIR: dir, HOST: '127.0.0.1', PORT: backend.split(':')[1], TRUST_PROXY: 'false',
    PORTAL_MEMORY_ENABLED: 'false', WORK_GRAPH_DISPATCH_ENABLED: 'false',
    ADMIN_USERNAME: 'owner', ADMIN_PASSWORD: secret, CODEX_BIN: resolve('test/fixtures/fake-codex.mjs'),
    CODEX_MODEL: 'gpt-6-luna', CODEX_MODEL_PROVIDER: 'openai_http',
  });
  const team = run('.tools/alma-server', ['team', '-portal', 'http://' + backend, '-listen', listen]);
  await until(async () => {
    assert.equal(portal.exitCode, null, 'test Portal stopped');
    assert.equal(team.exitCode, null, 'Alma team stopped');
    try {
      const res = await fetch(origin + '/api/health');
      const data = await res.json();
      return data.codexState === 'ready';
    }
    catch { return false; }
  }, 'test services not ready');

  async function request(session, path, { method = 'GET', body, expect = 200, headers = {} } = {}) {
    const raw = typeof body === 'string';
    const response = await fetch(origin + path, { method, headers: {
      origin, 'content-type': raw ? 'application/octet-stream' : 'application/json',
      ...(session?.cookie && { cookie: session.cookie }),
      ...(session?.csrf && { 'x-csrf-token': session.csrf }), ...headers,
    }, body: raw ? body : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, expect, method + ' ' + path + ' returned ' + response.status);
    const cookie = response.headers.get('set-cookie');
    if (cookie) {
      assert.ok(cookie.startsWith('alma_team_') && cookie.includes('HttpOnly') && cookie.includes('SameSite=Strict'));
      session.cookie = cookie.split(';')[0];
    }
    const content = await response.text();
    if (expect >= 400) return;
    return response.headers.get('content-type')?.includes('json') ? JSON.parse(content) : content;
  }
  const post = (session, path, body, expect = 200) => request(session, path, { method: 'POST', body, expect });
  async function login(username, password) {
    const session = {};
    await post(session, '/api/login', { username, password });
    const me = await request(session, '/api/me');
    assert.equal(me.user.username, username);
    return Object.assign(session, { csrf: me.csrfToken, id: me.user.id });
  }
  async function employee(username) {
    const value = password();
    await post(boss, '/api/admin/users', { username, password: value, passwordConfirmation: value }, 201);
    return login(username, value);
  }
  async function watch(session, id, expect = 101, site = origin) {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws/threads?threadId=' + id,
      { headers: { cookie: session.cookie, origin: site }, handshakeTimeout: 3000 });
    sockets.add(ws);
    ws.on('error', () => {});
    if (expect !== 101) {
      const [, response] = await once(ws, 'unexpected-response');
      response.resume();
      ws.terminate();
      sockets.delete(ws);
      assert.equal(response.statusCode, expect);
      return;
    }
    const [signal] = await once(ws, 'message');
    assert.deepEqual(JSON.parse(signal), { type: 'thread_updated' });
    return ws;
  }
  const boss = await login('owner', secret);
  const first = await employee('first'), second = await employee('second');
  const { project } = await post(boss, '/api/projects', { name: 'team-qa' }, 201);
  const workspaceId = project.id;
  const create = session => post(session, '/api/threads', { workspaceId, title: 'private' }, 201);
  const owner = await create(boss);
  const sharePath = '/api/admin/projects/' + workspaceId + '/shares';
  const threads = '/api/threads?workspaceId=' + workspaceId;
  const files = '/api/workspaces/' + workspaceId + '/files';
  const root = '/api/threads/' + owner.id;
  await t.test('team UI, original H5, default deny and independent session cookies', async () => {
    assert.match(await request(null, '/'), /team\/app.js/);
    assert.match(await request(null, '/team/app.js'), /api\/threads/);
    for (const entry of ['/employee', '/boss', '/boss/workbench']) {
      const page = await request(null, entry);
      const src = page.match(/src="(\/assets\/[^"]+\.js)"/)[1];
      assert.ok((await request(null, src)).length > 100);
    }
    for (const path of ['/ws/screen', '/api/terminal/exec', '/api/settings', '/api/internal/channels/wechat/events']) {
      await request(boss, path, { expect: 404 });
    }
    await request(null, '/api/threads', { expect: 401 });
    await request({ cookie: boss.cookie.replace(/^alma_team_\d+_/, '') }, '/api/threads', { expect: 401 });
    await request(boss, '/api/logout', { method: 'POST', headers: { origin: 'http://localhost:1' }, expect: 403 });
    await post({ cookie: boss.cookie }, '/api/threads', { workspaceId }, 403);
    await post(boss, '/api/threads', { workspaceId, userId: second.id }, 400);
    await request(first, '/api/admin/users', { expect: 403 });
    await request(first, '/api/tasks');
    await request(first, '/api/threads', { headers: { 'x-portal-session': randomBytes(16).toString('hex') }, expect: 401 });
  });
  await t.test('foreign account cannot list, read, send, subscribe, access files or approvals', async () => {
    assert.deepEqual(await request(second, '/api/workspaces'), []);
    assert.deepEqual(await request(first, '/api/threads?userId=' + boss.id), []);
    for (const path of [threads, root, root + '/messages', root + '/approvals', files]) {
      await request(first, path, { expect: 403 });
    }
    await post(first, '/api/threads', { workspaceId }, 403);
    await post(first, root + '/send', { text: 'blocked', clientRequestId: randomUUID() }, 403);
    await watch(first, owner.id, 403);
    await watch(boss, owner.id, 403, 'http://localhost:2');
  });
  await t.test('authorized queue, idempotent retry and Alma history on actual turn events', async () => {
    const ws = await watch(boss, owner.id);
    const update = once(ws, 'message', { signal: AbortSignal.timeout(15000) });
    const submission = { text: 'team verification ' + randomUUID(), clientRequestId: randomUUID() };
    await post(boss, root + '/send', submission, 202);
    await post(boss, root + '/send', submission, 202);
    assert.deepEqual(JSON.parse((await update)[0]), { type: 'thread_updated' });
    await until(async () => {
      const rows = await request(boss, root + '/messages');
      return rows.some(row => row.message.role === 'assistant' && JSON.stringify(row).includes('FAKE_CODEX_DONE'));
    }, 'missing assistant reply');
    const detail = await request(boss, root);
    assert.equal(detail.messages.filter(m => m.message.role === 'user').length, 1);
    assert.deepEqual(detail.metadata.activePath, detail.messages.map(m => m.id));
    assert.ok(!/treePath|codexThreadId|projectAccessId/.test(JSON.stringify(detail)));
    assert.equal((await request(boss, '/api/workspaces'))[0].threadCount, 1);
    ws.close();
  });
  await t.test('files-only shared worktree, private threads and immediate ACL revocation', async () => {
    const file = '/api/projects/' + workspaceId + '/file?path=sample.txt';
    await request(boss, file + '&overwrite=0', { method: 'PUT', body: 'owner' });
    const { access } = await post(boss, sharePath, { userId: first.id, scope: 'files_only' }, 201);
    assert.equal((await request(first, file)).content, 'owner');
    await request(first, files);
    assert.deepEqual(await request(first, threads), []);
    await request(first, root, { expect: 403 });
    const shared = await create(first);
    assert.equal((await request(first, threads))[0].id, shared.id);
    assert.equal((await request(boss, threads)).length, 1);
    await request(second, files, { expect: 403 });
    await request(boss, '/api/threads/' + shared.id, { expect: 403 });
    const ws = await watch(first, shared.id);
    const closed = once(ws, 'close', { signal: AbortSignal.timeout(10000) });
    await request(boss, sharePath + '/' + access.id, { method: 'DELETE' });
    assert.equal((await closed)[0], 1008);
    assert.deepEqual(await request(first, '/api/workspaces'), []);
    await request(first, '/api/threads/' + shared.id, { expect: 403 });
    await request(first, file, { expect: 403 });
    await watch(first, shared.id, 403);
  });
  await t.test('logout invalidates HTTP and active socket, second user stays logged in', async () => {
    const ws = await watch(boss, owner.id);
    const closed = once(ws, 'close', { signal: AbortSignal.timeout(10000) });
    const previous = { ...boss };
    await post(boss, '/api/logout', {});
    assert.equal((await closed)[0], 1008);
    await request(previous, root, { expect: 401 });
    assert.equal((await request(second, '/api/me')).user.id, second.id);
  });
});
