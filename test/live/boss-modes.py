"""Isolated macOS Chrome acceptance. Uses configured real provider accounts for synthetic tasks."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.request
from urllib.parse import urlparse, parse_qs

from minimax_fixture import DISPLAY_MODEL, minimax_fixture

from playwright.sync_api import sync_playwright


def doubao_browser():
    # Native Messaging is attached to the signed-in Chrome. A second (headless)
    # Chrome hosts the Portal, so resolving the application by name is ambiguous.
    sock = Path.home()/'.config/panelize-local/doubao.sock'
    host = subprocess.check_output(['lsof','-t',str(sock)],text=True).splitlines()[0]
    parent = int(subprocess.check_output(['ps','-p',host,'-o','ppid='],text=True))
    exe = subprocess.check_output(['ps','-p',str(parent),'-o','comm='],text=True).strip()
    if not exe.endswith('/Google Chrome.app/Contents/MacOS/Google Chrome'):
        raise RuntimeError('The Doubao host is not attached to desktop Chrome')
    return parent


def chrome_tabs(pid, existing=None):
    script = ('const app = Application('+str(pid)+'); const windows = app.windows(); '
              'const prev='+json.dumps(existing)+'; '
              'if (prev===null) JSON.stringify(windows.flatMap(w=>w.tabs().map(t=>t.id()))); '
              'else {let selected=false; for (const w of windows) {const tabs=w.tabs(); '
              'const i=tabs.findIndex(t=>!prev.includes(t.id()) && t.url().startsWith("https://www.doubao.com/chat")); '
              'if(i>=0){w.activeTabIndex=i+1;app.activate();selected=true;break}} JSON.stringify(selected)}')
    result = subprocess.run(['osascript','-l','JavaScript','-e',script],capture_output=True,text=True,timeout=8,check=True)
    return json.loads(result.stdout)


def wait_turn(db, chat_id, previous=None):
    for _ in range(180):
        row = db.execute('select id,status from turn_runs where chat_id=? order by rowid desc limit 1',(chat_id,)).fetchone()
        if row and row[0] != previous and row[1] in ('completed','failed','cancelled','interrupted'):
            assert row[1] == 'completed', 'turn ended with ' + row[1]
            return row[0]
        time.sleep(1)
    raise AssertionError('turn did not complete before the deadline')


def visible_answer(page, expected):
    page.locator('#message-list .message.assistant .message-body').filter(has_text=expected).last.wait_for(timeout=20000)


def selected_ids(page):
    page.wait_for_url(lambda url:bool(parse_qs(urlparse(url).query).get('chat')),timeout=15000)
    params = parse_qs(urlparse(page.url).query)
    return params['project'][0], params['chat'][0]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--codex', type=Path, default=Path(os.getenv('CODEX_BIN','/Applications/ChatGPT.app/Contents/Resources/codex')))
    parser.add_argument('--panelize',type=Path)
    parser.add_argument('--private-only',action='store_true',help='Test only the private DSH model API on this host')
    parser.add_argument('--focus-doubao', action='store_true', help='Select the newly opened Doubao tab during this live check')
    parser.add_argument('--private-backend', choices=['local','minimax-test'],default='local')
    args = parser.parse_args()
    if not args.private_only and not args.panelize:
        parser.error('--panelize is required for the four-mode check')
    repo = Path(__file__).resolve().parents[2]
    private_question = '读取当前项目 acceptance.txt，原样返回其中的校验值。请先调用文件读取工具。'
    with ExitStack() as stack:
        data = stack.enter_context(tempfile.TemporaryDirectory(prefix='portal-mode-live-'))
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        origin = f'http://127.0.0.1:{port}'
        password = secrets.token_urlsafe(24)
        env = {**os.environ, 'HOST':'127.0.0.1','PORT':str(port),'DATA_DIR':data,'DATABASE_PATH':data+'/db',
               'CODEX_HOME':data+'/codex-home','CODEX_BIN':str(args.codex.resolve()),'PORTAL_AUTO_ENABLED':'false' if args.private_only else 'true',
               'PANELIZE_LOCAL_DIR':str(args.panelize.resolve()) if args.panelize else '','ADMIN_USERNAME':'modeboss','ADMIN_PASSWORD':password,
               'COOKIE_SECURE':'false','TRUST_PROXY':'false','PUBLIC_ORIGIN':'','PUBLIC_ORIGINS':'',
               'BOSS_PUBLIC_ORIGIN':'','EMPLOYEE_PUBLIC_ORIGIN':''}
        env['LOCAL_QWEN_ENABLED'] = 'true'
        counts = None
        if args.private_backend == 'minimax-test':
            base, counts = stack.enter_context(minimax_fixture({private_question}))
            env['LOCAL_QWEN_API_KEY_FILE'] = ''
            env.update(LOCAL_QWEN_BASE_URL=base,LOCAL_QWEN_MODEL=DISPLAY_MODEL,LOCAL_QWEN_CONTEXT_WINDOW='65536',LOCAL_QWEN_MAX_TOKENS='2048')
        # Keep ephemeral fixture worktree, runtime and database together even for operators with custom production paths.
        for name in ['WORKSPACES_ROOT','TREES_ROOT','RUNTIME_ROOT','TRASH_ROOT','MEMORY_INDEX_ROOT','LOCAL_SESSIONS_ROOT']:
            env[name] = data+'/'+name.lower()
        with open(os.devnull,'w') as output:
            server = subprocess.Popen(['node','src/server.mjs'],cwd=repo,env=env,stdout=output,stderr=output)
        try:
            local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(120):
                try:
                    if json.load(local.open(origin+'/api/health',timeout=1))['ok']:
                        break
                except OSError:
                    time.sleep(.25)
            with sync_playwright() as pw, sqlite3.connect(data+'/db') as db:
                browser = pw.chromium.launch(executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
                page = browser.new_page()
                errors = []
                page.on('pageerror',lambda exc:errors.append(type(exc).__name__))
                page.goto(origin+'/boss/login')
                page.fill('#login-username','modeboss')
                page.fill('#login-password',password)
                page.click('#login-form button')
                page.wait_for_url(lambda url:'/boss/login' not in url)
                me=page.evaluate("async()=>{const r=await fetch('/api/me'); const m=await r.json(); return {role:m.user.role, auto:m.bossModes?.auto, compare:m.bossModes?.compare}}")
                assert me['role']=='admin'
                assert args.private_only or (me['auto'] and me['compare'])
                page.click('button.nav-button[data-view="workbench"]')
                pid = cid = None
                comparison_ok = True
                if not args.private_only:
                    page.select_option('#boss-mode','default')
                    page.locator('#mode-project-dialog[open]').wait_for()
                    page.select_option('#mode-project','new')
                    page.click('#mode-project-open')
                    page.locator('#prompt-input:enabled').wait_for()
                    pid,cid=selected_ids(page)
                    n=100+secrets.randbelow(500)
                    page.fill('#prompt-input',f'计算 {n} 加 17，仅返回阿拉伯数字。')
                    page.click('#send-button')
                    default_run=wait_turn(db,cid)
                    visible_answer(page,str(n+17))
                    page.reload()
                    visible_answer(page,str(n+17))
                    assert page.locator('#boss-mode').input_value()=='default'
                    assert not db.execute('select 1 from auto_decisions where run_id=?',(default_run,)).fetchone()
                    print('Default: real answer restored, no classifier calls',flush=True)
                    page.select_option('#boss-mode','auto')
                    page.locator('#route-board').wait_for()
                    auto_marker = 'verified-' + secrets.token_hex(4)
                    page.fill('#prompt-input','请调用 workspace_list 核对本合成项目根目录，简短报告核对结果，末行写 ' + auto_marker)
                    page.click('#send-button')
                    auto_run = wait_turn(db,cid,default_run)
                    page.reload()
                    visible_answer(page,auto_marker)
                    page.locator('#route-board li').first.wait_for(state='attached')
                    steps=db.execute('select metadata from auto_decisions where run_id=? order by rowid',(auto_run,)).fetchall()
                    receipts = [json.loads(item) for item, in steps]
                    decisions = [r for r in receipts if r['kind'] == 'classification']
                    executions = [r for r in receipts if r['kind'] == 'execution']
                    assert len(decisions) == len(executions) >= 2
                    assert [r['model'] for r in decisions] == [r['model'] for r in executions]
                    route_panel = page.locator('#route-board')
                    page.locator('#route-latest').filter(has_text=executions[-1]['model']).wait_for()
                    if not route_panel.evaluate('panel => panel.open'):
                        route_panel.locator('summary').click()
                    for row in executions:
                        assert not row.get('failed')
                        page.locator('#route-board li').filter(has_text='执行 ' + row['model']).first.wait_for()
                    print('Auto receipts restored:',len(steps),[r['model'] for r in executions],flush=True)
                    page.select_option('#boss-mode','compare')
                    page.locator('#compare-options').wait_for()
                    desktop_pid = doubao_browser() if args.focus_doubao else None
                    before = chrome_tabs(desktop_pid) if desktop_pid else None
                    selected = False
                    first = 15 + secrets.randbelow(50)
                    expected = str(first*9)
                    page.fill('#prompt-input',f'请计算 {first} 乘 9。用阿拉伯数字给出算式和结果，再写一句核对过程。')
                    page.click('#send-button')
                    for tick in range(135):
                        if before is not None and not selected:
                            selected = chrome_tabs(desktop_pid,before)
                        rows=db.execute('select target,status,answer,source from compare_attempts').fetchall()
                        if tick==1:
                            page.reload()
                        if len(rows)==4 and all(r[1]!='running' for r in rows):
                            break
                        time.sleep(2)
                    stats = db.execute('select target,reason,(finished-started)/1000.0 from compare_attempts').fetchall()
                    print('Provider receipts (reason, seconds):',stats,flush=True)
                    if args.focus_doubao:
                        print('Acceptance selected the spawned tab:',selected,flush=True)
                    print('Comparison:',[(t,s,expected in (a or '')) for t,s,a,_ in rows],flush=True)
                    comparison_ok = len(rows) == 4 and all(status == 'completed' and expected in (answer or '')
                                                             for _,status,answer,_ in rows)
                    if comparison_ok:
                        assert any(t=='doubao' and source and source.startswith('https://www.doubao.com/chat/') for t,_,_,source in rows)
                    for target,status,_,_ in rows:
                        if status != 'completed':
                            continue
                        page.locator('.compare-cards article[data-target="'+target+'"] pre').filter(has_text=expected).wait_for(state='attached')
                    assert db.execute('select count(distinct batch_id) from compare_attempts').fetchone()[0]==1
                    page.set_viewport_size({'width':390,'height':844})
                    picker=page.locator('.compare-tabs').first
                    picker.wait_for()
                    for target,status,_,_ in rows:
                        picker.select_option(target)
                        if status != 'completed':
                            continue
                        card=page.locator('.compare-cards article[data-target="'+target+'"] pre').first
                        assert card.is_visible() and expected in card.inner_text()
                    page.set_viewport_size({'width':1280,'height':800})
                    page.fill('#prompt-input','ordinary unsent fixture')
                page.select_option('#boss-mode','privacy')
                page.locator('#mode-project-dialog[open]').wait_for()
                page.select_option('#mode-project','new')
                page.click('#mode-project-open')
                page.locator('#local-control-label:visible').wait_for()
                assert page.locator('#boss-mode').evaluate("s=>s.value==='privacy' && s.querySelector('[value=auto]').disabled && s.querySelector('[value=compare]').disabled")
                assert page.locator('#prompt-input').input_value()==''
                page.locator('#prompt-input:enabled').wait_for()
                private_pid,private_cid=selected_ids(page)
                assert private_pid != pid and private_cid != cid
                private_value='fixture-'+secrets.token_hex(6)
                status=page.evaluate("""async ([id,text])=>{const me=await (await fetch('/api/me')).json();return (await fetch('/api/projects/'+id+'/file?path=acceptance.txt&overwrite=0',{
                  method:'PUT',headers:{'content-type':'application/octet-stream','x-csrf-token':me.csrfToken},body:text})).status}""",[private_pid,private_value])
                assert 200<=status<300
                page.fill('#prompt-input',private_question)
                page.click('#send-button')
                wait_turn(db,private_cid)
                visible_answer(page,private_value)
                page.reload()
                visible_answer(page,private_value)
                assert db.execute('select local_session_id is not null and codex_thread_id is null from chats where id=?',(private_cid,)).fetchone()[0]
                if counts is not None:
                    assert counts['streams']>=2, 'missing upstream tool continuation'
                print('Privacy:',args.private_backend,'tool result and refreshed answer verified',counts or '',flush=True)
                page.click('#logout-button')
                page.locator('#login-form:visible').wait_for()
                assert db.execute('select count(*) from sessions').fetchone()[0]==0
                assert not errors
                print('Private boundary, Chrome and logout passed',flush=True)
                browser.close()
                assert comparison_ok, 'one or more providers did not return the expected answer in the initial batch'
        finally:
            server.terminate()
            try:
                server.wait(timeout=8)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__=='__main__':
    main()
