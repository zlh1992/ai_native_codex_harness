import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HarnessDatabase } from '../src/db.mjs';
import { WorkspaceService } from '../src/fs-service.mjs';
import { BossComparisons } from '../src/boss-comparisons.mjs';
import { AutoRouter } from '../src/auto-router.mjs';

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-modes-test-'));
  const config = {
    dataDir: base,
    databasePath: base + '/db',
    workspacesRoot: base + '/work',
    treesRoot: base + '/trees',
    runtimeRoot: base + '/runtime',
    trashRoot: base + '/trash',
    uploadMaxBytes: 150000,
  };
  const db = new HarnessDatabase(config),
    workspace = new WorkspaceService(config);
  const user = db.createUser({
    username: 'modeboss',
    displayName: 'Boss',
    passwordHash: 'fixture',
    role: 'admin',
    networkAccess: true,
    maxProjects: 4,
    maxStorageBytes: 10 ** 7,
    maxConcurrentTurns: 2,
  });
  const created = db.createProject({ userId: user.id, slug: 'modes', name: 'Modes' });
  workspace.createProject(created);
  const project = db.getProjectForUser(created.id, user.id);
  const initial = db.createChat({
    projectId: project.id,
    userId: user.id,
    projectAccessId: project.accessId,
    treePath: project.treePath,
    title: 'Modes',
  });
  assert.equal(initial.workbenchMode, 'default');
  db.updateChat(initial.id, { workbenchMode: 'compare' });
  t.after(() => {
    db.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  return { db, workspace, config, user, project, chat: db.getChat(initial.id) };
}

test('comparison snapshots, authorization, idempotency and independent attempts', async (t) => {
  const f = fixture(t),
    seen = [];
  const comparisons = new BossComparisons(f, async (_modules, target, input) => {
    seen.push(input);
    return target === 'doubao' && seen.length <= 2
      ? { status: 'awaiting_connection' }
      : { status: 'completed', answer: 'verified' };
  });
  comparisons.modules = {};
  fs.writeFileSync(path.join(f.workspace.projectRoot(f.project), 'note.txt'), 'selected');
  const body = { id: randomUUID(), question: 'fixture', paths: ['note.txt'], providers: ['deepseek', 'doubao'] };
  assert.throws(() => comparisons.start(f.chat, { ...f.user, role: 'user' }, body));
  assert.throws(() => comparisons.start(f.chat, { ...f.user, networkAccess: false }, body));
  assert.throws(() => comparisons.start(f.chat, f.user, { ...body, question: '测'.repeat(40001) }));
  assert.equal(comparisons.start(f.chat, f.user, body), body.id);
  comparisons.start(f.chat, f.user, body);
  assert.throws(() => comparisons.start(f.chat, f.user, { ...body, question: 'other' }));
  await Promise.all([...comparisons.active.values()].map((x) => x.done));
  fs.writeFileSync(path.join(f.workspace.projectRoot(f.project), 'note.txt'), 'modified');
  const retry = randomUUID();
  comparisons.retry(f.chat, f.user, body.id, 'doubao', retry);
  comparisons.retry(f.chat, f.user, body.id, 'doubao', retry);
  await Promise.all([...comparisons.active.values()].map((x) => x.done));
  assert.equal(new Set(seen).size, 1);
  assert.match(seen[0], /selected/);
  assert.deepEqual(
    comparisons.list(f.chat.id)[0].attempts.map((x) => x.status),
    ['completed', 'awaiting_connection', 'completed'],
  );
  f.db.db.prepare("UPDATE compare_attempts SET status='running' WHERE id=?").run(retry);
  const recovered = new BossComparisons(f, () => assert.fail('replayed uncertain delivery'));
  assert.equal(recovered.list(f.chat.id)[0].attempts.at(-1).status, 'uncertain');
});

test('only a confirmed unsent Doubao attempt exposes a known delivery reason', async (t) => {
  const f = fixture(t);
  let result = { status: 'not_sent', reason: 'send_unconfirmed' };
  const comparisons = new BossComparisons(f, async () => result);
  comparisons.modules = {};
  const batch = { id: randomUUID(), question: 'fixture', paths: [], providers: ['deepseek', 'doubao'] };
  comparisons.start(f.chat, f.user, batch);
  await Promise.all([...comparisons.active.values()].map(entry => entry.done));
  const attempts = () => comparisons.list(f.chat.id)[0].attempts;
  assert.deepEqual(attempts().map(row => row.reason), [null, 'send_unconfirmed']);
  for (const next of [{ status: 'not_sent', reason: 'upstream diagnostic' },
                      { status: 'uncertain', reason: 'send_unconfirmed' }]) {
    result = next;
    comparisons.retry(f.chat, f.user, batch.id, 'doubao', randomUUID());
    await Promise.all([...comparisons.active.values()].map(entry => entry.done));
    assert.equal(attempts().at(-1).reason, null);
  }
});

test('recovery imports private per-request receipts once and keeps unknown usage missing', (t) => {
  const f = fixture(t),
    router = new AutoRouter(f.config, f.db);
  const thread = randomUUID(),
    run = f.db.createTurnRun({ chat: f.chat, project: f.project, userId: f.user.id, mode: 'edit' });
  f.db.updateTurnRun(run.id, { codexThreadId: thread });
  const dir = path.join(router.base, 'instance-fixture', thread);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'run'), run.id);
  const meta = {
    kind: 'classification',
    id: randomUUID(),
    digit: null,
    fallback: 'timeout',
    model: 'gpt-6.2-sol',
    ms: 3000,
  };
  const receipt = JSON.stringify(meta) + '\n';
  fs.writeFileSync(path.join(dir, 'steps.jsonl'), receipt + receipt);
  router.recover();
  assert.equal(router.list(f.chat.id).length, 1);
  assert.equal(router.list(f.chat.id)[0].fallback, 'timeout');
  assert.equal(f.db.db.prepare('SELECT reported FROM token_usage_calls WHERE run_id=?').get(run.id).reported, 0);
  assert.equal(fs.existsSync(dir), false);
});
