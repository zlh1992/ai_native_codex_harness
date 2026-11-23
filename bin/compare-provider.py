"""Portal adapter for one pinned panelize_local target. Only structured receipts on stdout."""
import json
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace


def run(args, text, env, cwd, timeout, secrets=()):
    # All descendants belong to the Portal attempt's process group.
    if args[0] == 'claude':
        env['CLAUDE_CODE_TMPDIR'] = str(cwd)
        env['CLAUDE_TMPDIR'] = str(cwd)
    process = subprocess.run(args, input=text, text=True, cwd=cwd, env=env,
                             capture_output=True, timeout=timeout, check=True)
    return process.stdout


def main():
    target, modules, directory = sys.argv[1:]
    sys.path.insert(0, modules)
    import compare
    import codex_text_runtime as runtime
    work = Path(directory).resolve()
    query = sys.stdin.read()
    compare.run_process = run
    if target == 'codex':
        # The agent can use hosted web search. Local tools see only the empty work
        # directory and system runtime under a named, network-denied profile.
        home = work / 'agent-home'
        home.mkdir(mode=0o700)
        auth = Path.home() / '.codex' / 'auth.json'
        if json.loads(auth.read_text()).get('auth_mode') != 'chatgpt':
            return dict(status='unavailable')
        (home / 'auth.json').symlink_to(auth)
        (home / 'config.toml').write_text(
            'default_permissions = "research"\n[permissions.research.filesystem]\n'
            '":minimal" = "read"\n":project_roots" = "read"\n'
            '[permissions.research.network]\nenabled = false\n')
        project = work / 'empty-project'
        project.mkdir()
        result = work / 'answer.txt'
        args = [runtime.resolve_codex(), '-a', 'never', 'exec', '--ephemeral',
                '--skip-git-repo-check', '--ignore-rules', *runtime.DISABLE_ARGS,
                '--disable', 'apps', '--disable', 'multi_agent', '--disable', 'in_app_browser',
                '-c', 'web_search="live"', '-c', 'model_reasoning_effort="high"',
                '-m', 'gpt-6.2-sol', '--json', '-o', str(result), '-']
        env = runtime.clean_env(home)
        output = run(args, query, env, project, 240)
        compare.codex_worker.agent_tools(output.splitlines())
        answer, meta = result.read_text(), {}
    else:
        options = SimpleNamespace(minimax_model='MiniMax-M3', deepseek_model='deepseek-flash',
                                  magpie_model=None, timeout=240)
        answer, meta = compare.call(target, query, options, work)
    if not isinstance(answer, str) or not answer.strip():
        raise ValueError('empty answer')
    return dict(status='completed', answer=answer, source=meta.get('source'),
                actual=meta.get('model_usage'))


if __name__ == '__main__':
    try:
        result = main()
    except Exception as exc:
        # Provider diagnostics can echo the question, file bodies or credentials.
        detail = str(exc)
        if isinstance(exc, subprocess.CalledProcessError):
            detail = (exc.stderr or '') + (exc.stdout or '')
        unsent = next((code for fragment, code in (
            ('未找到输入框', 'no_editor'), ('豆包新标签页未就绪', 'tab_unready'),
            ('未确认填充内容', 'send_unconfirmed'), ('填充失败', 'fill_failed'),
            ('新会话已有消息', 'existing_content')) if detail.startswith(fragment)), None)
        if any(word in detail.lower() for word in ('insufficient balance', 'quota exceeded', 'insufficient_quota', '额度不足')):
            result = dict(status='quota_exhausted')
        elif sys.argv[1] == 'doubao' and isinstance(exc, ValueError) and unsent:
            result = dict(status='not_sent', reason=unsent)
        elif '豆包扩展未连接' in detail:
            result = dict(status='awaiting_connection')
        elif isinstance(exc, FileNotFoundError) or str(exc).startswith('请配置 '):
            result = dict(status='unavailable')
        else:
            result = dict(status='uncertain')
    print(json.dumps(result, ensure_ascii=False))
