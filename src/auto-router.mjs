import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { invariant } from './errors.mjs';

const models = ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra'];
const usageFields = [
  'input_tokens',
  'cached_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
  'total_tokens',
];
export class AutoRouter {
  constructor(config, db) {
    this.db = db;
    this.base = path.join(config.dataDir, 'auto-receipts');
    this.recover();
    if (config.autoEnabled) {
      const version = spawnSync(config.codexBin, ['--portal-router-version'], {
        encoding: 'utf8',
        timeout: 12_000,
      });
      if (version.status === 0 && version.stdout.trim() === 'portal-step-router-v1') {
        fs.mkdirSync(this.base, { recursive: true, mode: 0o700 });
        this.root = fs.mkdtempSync(path.join(this.base, 'instance-'));
      }
    }
  }

  list(chatId) {
    return this.db.db
      .prepare('SELECT run_id,metadata FROM auto_decisions WHERE chat_id=? ORDER BY rowid')
      .all(chatId)
      .map((row) => ({ run: row.run_id, ...JSON.parse(row.metadata) }));
  }

  recover() {
    if (!fs.existsSync(this.base)) return;
    for (const instance of fs.readdirSync(this.base, { withFileTypes: true })) {
      if (!instance.isDirectory() || !/^instance-[A-Za-z0-9]+$/.test(instance.name)) continue;
      const parent = path.join(this.base, instance.name);
      for (const thread of fs.readdirSync(parent, { withFileTypes: true })) {
        if (!thread.isDirectory() || !/^[a-f0-9-]{36}$/i.test(thread.name)) continue;
        const dir = path.join(parent, thread.name);
        const owner = path.join(dir, 'run');
        if (!fs.existsSync(owner)) continue;
        const run = this.db.getTurnRun(fs.readFileSync(owner, 'utf8'));
        if (run && run.codexThreadId === thread.name) {
          const user = this.db.getUserById(run.userId);
          if (user)
            this.reader(
              { turnRunId: run.id, chat: { id: run.chatId }, project: { id: run.projectId }, user },
              dir,
            )();
        }
      }
      fs.rmSync(parent, { recursive: true, force: true });
    }
  }

  open(active) {
    invariant(
      this.root && /^[a-f0-9-]{36}$/i.test(active.threadId),
      409,
      'AUTO_UNAVAILABLE',
      '逐次路由运行时未就绪。',
    );
    const dir = path.join(this.root, active.threadId);
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'run'), active.turnRunId, { mode: 0o600, flag: 'wx' });
    return this.reader(active, dir);
  }

  reader(active, dir) {
    const file = path.join(dir, 'steps.jsonl');
    let offset = 0,
      executions = 0;
    const read = () => {
      if (!fs.existsSync(file)) return;
      const fd = fs.openSync(file, 'r');
      try {
        const length = fs.fstatSync(fd).size - offset;
        if (!length) return;
        const bytes = Buffer.alloc(length);
        const count = fs.readSync(fd, bytes, 0, length, offset);
        const end = bytes.subarray(0, count).lastIndexOf(10);
        if (end < 0) return;
        for (const line of bytes.subarray(0, end).toString().split('\n')) {
          const item = JSON.parse(line);
          if (
            !['classification', 'execution'].includes(item.kind) ||
            !models.includes(item.model) ||
            typeof item.id !== 'string' ||
            item.id.length > 200
          )
            continue;
          const classifier = item.kind === 'classification';
          const usage =
            item.usage &&
            Object.fromEntries(
              usageFields
                .filter((key) => Number.isSafeInteger(item.usage[key]) && item.usage[key] >= 0)
                .map((key) => [key, item.usage[key]]),
            );
          const meta = {
            failed: item.failed === true,
            kind: item.kind,
            model: item.model,
            actual: !classifier && typeof item.actual === 'string' ? item.actual.slice(0, 120) : null,
            digit: [1, 2, 3].includes(item.digit) ? item.digit : null,
            fallback: ['timeout', 'invalid_output', 'classifier_error'].includes(item.fallback)
              ? item.fallback
              : null,
            ms: Math.max(0, Number(item.ms) || 0),
            usage,
          };
          const id = active.turnRunId + ':' + item.kind + ':' + item.id;
          this.db.db
            .prepare('INSERT OR IGNORE INTO auto_decisions(id,run_id,chat_id,metadata) VALUES(?,?,?,?)')
            .run(id, active.turnRunId, active.chat.id, JSON.stringify(meta));
          if (!classifier && !meta.failed) executions++;
          const ledger = this.db.tokenUsage;
          ledger.start({
            id,
            user: active.user,
            projectId: active.project.id,
            chatId: active.chat.id,
            runId: active.turnRunId,
            model: classifier ? 'gpt-6-luna' : item.model,
            kind: classifier ? 'classifier' : 'root',
            effort: classifier ? 'none' : 'medium',
          });
          if (usage)
            ledger.sample(
              id,
              {
                inputTokens: usage.input_tokens,
                outputTokens: usage.output_tokens,
                cachedInputTokens: usage.cached_input_tokens,
                reasoningOutputTokens: usage.reasoning_output_tokens,
                totalTokens: usage.total_tokens,
              },
              'gpt',
            );
          ledger.finish(id, !usage);
        }
        offset += end + 1;
      } finally {
        fs.closeSync(fd);
      }
    };
    let failure;
    const timer = setInterval(() => {
      try {
        read();
      } catch (e) {
        failure = e;
      }
    }, 250);
    return () => {
      clearInterval(timer);
      try {
        read();
        return !failure && executions > 0;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    };
  }

  close() {
    if (this.root) fs.rmSync(this.root, { recursive: true, force: true });
  }
}
