// Offline contract test for the compiled native binary. No desktop credentials.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { zstdDecompressSync } from 'node:zlib';
import { CodexAppServerClient } from '../../src/codex-client.mjs';
import { loadConfig } from '../../src/config.mjs';

const bin = process.argv[2];
assert.ok(bin && path.isAbsolute(bin), 'Supply an absolute path to the compiled runtime');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-native-contract-'));
process.env.HOME = temp;
process.env.CODEX_HOME = path.join(temp, 'auth');
for (const key of Object.keys(process.env)) if (/proxy/i.test(key)) delete process.env[key];
fs.mkdirSync(process.env.CODEX_HOME);
fs.writeFileSync(
  path.join(process.env.CODEX_HOME, 'auth.json'),
  JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'synthetic-offline-fixture' }),
  { mode: 0o600 },
);
const routes = path.join(temp, 'routes');
fs.mkdirSync(routes);
const luna = 'gpt-6-luna',
  sol = 'gpt-6.2-sol',
  astra = 'gpt-6.2-astra',
  terra = 'gpt-6.1-terra';
let sample, classificationStarted;
const upstream = http.createServer(async (req, res) => {
  if (!req.url.endsWith('/responses')) {
    res.writeHead(404);
    res.end();
    return;
  }
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const bytes = Buffer.concat(chunks);
  const body = JSON.parse(
    (req.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(bytes) : bytes).toString(),
  );
  const classifier = body.model === luna;
  sample.models.push(body.model);
  if (classifier) {
    assert.deepEqual(body.tools ?? [], []);
    classificationStarted?.();
    if (sample.delay) await new Promise((resolve) => setTimeout(resolve, sample.delay));
  }
  if (res.destroyed) return;
  if (!classifier && sample.fail) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Synthetic model unavailable' } }));
    return;
  }
  const id = 'resp_' + randomUUID();
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-openai-model': body.model });
  const send = (event) => res.write('data: ' + JSON.stringify(event) + '\n\n');
  send({ type: 'response.created', response: { id } });
  const idx = sample.mains;
  if (!classifier && sample.drop) {
    sample.drop = false;
    res.end();
    return;
  }
  let item = {
    type: 'message',
    role: 'assistant',
    id: 'msg_' + randomUUID(),
    content: [{ type: 'output_text', text: classifier ? sample.digits.shift() : 'DONE' }],
  };
  if (!classifier) {
    sample.mains++;
    if (idx < sample.tools)
      item = {
        type: 'function_call',
        id: 'fc_' + idx,
        name: 'read_fixture',
        call_id: 'call_' + idx,
        arguments: '{}',
      };
    for (let i = 0; i < idx && i < sample.tools; i++)
      assert.ok(
        body.input.some((row) => row.type === 'function_call_output' && row.call_id === 'call_' + i),
        'missing matching tool result',
      );
  }
  send({ type: 'response.output_item.done', item });
  send({
    type: 'response.completed',
    response: { id, usage: { input_tokens: 10, output_tokens: 1, total_tokens: 11 } },
  });
  res.end();
});
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
const config = {
  ...loadConfig(),
  codexBin: bin,
  rootDir: temp,
  autoRouteRoot: routes,
  chatgptCodexBaseUrl: 'http://127.0.0.1:' + upstream.address().port,
};
const client = new CodexAppServerClient(config),
  completions = new Map();
client.on('serverRequest', (m) =>
  client.respond(m.id, { success: true, contentItems: [{ type: 'inputText', text: 'fixture result' }] }),
);
client.on('notification', (m) => {
  if (m.method === 'turn/completed') completions.get(m.params.threadId)?.(m.params.turn.status);
});
async function turn(options, existing = null) {
  sample = { mains: 0, models: [], tools: 0, digits: [], ...options };
  const tid =
    existing ||
    (
      await client.request('thread/start', {
        cwd: temp,
        model: sol,
        approvalPolicy: 'never',
        sandbox: 'read-only',
        dynamicTools: [
          {
            name: 'read_fixture',
            description: 'Read synthetic fixture.',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      })
    ).thread.id;
  if (!existing && options.route !== false) fs.mkdirSync(path.join(routes, tid));
  let timer;
  const done = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Error('offline request deadline')), 20000);
    completions.set(tid, resolve);
  });
  let started;
  if (options.cancel) {
    started = new Promise((resolve) => {
      classificationStarted = resolve;
    });
  }
  try {
    const { turn } = await client.request('turn/start', {
      threadId: tid,
      model: sol,
      effort: 'medium',
      input: [{ type: 'text', text: 'Check the synthetic fixture.' }],
    });
    if (started) {
      await started;
      await client.request('turn/interrupt', { threadId: tid, turnId: turn.id });
    }
    const status = await done;
    const file = path.join(routes, tid, 'steps.jsonl');
    const steps = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : [];
    return { tid, status, steps, models: sample.models };
  } finally {
    classificationStarted = null;
    clearTimeout(timer);
    completions.delete(tid);
  }
}
try {
  await client.start();
  const root = await turn({ digits: ['2', '1', '3'], tools: 2 });
  assert.equal(root.status, 'completed');
  assert.deepEqual(root.models, [luna, sol, luna, astra, luna, terra]);
  assert.equal(root.steps.length, 6);
  const retry = await turn({ digits: ['3'], drop: true });
  assert.equal(retry.status, 'completed');
  assert.deepEqual(retry.models, [luna, terra, terra]);
  for (const [options, why] of [
    [{ digits: ['12'] }, 'invalid_output'],
    [{ digits: ['1'], delay: 3500 }, 'timeout'],
  ]) {
    const result = await turn(options);
    assert.equal(result.status, 'completed');
    assert.equal(result.steps[0].fallback, why);
    assert.deepEqual(result.models, [luna, sol]);
  }
  const fail = await turn({ digits: ['1'], fail: true });
  assert.equal(fail.status, 'failed');
  assert.deepEqual(fail.models, [luna, astra]);
  const cancelled = await turn({ digits: ['1'], delay: 3500, cancel: true });
  assert.equal(cancelled.status, 'interrupted');
  assert.deepEqual(cancelled.models, [luna]);
  const ordinary = await turn({ route: false });
  assert.deepEqual(ordinary.models, [sol]);
  await client.request('thread/resume', { threadId: root.tid, cwd: temp, model: sol });
  const resumed = await turn({ digits: ['3'] }, root.tid);
  assert.equal(resumed.status, 'completed');
  assert.deepEqual(resumed.models, [luna, terra]);
  console.log(
    'PASS native routing, paired tools, retry, fallback, cancellation, execution error, ordinary thread and resume',
  );
} finally {
  client.stop();
  upstream.closeAllConnections();
  upstream.close();
  setTimeout(() => fs.rmSync(temp, { force: true, recursive: true }), 1800);
}
