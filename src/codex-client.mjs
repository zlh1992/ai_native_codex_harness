import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSeatbeltProfile } from './sandbox.mjs';

export const PORTAL_MEMORY_CONFIG = Object.freeze({
  features: Object.freeze({ memories: false }),
  memories: Object.freeze({ generate_memories: false, use_memories: false }),
});

function rpcError(value) {
  const error = new Error(value?.message || 'Codex app-server 请求失败。');
  error.code = value?.code;
  error.data = value?.data;
  return error;
}

// 比较两个路径是否指向同一目录（macOS 的 /var 与 /private/var 符号链接要用 realpath 归一）。
function samePath(left, right) {
  const real = (p) => {
    try { return fs.realpathSync(p); } catch { return path.resolve(p); }
  };
  return real(left) === real(right);
}

// 私有 CODEX_HOME 只承载本项目 app-server 的 thread 历史与模型清单；上游登录凭据用符号链接
// 复用老板本机 ChatGPT 登录，既保持“单上游登录”，也避免两份 refresh token 互相踢出。
export function bootstrapPrivateCodexHome(codexHome, sharedHome = os.homedir()) {
  const shared = path.join(sharedHome, '.codex');
  if (samePath(codexHome, shared)) {
    // 与桌面 Codex 共用家目录时，本进程 pin 的 CLI 会按自己的 client_version 覆写
    // models_cache.json，抹掉桌面正在使用的模型元数据；这里 fail closed，不回退。
    const error = new Error(`拒绝使用与桌面 Codex 共用的 CODEX_HOME=${codexHome}；请使用项目私有目录（默认 $DATA_DIR/codex-home）。`);
    error.code = 'CODEX_HOME_SHARED_WITH_DESKTOP';
    throw error;
  }
  fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  fs.chmodSync(codexHome, 0o700);
  const source = shared;
  for (const name of ['auth.json', 'installation_id']) {
    const target = path.join(codexHome, name);
    if (fs.existsSync(target)) continue;
    if (!fs.existsSync(path.join(source, name))) continue;
    fs.symlinkSync(path.join(source, name), target);
  }
  if (!fs.existsSync(path.join(codexHome, 'auth.json'))) {
    const error = new Error(`私有 CODEX_HOME ${codexHome} 缺少上游登录凭据，且 ${source}/auth.json 不存在。`);
    error.code = 'CODEX_HOME_UNAUTHENTICATED';
    throw error;
  }
  return codexHome;
}

export class CodexAppServerClient extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.process = null;
    this.pending = new Map();
    this.nextId = 1;
    this.startPromise = null;
    this.started = false;
    this.stopping = false;
    this.lastError = null;
  }

  async start() {
    if (this.started) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.#start()
      .catch((error) => {
        this.lastError = error;
        throw error;
      })
      .finally(() => { this.startPromise = null; });
    return this.startPromise;
  }

  async #start() {
    const disabledFeatures = [
      'apps', 'plugins', 'shell_tool', 'unified_exec', 'view_image', 'browser_use',
      'in_app_browser', 'computer_use', 'image_generation',
      'workspace_dependencies', 'skill_search', 'web_search', 'memories',
    ];
    const args = [
      'app-server', '--stdio',
      '-c', `model_provider="${this.config.codexModelProvider}"`,
      '-c', `model_providers.${this.config.codexModelProvider}={name="OpenAI HTTPS",base_url="${this.config.chatgptCodexBaseUrl}",wire_api="responses",requires_openai_auth=true,supports_websockets=false}`,
      '-c', 'agents.enabled=true',
      '-c', `agents.max_concurrent_threads_per_session=${this.config.maxSubagentsPerRoot}`,
      '-c', `agents.default_subagent_model="${this.config.subagentModel}"`,
      '-c', 'agents.default_subagent_reasoning_effort="medium"',
      '-c', 'memories.generate_memories=false',
      '-c', 'memories.use_memories=false',
    ];
    for (const role of this.config.searchOnly ? [] : ['default', 'worker', 'explorer']) {
      args.push('-c', `agents.${role}.description="Portal-managed Luna subagent"`);
      args.push('-c', `agents.${role}.config_file="${this.config.portalAgentConfig}"`);
    }
    for (const feature of disabledFeatures) {
      if (this.config.searchOnly && !this.config.summaryOnly && feature === 'web_search') continue;
      args.push('--disable', feature);
    }
    if (this.config.searchOnly) args.push('-c', `web_search="${this.config.summaryOnly ? 'disabled' : 'live'}"`, '-c', 'agents.enabled=false',
      '--disable', 'remote_plugin', '--disable', 'tool_suggest');
    this.stopping = false;
    this.lastError = null;
    // App Server authenticates from local Codex state and does not need Portal,
    // Cloudflare, Git, CI, or arbitrary developer secrets from the web process.
    const childEnv = {};
    for (const key of [
      'HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'SHELL', 'TERM',
      'CODEX_HOME', 'XDG_CONFIG_HOME', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
      'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
    ]) {
      if (process.env[key] !== undefined) childEnv[key] = process.env[key];
    }
    childEnv.HOME ||= os.homedir();
    // 默认使用项目私有 CODEX_HOME，不回落 ~/.codex：本进程 pin 的 CLI 版本会按自己的
    // client_version 重写 models_cache.json，共用桌面 Codex 的家目录会污染其模型元数据。
    childEnv.CODEX_HOME ||= this.config.codexHome || path.join(childEnv.HOME, '.codex');
    if (!this.config.searchOnly && this.config.autoRouteRoot) childEnv.PORTAL_ROUTE_DIR = this.config.autoRouteRoot;
    let binary = this.config.codexBin;
    let spawnArgs = args;
    if (!this.config.searchOnly) bootstrapPrivateCodexHome(childEnv.CODEX_HOME, childEnv.HOME);
    if (this.config.searchOnly) {
      // Dedicated search process sees only its disposable auth/state directory,
      // never the Portal database, workspaces, DSH sessions or user Codex home.
      for (const key of Object.keys(childEnv)) delete childEnv[key];
      Object.assign(childEnv, { HOME: this.config.rootDir, CODEX_HOME: this.config.rootDir,
        TMPDIR: this.config.rootDir, PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin', LANG: 'en_US.UTF-8' });
      const metadata = [];
      for (let dir = path.dirname(this.config.codexBin); ; dir = path.dirname(dir)) { metadata.push(dir); if (dir === path.dirname(dir)) break; }
      for (let dir = this.config.rootDir; ; dir = path.dirname(dir)) { metadata.push(dir); if (dir === path.dirname(dir)) break; }
      const nodeRuntimeDir = path.dirname(process.execPath);
      const scriptFixture = /\.(?:c|m)?js$/u.test(this.config.codexBin);
      if (scriptFixture) {
        for (let dir = nodeRuntimeDir; ; dir = path.dirname(dir)) { metadata.push(dir); if (dir === path.dirname(dir)) break; }
      }
      const profile = buildSeatbeltProfile({ writableRoots: [this.config.rootDir],
        readableRoots: [path.dirname(this.config.codexBin), ...(scriptFixture ? [nodeRuntimeDir] : [])],
        readableMetadataPaths: metadata, networkAccess: true });
      binary = '/usr/bin/sandbox-exec';
      spawnArgs = ['-p', profile, ...(scriptFixture ? [process.execPath, this.config.codexBin] : [this.config.codexBin]), ...args];
    }
    this.process = spawn(binary, spawnArgs, {
      cwd: this.config.rootDir,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.process.stderr.setEncoding('utf8');
    this.process.stderr.on('data', (chunk) => {
      const value = String(chunk).trim();
      if (value) this.emit('log', { level: 'warn', message: value.slice(0, 4000) });
    });
    this.process.on('exit', (code, signal) => {
      const error = this.lastError || new Error(`Codex app-server 已退出 (code=${code}, signal=${signal})`);
      this.lastError = error;
      this.started = false;
      for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
      this.pending.clear();
      this.emit('exit', error);
    });
    readline.createInterface({ input: this.process.stdout }).on('line', (line) => this.#handleLine(line));
    const initialized = await this.request('initialize', {
      clientInfo: { name: 'codex_harness_remote', title: 'Codex Harness Remote', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    }, 30_000);
    const versionMarker = `/${this.config.codexCliVersion} `;
    if (!String(initialized.userAgent || '').includes(versionMarker)) {
      const actual = String(initialized.userAgent || 'unknown');
      const error = new Error(`Codex 协议版本不匹配：需要 ${this.config.codexCliVersion}，实际 ${actual}`);
      error.code = 'CODEX_PROTOCOL_VERSION_MISMATCH';
      this.lastError = error;
      try { this.process?.kill('SIGTERM'); } catch { /* already stopped */ }
      throw error;
    }
    this.notify('initialized', {});
    const effective = await this.request('config/read', { includeLayers: false }, 15_000);
    const memories = effective?.config?.memories;
    const features = effective?.config?.features;
    if (features?.memories !== false || memories?.generate_memories !== false || memories?.use_memories !== false) {
      const error = new Error('Codex 原生长期记忆未被完全关闭；Portal 拒绝进入 ready。');
      error.code = 'CODEX_NATIVE_MEMORY_ENABLED';
      this.lastError = error;
      try { this.process?.kill('SIGTERM'); } catch { /* already stopped */ }
      throw error;
    }
    if (this.config.searchOnly && (effective?.config?.web_search !== (this.config.summaryOnly ? 'disabled' : 'live') || Object.values(effective?.config?.mcp_servers || {}).some((server) => server.enabled !== false))) {
      const error = new Error('专用搜索配置不符合隔离要求。');
      error.code = 'CODEX_SEARCH_CONFIG_UNSAFE';
      this.lastError = error;
      this.stop();
      throw error;
    }
    this.started = true;
    this.emit('ready');
  }

  #handleLine(line) {
    let message;
    try { message = JSON.parse(line); } catch {
      this.emit('log', { level: 'warn', message: `忽略 app-server 非 JSON 输出: ${String(line).slice(0, 500)}` });
      return;
    }
    if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(rpcError(message.error));
      else pending.resolve(message.result);
      return;
    }
    if (message.method && message.id !== undefined) this.emit('serverRequest', message);
    else if (message.method) this.emit('notification', message);
  }

  write(message) {
    if (!this.process?.stdin?.writable) throw this.lastError || new Error('Codex app-server 尚未就绪。');
    this.process.stdin.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params = {}, timeoutMs = this.config.codexRequestTimeoutMs) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex app-server 请求超时: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try { this.write({ method, id, params }); } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  notify(method, params = {}) { this.write({ method, params }); }
  respond(id, result) { this.write({ id, result }); }
  respondError(id, code, message) { this.write({ id, error: { code, message } }); }

  stop() {
    this.stopping = true;
    try { this.process?.kill('SIGTERM'); } catch { /* already stopped */ }
  }
}
