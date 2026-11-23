import { EventEmitter } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { invariant } from './errors.mjs';
import { loadCompareModules, runCompareWorker } from './compare-worker.mjs';

export const targets = Object.freeze({
  deepseek: 'deepseek-flash',
  minimax: 'MiniMax-M3',
  doubao: null,
  codex: 'gpt-6.2-sol',
});
const uid = /^[a-f0-9-]{36}$/i;
const maxInput = 120_000;

const doubaoReasons = new Set(['no_editor', 'tab_unready', 'send_unconfirmed', 'fill_failed', 'existing_content']);

export class BossComparisons extends EventEmitter {
  constructor({ db, workspace, config }, worker = runCompareWorker) {
    super();
    this.sql = db.db;
    this.db = db;
    this.workspace = workspace;
    this.modules = loadCompareModules(config.panelizeRoot);
    this.worker = worker;
    this.active = new Map();
    this.sql.exec(
      `UPDATE compare_attempts SET status='uncertain', finished=unixepoch()*1000 WHERE status='running'`,
    );
  }

  authorize(chat, user) {
    const project = this.db.getProjectForUser(chat.projectId, user.id);
    invariant(
      user.role === 'admin' &&
        user.status === 'active' &&
        chat.userId === user.id &&
        project?.accessId === chat.projectAccessId &&
        project.accessKind === 'owner' &&
        project.projectType === 'standard' &&
        chat.purpose === 'normal' &&
        !chat.taskId,
      403,
      'COMPARE_FORBIDDEN',
      '对比仅对老板本人普通项目的独立对话开放。',
    );
    return project;
  }

  busy(chatId) {
    return this.sql
      .prepare(
        "SELECT 1 FROM compare_attempts a JOIN compare_batches b ON b.id=a.batch_id WHERE b.chat_id=? AND a.status='running' LIMIT 1",
      )
      .get(chatId);
  }

  projectBusy(projectId) {
    return this.sql
      .prepare(
        "SELECT 1 FROM chats c JOIN compare_batches b ON b.chat_id=c.id JOIN compare_attempts a ON a.batch_id=b.id WHERE c.project_id=? AND a.status='running' LIMIT 1",
      )
      .get(projectId);
  }

  list(chatId) {
    return this.sql
      .prepare('SELECT id,question,paths,created FROM compare_batches WHERE chat_id=? ORDER BY rowid DESC')
      .all(chatId)
      .map((row) => ({
        ...row,
        paths: JSON.parse(row.paths),
        attempts: this.sql
          .prepare(
            'SELECT id,target,requested,status,reason,answer,actual,source,started,finished FROM compare_attempts WHERE batch_id=? ORDER BY rowid',
          )
          .all(row.id),
      }));
  }

  capacity(user, chatId) {
    const row = this.sql
      .prepare(
        "SELECT count(DISTINCT c.id) AS n FROM chats c JOIN compare_batches b ON b.chat_id=c.id JOIN compare_attempts a ON a.batch_id=b.id WHERE c.user_id=? AND c.id<>? AND a.status='running'",
      )
      .get(user.id, chatId);
    invariant(row.n < user.maxConcurrentTurns, 429, 'COMPARE_CAPACITY', '已达到对比任务并发上限。');
  }

  start(chat, user, body) {
    const project = this.authorize(chat, user);
    invariant(
      this.modules && user.networkAccess && chat.workbenchMode === 'compare',
      409,
      'COMPARE_DISABLED',
      '请检查对比模式、执行器及联网权限。',
    );
    const { id, question, paths = [], providers } = body;
    invariant(
      typeof id === 'string' &&
        uid.test(id) &&
        typeof question === 'string' &&
        question.trim() &&
        Array.isArray(providers) &&
        providers.length > 0 &&
        providers.length <= 4 &&
        new Set(providers).size === providers.length &&
        providers.every((t) => typeof t === 'string' && Object.hasOwn(targets, t)) &&
        Array.isArray(paths) &&
        paths.length <= 32 &&
        paths.every((p) => typeof p === 'string' && p.length <= 1024),
      400,
      'INVALID_COMPARE',
      '请填写问题并选择有效目标与材料。',
    );
    const digest = createHash('sha256')
      .update(JSON.stringify([question, paths, providers]))
      .digest('hex');
    const old = this.sql.prepare('SELECT chat_id,digest FROM compare_batches WHERE id=?').get(id);
    if (old) {
      invariant(
        old.chat_id === chat.id && old.digest === digest,
        409,
        'COMPARE_ID_CONFLICT',
        '请求编号已被其他输入使用。',
      );
      return id;
    }
    this.capacity(user, chat.id);
    invariant(!this.busy(chat.id), 409, 'COMPARE_BUSY', '本对话仍有对比任务。');
    invariant(Buffer.byteLength(question) <= maxInput, 413, 'COMPARE_TOO_LARGE', '问题超过 120000 字节。');
    let input = question;
    for (const name of paths) {
      const { buffer } = this.workspace.readBuffer(project, name, maxInput);
      let value;
      try {
        value = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      } catch {}
      invariant(value !== undefined && !value.includes('\0'), 415, 'COMPARE_TEXT_ONLY', '仅支持 UTF-8 文本。');
      input += '\n\n【材料 ' + name + '】\n' + value;
      invariant(
        Buffer.byteLength(input) <= maxInput,
        413,
        'COMPARE_TOO_LARGE',
        `输入已达 ${Buffer.byteLength(input)} 字节，上限 120000 字节，请缩减材料。`,
      );
    }
    invariant(
      Buffer.byteLength(input) <= maxInput,
      413,
      'COMPARE_TOO_LARGE',
      '输入超过 120000 字节，请缩短问题。',
    );
    const jobs = providers.map((target) => ({ target, id: randomUUID() }));
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      this.sql
        .prepare(
          'INSERT INTO compare_batches(id,chat_id,digest,question,paths,input,created) VALUES(?,?,?,?,?,?,?)',
        )
        .run(id, chat.id, digest, question, JSON.stringify(paths), input, Date.now());
      for (const job of jobs) this.insertAttempt(id, job.target, job.id);
      this.sql.exec('COMMIT');
    } catch (error) {
      this.sql.exec('ROLLBACK');
      throw error;
    }
    for (const job of jobs) this.dispatch(chat, user, job, input);
    return id;
  }

  insertAttempt(batch, target, id) {
    this.sql
      .prepare(
        "INSERT INTO compare_attempts(id,batch_id,target,requested,status,started) VALUES(?,?,?,?,'running',?)",
      )
      .run(id, batch, target, targets[target], Date.now());
  }

  retry(chat, user, batch, target, id) {
    this.authorize(chat, user);
    invariant(
      this.modules && user.networkAccess && chat.workbenchMode === 'compare',
      409,
      'COMPARE_DISABLED',
      '对比模式不可用。',
    );
    invariant(typeof id === 'string' && uid.test(id), 400, 'INVALID_COMPARE', '缺少重试编号。');
    const row = this.sql.prepare('SELECT input FROM compare_batches WHERE id=? AND chat_id=?').get(batch, chat.id);
    invariant(row, 404, 'NOT_FOUND', '没有这个批次。');
    const old = this.sql.prepare('SELECT batch_id,target FROM compare_attempts WHERE id=?').get(id);
    if (old) {
      invariant(old.batch_id === batch && old.target === target, 409, 'COMPARE_ID_CONFLICT', '请求编号已使用。');
      return;
    }
    const last = this.sql
      .prepare('SELECT status FROM compare_attempts WHERE batch_id=? AND target=? ORDER BY rowid DESC LIMIT 1')
      .get(batch, target);
    invariant(
      last && !['running', 'completed'].includes(last.status),
      409,
      'COMPARE_RETRY',
      '仅可补跑未完成的目标。',
    );
    this.capacity(user, chat.id);
    this.insertAttempt(batch, target, id);
    this.dispatch(chat, user, { id, target }, row.input);
  }

  dispatch(chat, user, job, input) {
    const controller = new AbortController();
    const entry = { controller, chatId: chat.id };
    this.active.set(job.id, entry);
    this.emit(chat.id);
    const check = () => {
      try {
        const current = this.db.getUserById(user.id);
        this.authorize(this.db.getChat(chat.id), current);
        if (!current.networkAccess) controller.abort();
      } catch {
        controller.abort();
      }
    };
    const guard = setInterval(check, 1000);
    entry.done = Promise.resolve()
      .then(() => this.worker(this.modules, job.target, input, controller.signal))
      .catch(() => ({ status: 'uncertain' }))
      .then((result) => {
        const status = controller.signal.aborted ? 'stopped_uncertain' : result.status;
        const ok = status === 'completed' && typeof result.answer === 'string' && result.answer.trim();
        const finalStatus = ok
          ? 'completed'
          : ['unavailable', 'awaiting_connection', 'quota_exhausted', 'not_sent', 'stopped_uncertain'].includes(
                status,
              )
            ? status
            : 'uncertain';
        this.sql
          .prepare('UPDATE compare_attempts SET status=?,reason=?,answer=?,actual=?,source=?,finished=? WHERE id=?')
          .run(
            finalStatus,
            job.target === 'doubao' && finalStatus === 'not_sent' &&
              doubaoReasons.has(result.reason) ? result.reason : null,
            ok ? result.answer : null,
            ok && Array.isArray(result.actual) ? result.actual.join(', ') : null,
            ok && job.target === 'doubao' && /^https:\/\/www\.doubao\.com\/chat\//.test(result.source)
              ? result.source
              : null,
            Date.now(),
            job.id,
          );
      })
      .finally(() => {
        clearInterval(guard);
        this.active.delete(job.id);
        this.emit(chat.id);
      });
  }

  stop(chatId, batch) {
    for (const row of this.sql
      .prepare(
        'SELECT a.id FROM compare_attempts a JOIN compare_batches b ON b.id=a.batch_id WHERE b.chat_id=? AND b.id=?',
      )
      .all(chatId, batch)) {
      this.active.get(row.id)?.controller.abort();
    }
  }

  shutdown() {
    const entries = [...this.active.values()];
    for (const { controller } of entries) controller.abort();
    return Promise.allSettled(entries.map((entry) => entry.done));
  }
}
