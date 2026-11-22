// Run against an explicitly chosen Portal-private Codex build and subscription.
// Only synthetic fixture material is sent. Output contains timing and grades.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { CodexAppServerClient } from '../src/codex-client.mjs';
import { loadConfig } from '../src/config.mjs';

const binary = process.argv[2];
if (!binary || !path.isAbsolute(binary)) throw Error('Supply an absolute path to the project-specific Codex.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-route-benchmark-'));
const routeDir = path.join(root, 'routes');
fs.mkdirSync(routeDir);
const cfg = {
  ...loadConfig(),
  rootDir: root,
  codexBin: binary,
  codexHome: path.join(root, 'auth'),
  autoRouteRoot: routeDir,
};
process.env.CODEX_HOME = cfg.codexHome;
const client = new CodexAppServerClient(cfg);
const handlers = new Map();
client.on('notification', (m) => handlers.get(m.params?.threadId)?.event(m));
client.on('serverRequest', (m) => {
  const h = handlers.get(m.params?.threadId);
  if (m.method === 'item/tool/call' && h) {
    h.calls++;
    client.respond(m.id, {
      success: true,
      contentItems: [{ type: 'inputText', text: h.data[m.params.tool] || 'missing' }],
    });
  } else client.respond(m.id, {});
});

function fixture(i) {
  const n = i + 11;
  if (i % 4 === 0)
    return {
      kind: 'check',
      q: 'Compute ' + n + ' times ' + (n + 3) + ' minus ' + i + '.',
      want: String(n * (n + 3) - i),
      data: {},
    };
  if (i % 4 === 1) {
    const blocks = [
      ['A', 'xs.slice(0,k)'],
      ['B', 'xs.slice(-k)'],
      ['C', 'xs.slice(1,k+1)'],
      ['D', 'xs.slice(0,k+1)'],
    ];
    const options = blocks.map(([label], j) => label + '=' + blocks[(j + i) % 4][1]).join(', ');
    return {
      kind: 'implementation',
      q:
        'Read the contract and examples. Choose the one JS implementation that satisfies both. Candidates ' +
        options,
      data: {
        contract: 'Return the first k items without mutation. k >= 1.',
        examples: JSON.stringify({ xs: [n, n + 1, n + 2], k: 2, want: [n, n + 1] }),
      },
      want: blocks[(4 - (i % 4)) % 4][0],
      needs: 2,
    };
  }
  if (i % 4 === 2) {
    const lag = (n % 4) + 1,
      base = n * 20,
      expected = base - lag;
    return {
      kind: 'diagnosis',
      q: 'Read both receipts. A retry duplicated one credit and a cancellation is already reflected. Compute the corrected close balance.',
      data: {
        ledger: 'Opening ' + base + '. Two postings of +' + lag + ' and one debit of ' + 2 * lag + '.',
        reconciliation:
          'Both positive rows share a single settled transaction id. Debit is final. Opening excludes all listed rows.',
      },
      want: String(expected),
      needs: 2,
    };
  }
  const pick = 100 + i * 5,
    ledger = Array.from({ length: 860 }, (_, j) => ({
      key: 'record-' + j,
      score: (j * 17 + n) % 901,
      revision: 1,
    }));
  return {
    kind: 'long_context',
    q: 'Use the index and both sets of records. Return the sum of the two requested scores at their latest revisions.',
    data: {
      index: 'record-' + pick + ' and record-' + (pick + 3),
      records: JSON.stringify(ledger),
      correction: JSON.stringify([
        { key: 'record-' + pick, score: n, revision: 2 },
        { key: 'record-1', score: 9, revision: 4 },
      ]),
    },
    want: String(n + ledger[pick + 3].score),
    needs: 3,
  };
}

async function run(i, arm) {
  const f = fixture(i),
    model = arm === 'astra' ? 'gpt-6.2-astra' : 'gpt-6.2-sol',
    began = performance.now();
  const tools = Object.keys(f.data).map((name) => ({
    name,
    description: 'Read the synthetic ' + name + ' fixture.',
    inputSchema: { type: 'object', properties: {} },
  }));
  const tid = (
    await client.request('thread/start', {
      model,
      cwd: root,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      ephemeral: true,
      dynamicTools: tools,
      baseInstructions:
        'Only use the listed fixture readers. Inspect each required fixture and return only the requested value or candidate letter.',
    })
  ).thread.id;
  const native = path.join(routeDir, tid);
  if (arm === 'auto') fs.mkdirSync(native);
  let timer,
    final = '',
    lastUsage = null,
    retries = 0;
  const h = { data: f.data, calls: 0 };
  const done = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), 120000);
    h.event = (m) => {
      if (m.method === 'thread/tokenUsage/updated') lastUsage = m.params.tokenUsage?.total?.totalTokens;
      if (m.method === 'error' && m.params.willRetry) retries++;
      if (m.method === 'item/completed' && m.params.item.type === 'agentMessage') final = m.params.item.text;
      if (m.method === 'turn/completed') resolve(m.params.turn.status);
    };
  });
  handlers.set(tid, h);
  let turn;
  try {
    turn = (
      await client.request('turn/start', {
        threadId: tid,
        model,
        effort: 'medium',
        input: [{ type: 'text', text: f.q }],
      })
    ).turn.id;
    const status = await done;
    if (status === 'timeout')
      await client.request('turn/interrupt', { threadId: tid, turnId: turn }).catch(() => {});
    const receipts = fs.existsSync(path.join(native, 'steps.jsonl'))
      ? fs.readFileSync(path.join(native, 'steps.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
      : [];
    const classification = receipts.filter((x) => x.kind === 'classification');
    return {
      i,
      arm,
      kind: f.kind,
      ok: status === 'completed' && final.trim() === f.want && h.calls >= (f.needs || 0),
      status,
      ms: Math.round(performance.now() - began),
      calls: h.calls,
      retries,
      mainTokens: lastUsage,
      classifyTokens:
        classification.length && classification.every((x) => x.usage)
          ? classification.reduce((a, x) => a + x.usage.total_tokens, 0)
          : null,
      classifyMs: classification.map((x) => x.ms),
      fallbacks: classification.filter((x) => x.fallback).length,
    };
  } finally {
    clearTimeout(timer);
    handlers.delete(tid);
    fs.rmSync(native, { recursive: true, force: true });
  }
}
try {
  await client.start();
  // Each block interleaves all three arms on the same fixture. Rotate first arm.
  for (let i = 0; i < 30; i++) {
    const arms = ['sol', 'astra', 'auto'];
    const results = await Promise.all(
      arms.map((_, k) =>
        run(i, arms[(i + k) % 3]).catch(() => ({ i, arm: arms[(i + k) % 3], ok: false, status: 'failed' })),
      ),
    );
    for (const row of results) console.log(JSON.stringify(row));
  }
} finally {
  client.stop();
  setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 1800);
}
