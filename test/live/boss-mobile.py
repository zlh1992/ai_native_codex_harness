"""Exercise the responsive Portal against a disposable database in macOS Chrome."""
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.request

from playwright.sync_api import expect, sync_playwright


def verify(page, origin, password, fixture):
    element = page.locator
    page.goto(origin + '/boss/login')
    element('#login-username').fill('mobileboss')
    element('#login-password').fill(password)
    element('#login-form button').click()
    expect(element('#mobile-nav-open')).to_be_visible()
    expect(element('.files-panel')).to_be_hidden()
    expect(element('.project-rail')).to_be_hidden()
    expect(element('#boss-mode option')).to_have_count(5)
    picker = element('#mobile-project-picker')
    expect(picker).to_have_text('选择项目')
    picker.click()
    expect(element('#mobile-nav')).to_be_visible()
    expect(element('#mobile-nav')).to_have_css('background-color', 'rgb(255, 255, 255)')
    expect(element('#mobile-nav nav')).to_have_count(0)
    mode_select = element('#boss-mode')
    expect(mode_select).to_have_value('default')
    search = element('.phone-nav-search')
    search.fill('没有匹配的查找内容')
    expect(element('.phone-nav-empty')).to_be_visible()
    search.fill('')
    expect(element('.phone-nav-empty')).to_be_hidden()
    element('#mobile-new-project').tap()
    element('#project-form button[value=cancel]').tap()
    expect(element('#project-dialog')).to_be_hidden()
    element('#mobile-new-project').click()
    element('#project-form [name=name]').fill('手机项目')
    element('#project-form button.primary').click()
    element('.empty-thread').click()
    element('#text-dialog-input').fill('第一段对话')
    element('#text-dialog-submit').click()
    expect(element('#prompt-input')).to_be_enabled()
    expect(element('#prompt-input')).to_have_attribute('placeholder', '输入消息…')
    expect(element('#toast-stack')).to_have_css('pointer-events', 'none')
    model = element('#model-select')
    chosen = 'gpt-6.2-sol'
    expect(model.locator('option')).to_have_count(11)
    with page.expect_response(lambda r: '/api/chats/' in r.url and r.request.method == 'PATCH' and r.ok):
        model.select_option(chosen)
    page.reload()
    expect(model).to_have_value(chosen)
    capabilities = page.evaluate("async () => (await (await fetch('/api/me')).json()).bossModes")
    def counts():
        return page.evaluate('''async () => {
          const projects = (await (await fetch('/api/projects')).json()).projects;
          const chats = await Promise.all(projects.map(p => fetch('/api/projects/' + p.id + '/chats')
            .then(r => r.json()).then(d => d.chats.length)));
          return [projects.length, chats.reduce((a,b) => a+b,0)];
        }''')
    assert counts() == [1, 1]
    selected_url = page.url
    for mode in ['auto', 'compare']:
        if capabilities[mode]:
            element('#boss-mode').select_option(mode)
            expect(element('#boss-mode')).to_have_value(mode)
            expect(model).to_be_hidden()
            expect(element('#route-board' if mode == 'auto' else '#compare-options')).to_be_visible()
            element('#boss-mode').select_option('default')
            expect(model).to_be_visible()
        else:
            expect(element('#boss-mode option[value=' + mode + ']')).to_have_js_property('disabled', True)

    assert page.url == selected_url and counts() == [1, 1]
    element('#mobile-settings').click()
    fast = element('#turn-controls #fast-mode')
    with page.expect_response(lambda r: '/api/chats/' in r.url and r.request.method == 'PATCH' and r.ok):
        element('#effort-select').select_option('low')
    fast.click()
    expect(fast).to_have_attribute('aria-pressed', 'true')
    page.reload()
    element('#mobile-settings').click()
    expect(fast).to_have_attribute('aria-pressed', 'true')
    expect(model).to_have_value(chosen)
    expect(model).to_be_enabled()
    expect(element('#effort-select')).to_have_value('low')
    if not fixture:
        element('#prompt-input').fill('只回复数字，37 加 48 等于多少？')
        element('#send-button').click()
        expect(element('.message.assistant .message-body').last).to_contain_text('85', timeout=120000)
        expect(element('#stop-turn')).to_be_hidden(timeout=15000)
    fast.click()
    expect(fast).to_have_attribute('aria-pressed', 'false')
    expect(model).to_have_value(chosen)
    element('#mobile-settings').click()
    if fixture:
        page.set_viewport_size({'width': 1280, 'height': 900})
        with page.expect_response(lambda r: '/api/chats/' in r.url and r.request.method == 'PATCH' and r.ok):
            element('#mode-select').select_option('edit')
        page.set_viewport_size({'width': 390, 'height': 844})
        element('#prompt-input').fill('[[hold]]')
        with page.expect_request(lambda r: r.method == 'POST' and r.url.endswith('/queue')) as queued:
            element('#send-button').click()
        assert queued.value.post_data_json['mode'] == 'execute'
        stop = element('#stop-turn')
        expect(stop).to_be_visible()
        expect(stop).to_have_css('font-size','0px')
        expect(element('#mobile-thread-title')).to_have_text('第一段对话')
        expect(element('#mobile-thread-title')).to_be_visible()
        expect(element('.prompt-row #stop-turn')).to_be_visible()
        expect(element('#send-button')).to_be_hidden()
        element('#prompt-input').fill('排队草稿')
        expect(element('#send-button')).to_be_visible()
        stop.click()
        expect(stop).to_be_hidden(timeout=15000)
        element('#prompt-input').fill('手机消息验收')
        element('#send-button').click()
        reply = element('.message.assistant .message-body').filter(has_text='手机消息验收')
        expect(reply.last).to_be_visible(timeout=15000)
        # The phone layout has no file pane. A missing desktop file sandbox
        # must not prevent restoring the conversation after a WebView reload.
        tree = '**/api/projects/*/tree'
        hidden_requests = []
        def unavailable(route):
            hidden_requests.append(True)
            route.fulfill(status=501, json={'error': {'code': 'FILE_SANDBOX_UNAVAILABLE'}})
        page.route(tree, unavailable)
        page.reload()
        expect(reply.last).to_be_visible()
        page.unroute(tree, unavailable)
        assert not hidden_requests, 'Mobile chat requested the hidden file tree'
        element('#phone-open-tools').tap()
        element('#phone-tools [data-tab=find]').tap()
        message_search = element('#phone-tools input[type=search]')
        message_search.fill('没有匹配的消息')
        expect(element('#phone-tools .phone-tools-content p')).to_have_text('没有匹配项')
        message_search.fill('手机消息验收')
        expect(element('#phone-tools .phone-row').first).to_contain_text('手机消息验收')
        element('#phone-tools [data-back]').tap()
        element('#prompt-input').fill('手机需要保留长对话的阅读位置。' * 90)
        element('#send-button').tap()
        expect(element('.message.assistant .message-body').last).to_contain_text('阅读位置')
        expect(stop).to_be_hidden()
        element('#prompt-input').fill('[[hold]]')
        element('#send-button').tap()
        expect(element('[data-live-chat]')).to_be_visible()
        timeline = element('#message-list')
        assert timeline.evaluate('el => el.scrollHeight - el.clientHeight') > 400
        timeline.evaluate('el => el.scrollTop = 0')
        stop.tap()
        expect(stop).to_be_hidden(timeout=15000)
        expect(element('.message.error .message-body').last).to_contain_text('interrupted')
        assert timeline.evaluate('el => el.scrollTop') < 48
    ordinary_chat = page.url
    element('#boss-mode').select_option('privacy')
    expect(element('#project-dialog h2')).to_have_text('新建隐私项目')
    expect(element('#project-form [name=projectType]')).to_be_disabled()
    element('#project-form button[value=cancel]').click()
    assert counts() == [1, 1]
    mode_select.select_option('privacy')
    element('#project-form [name=name]').fill('个人项目')
    element('#project-form button.primary').click()
    expect(element('.empty-thread')).to_be_visible()
    assert counts() == [2, 1]
    expect(mode_select).to_have_value('privacy')
    expect(mode_select).to_be_disabled()
    element('.empty-thread').click()
    element('#text-dialog-submit').click()
    expect(element('#model-badge')).to_be_visible()
    expect(mode_select).to_be_disabled()
    expect(model).to_be_hidden()
    page.goto(ordinary_chat)
    expect(model).to_have_value(chosen)
    for width in [320, 390, 820]:
        page.set_viewport_size({'width': width, 'height': 740})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        expect(element('#send-button')).to_be_visible(timeout=15000)
        assert element('#send-button').bounding_box()['y'] < 740
        assert picker.bounding_box()['y'] < element('#prompt-input').bounding_box()['y']
        assert model.bounding_box()['height'] >= 44
        picker.click()
        expect(picker.locator('span')).to_have_text('手机项目')
        element('.mobile-thread').filter(has_text='第一段对话').click()
        expect(element('#mobile-nav')).to_be_hidden()
        expect(element('#prompt-input')).to_be_enabled()
        element('#mobile-settings').click()
        for field in ['#use-memory', '#save-memory', '#mode-select']:
            expect(element(field)).to_be_hidden()
        expect(element('#effort-select')).to_be_visible()
        assert element('#effort-select').bounding_box()['height'] >= 44
        element('#mobile-settings').click()
    page.set_viewport_size({'width': 568, 'height': 320})
    element('#mobile-settings').tap()
    send_rect = element('#send-button').bounding_box()
    assert send_rect['y'] + send_rect['height'] <= 320
    element('#mobile-settings').tap()
    page.set_viewport_size({'width': 390, 'height': 740})
    element('#mobile-nav-open').click()
    page.get_by_role('button', name='在手机项目新建对话').click()
    element('#text-dialog-input').fill('第二个对话')
    element('#text-dialog-submit').click()
    expect(element('#mobile-nav')).to_be_hidden()
    expect(mode_select).to_have_value('default')
    expect(element('#mobile-thread-title')).to_have_text('第二个对话')
    assert counts() == [2, 3]
    page.goto(ordinary_chat)
    expect(model).to_have_value(chosen)
    element('#prompt-input').fill('mobile draft')
    element('#mobile-nav-open').click()
    page.set_viewport_size({'width': 1280, 'height': 900})
    expect(element('#mobile-nav')).to_be_hidden()
    expect(picker).to_be_hidden()
    expect(element('.files-panel')).to_be_visible()
    expect(element('#file-tree .file-entry').first).to_be_visible()
    expect(element('.project-rail')).to_be_visible()
    expect(element('.topbar #model-select')).to_have_value(chosen)
    expect(element('#prompt-input')).to_have_value('mobile draft')
    page.set_viewport_size({'width': 390, 'height': 740})
    element('#mobile-nav-open').click()
    expect(element('#tasks-nav')).to_be_hidden()
    expect(element('#logout-button')).to_be_hidden()
    element('.mobile-workbench-links summary').tap()
    element('[data-mobile-action=tasks-nav]').tap()
    expect(element('#tasks-view')).to_be_visible()
    element('#memories-nav').tap()
    expect(element('#memories-view')).to_be_visible()
    element('.topbar [data-view=workbench]').tap()
    expect(element('#prompt-input')).to_have_value('mobile draft')
    page.set_viewport_size({'width': 1280, 'height': 900})
    expect(element('#tasks-nav')).to_be_visible()
    expect(element('.topbar #fast-mode')).to_be_visible()
    page.set_viewport_size({'width': 390, 'height': 740})
    element('#mobile-nav-open').tap()
    element('[data-mobile-action=logout-button]').tap()
    expect(element('#login-password')).to_be_visible()
    assert page.evaluate("async () => (await fetch('/api/me')).status") == 401
    print('H5 passed at 320/390/568/820/1280px. Mode capabilities:', capabilities)


def main():
    repo = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(prefix='boss-mobile-') as data, socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
        sock.close()
        origin = f'http://127.0.0.1:{port}'
        password = secrets.token_urlsafe(28)
        env = {**os.environ, 'HOST': '127.0.0.1', 'PORT': str(port), 'ADMIN_USERNAME': 'mobileboss',
               'ADMIN_PASSWORD': password, 'DATA_DIR': data, 'DATABASE_PATH': data + '/db',
               'PUBLIC_ORIGIN': '', 'PUBLIC_ORIGINS': '', 'BOSS_PUBLIC_ORIGIN': '', 'EMPLOYEE_PUBLIC_ORIGIN': '',
               'COOKIE_SECURE': 'false', 'TRUST_PROXY': 'false', 'PORTAL_MEMORY_ENABLED': 'false',
               'CODEX_BIN': os.environ.get('CODEX_BIN', str(repo / 'test/fixtures/fake-codex.mjs')),
               'PORTAL_AUTO_ENABLED': os.environ.get('PORTAL_AUTO_ENABLED', 'false'),
               'PANELIZE_LOCAL_DIR': os.environ.get('PANELIZE_LOCAL_DIR', '')}
        for key in ['CODEX_HOME', 'WORKSPACES_ROOT', 'TREES_ROOT', 'RUNTIME_ROOT', 'TRASH_ROOT', 'MEMORY_INDEX_ROOT', 'LOCAL_SESSIONS_ROOT']:
            env[key] = str(Path(data) / key.lower())
        server = subprocess.Popen(['node', 'src/server.mjs'], cwd=repo, env=env,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(100):
                try:
                    with local.open(origin + '/api/health', timeout=1):
                        break
                except OSError:
                    time.sleep(.2)
            with sync_playwright() as pw:
                if os.getenv('H5_BROWSER') == 'webkit':
                    browser = pw.webkit.launch()
                else:
                    browser = pw.chromium.launch(executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
                page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
                errors = []
                page.on('pageerror', lambda err: errors.append(type(err).__name__))
                verify(page, origin, password, Path(env['CODEX_BIN']).resolve() == repo / 'test/fixtures/fake-codex.mjs')
                if Path(env['CODEX_BIN']).resolve() != repo / 'test/fixtures/fake-codex.mjs':
                    with sqlite3.connect('file:' + env['DATABASE_PATH'] + '?mode=ro', uri=True) as db:
                        receipt = db.execute('''SELECT r.status, r.mode, u.model, u.effort FROM turn_runs r
                          JOIN token_usage_calls u ON r.id=u.run_id WHERE u.kind='root' AND u.reported=1''').fetchall()
                        assert ('completed', 'execute', 'gpt-6.2-sol', 'low') in receipt, receipt
                assert not errors, errors
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=15)


if __name__ == '__main__':
    main()
