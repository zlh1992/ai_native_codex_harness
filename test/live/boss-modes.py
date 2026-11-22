"""Isolated macOS Chrome acceptance. Uses configured real provider accounts for synthetic tasks."""
import argparse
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

from playwright.sync_api import sync_playwright


def chrome(script):
    result = subprocess.run(['osascript', '-e', 'tell application "Google Chrome"\n'+script+'\nend tell'],
                            capture_output=True, text=True, timeout=5)
    return result.stdout.strip()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--codex', required=True, type=Path)
    parser.add_argument('--panelize', required=True, type=Path)
    parser.add_argument('--focus-doubao', action='store_true', help='Select the newly opened Doubao tab during this live check')
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(prefix='portal-mode-live-') as data:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        origin = f'http://127.0.0.1:{port}'
        password = secrets.token_urlsafe(24)
        env = {**os.environ, 'HOST':'127.0.0.1','PORT':str(port),'DATA_DIR':data,'DATABASE_PATH':data+'/db',
               'CODEX_HOME':data+'/codex-home','CODEX_BIN':str(args.codex.resolve()),'PORTAL_AUTO_ENABLED':'true',
               'PANELIZE_LOCAL_DIR':str(args.panelize.resolve()),'ADMIN_USERNAME':'modeboss','ADMIN_PASSWORD':password,
               'COOKIE_SECURE':'false','TRUST_PROXY':'false','PUBLIC_ORIGIN':'','PUBLIC_ORIGINS':'',
               'BOSS_PUBLIC_ORIGIN':'','EMPLOYEE_PUBLIC_ORIGIN':''}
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
                pid, cid = page.evaluate("""async()=>{const me=await (await fetch('/api/me')).json();
                  if(!me.bossModes?.auto || !me.bossModes.compare)throw Error('runtime or adapter unavailable');
                  const post=async(u,b)=>{const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json','x-csrf-token':me.csrfToken},body:JSON.stringify(b)});
                  if(!r.ok)throw Error(String(r.status));return r.json()};
                  const {project}=await post('/api/projects',{name:'Synthetic acceptance'});
                  const {chat}=await post('/api/projects/'+project.id+'/chats',{title:'Synthetic modes'});
                  return [project.id,chat.id]}""")
                page.goto(f'{origin}/boss/workbench?view=workbench&project={pid}&chat={cid}')
                page.locator('#prompt-input:enabled').wait_for()
                page.select_option('#boss-mode','auto')
                page.locator('#route-board').wait_for()
                page.fill('#prompt-input','请调用 workspace_list 核对本合成项目根目录，再简短报告核对结果。')
                page.click('#send-button')
                for _ in range(150):
                    row = db.execute('select status from turn_runs where chat_id=? order by rowid desc limit 1',(cid,)).fetchone()
                    if row and row[0] in ('completed','failed','cancelled','interrupted'):
                        break
                    time.sleep(1)
                assert row and row[0]=='completed', 'Auto did not complete'
                page.reload()
                page.locator('#route-board li').first.wait_for(state='attached')
                steps=db.execute('select metadata from auto_decisions where chat_id=? order by rowid',(cid,)).fetchall()
                assert len([s for s, in steps if json.loads(s)['kind']=='execution'])>=2
                print('Auto receipts restored:',len(steps),flush=True)
                page.select_option('#boss-mode','compare')
                page.locator('#compare-options').wait_for()
                before = chrome('get id of every tab of every window').split(', ') if args.focus_doubao else []
                selected = False
                first = 15 + secrets.randbelow(50)
                expected = str(first*9)
                page.fill('#prompt-input',f'请计算 {first} 乘 9。用阿拉伯数字给出算式和结果，再写一句核对过程。')
                page.click('#send-button')
                for tick in range(135):
                    if before and not selected:
                        exclude = ','.join('"'+v+'"' for v in before if v.isdigit())
                        selected = chrome('repeat with w in windows\nset k to 0\nrepeat with t in tabs of w\nset k to k+1\n'
                            'if (URL of t contains "www.doubao.com/chat") and (id of t as string) is not in {'+exclude+'} then\n'
                            'set active tab index of w to k\nreturn "selected"\nend if\nend repeat\nend repeat')=='selected'
                    rows=db.execute('select target,status,answer,source from compare_attempts').fetchall()
                    if tick==1:
                        page.reload()
                    if len(rows)==4 and all(r[1]!='running' for r in rows):
                        break
                    time.sleep(2)
                print('Comparison:',[(t,s,expected in (a or '')) for t,s,a,_ in rows],flush=True)
                assert len(rows)==4 and all(s=='completed' and expected in a for _,s,a,_ in rows)
                assert any(t=='doubao' and source and source.startswith('https://www.doubao.com/chat/') for t,_,_,source in rows)
                page.locator('.compare-cards article').first.wait_for(state='attached')
                page.fill('#prompt-input','ordinary unsent fixture')
                page.select_option('#boss-mode','privacy')
                page.locator('#mode-project-dialog[open]').wait_for()
                page.select_option('#mode-project','new')
                page.click('#mode-project-open')
                page.locator('#local-control-label:visible').wait_for()
                assert page.locator('#boss-mode').evaluate("s=>s.value==='privacy' && s.querySelector('[value=auto]').disabled && s.querySelector('[value=compare]').disabled")
                assert page.locator('#prompt-input').input_value()==''
                page.click('#logout-button')
                page.locator('#login-form:visible').wait_for()
                assert db.execute('select count(*) from sessions').fetchone()[0]==0
                assert not errors
                print('Private boundary, Chrome and logout passed',flush=True)
                browser.close()
        finally:
            server.terminate()
            try:
                server.wait(timeout=8)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__=='__main__':
    main()
