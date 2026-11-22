import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildSeatbeltProfile } from './sandbox.mjs';

const adapter = fileURLToPath(new URL('../bin/compare-provider.py', import.meta.url));
const hashes = {
  'compare.py': '8b656fbef956930089706d741b25c7fe4cdf1283f85507e9dbc2a1a7549e1a94',
  'codex_worker.py': '108a7901458c3136203f306d5bf3304dd86f6f0ca11bb6c996ffbb924541c29d',
  'codex_text_runtime.py': 'd5fda542b3444a4a323deb28ba5a148aa545f7c916102daae22576bb5ea3afc9',
  'native_host.py': '5fb5e8872c69b80a3fd8d64af33d3e653e8b555b01d1f1cc729cc6a2f7951c1d',
};

export function loadCompareModules(root) {
  if (!root) return null;
  try {
    const modules = {};
    for (const [name, hash] of Object.entries(hashes)) {
      const bytes = fs.readFileSync(path.join(root, 'app', name));
      if (createHash('sha256').update(bytes).digest('hex') !== hash) return null;
      modules[name] = bytes;
    }
    return modules;
  } catch {
    return null;
  }
}

export async function runCompareWorker(modules, target, input, signal) {
  signal.throwIfAborted();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'portal-compare-')));
  try {
    for (const [name, bytes] of Object.entries(modules))
      fs.writeFileSync(path.join(dir, name), bytes, { mode: 0o600 });
    fs.copyFileSync(adapter, path.join(dir, 'worker.py'));
    const env = { HOME: os.homedir(), PATH: process.env.PATH, LANG: 'en_US.UTF-8', TMPDIR: dir };
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    let args = ['/usr/bin/python3', '-IB', path.join(dir, 'worker.py'), target, dir, dir];
    if (['minimax', 'deepseek'].includes(target)) {
      const providerRoot = path.join(os.homedir(), '.config/panelize-local');
      const keyName = target === 'minimax' ? 'MINIMAX_API_KEY' : 'DEEPSEEK_API_KEY';
      try {
        env[keyName] =
          process.env[keyName] || fs.readFileSync(path.join(providerRoot, target + '.key'), 'utf8').trim();
      } catch {
        return { status: 'unavailable' };
      }
      const dsh = path.join(os.homedir(), '.local/share/panelize-local/dsh');
      if (target === 'deepseek') env.PANELIZE_DSH = path.join(dsh, 'node_modules/.bin/dsh');
      env.HOME = dir;
      const readableRoots = target === 'deepseek' ? [dsh] : [];
      const readableMetadataPaths = ['/', '/Library', '/var'];
      for (const root of [dir, ...readableRoots]) {
        for (let part = root; part !== '/'; part = path.dirname(part)) readableMetadataPaths.push(part);
      }
      // /usr/bin/python3 is the xcrun launcher; running it inside Seatbelt would
      // require write access to the operator's cache outside the attempt directory.
      const python = '/Library/Developer/CommandLineTools/usr/bin/python3';
      if (fs.existsSync(python)) args[0] = python;
      const profile = buildSeatbeltProfile({
        writableRoots: [dir],
        readableRoots,
        readableMetadataPaths,
        networkAccess: true,
      });
      args = ['/usr/bin/sandbox-exec', '-p', profile, ...args];
    }
    return await new Promise((resolve) => {
      const child = spawn(args[0], args.slice(1), {
        cwd: dir,
        env,
        detached: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const stop = () => {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {}
      };
      const timeout = setTimeout(stop, 245_000);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      const parts = [];
      let size = 0;
      child.stdout.on('data', (bytes) => {
        size += bytes.length;
        if (size > 2_000_000) stop();
        else parts.push(bytes);
      });
      child.stdin.on('error', () => {});
      child.on('error', () => resolve({ status: 'unavailable' }));
      child.on('close', (code) => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', stop);
        stop(); // Reap descendants that outlived their provider CLI.
        try {
          if (code === 0) return resolve(JSON.parse(Buffer.concat(parts).toString()));
        } catch {}
        resolve({ status: 'uncertain' });
      });
      child.stdin.end(input);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
