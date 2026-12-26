"""Optional loopback E2E. Requires npm run build:alma, Python Playwright and Chrome."""

import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "alma/overlay/internal/harnessteam/ui"
HOST = "127.0.0.1"


class TestFailure(Exception):
    """Only static test descriptions or status codes may be logged."""


def check(condition, description):
    if not condition:
        raise TestFailure(description)


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def services(stack, directory, owner, password):
    home = Path(directory) / "codex-home"
    home.mkdir(mode=0o700)
    auth = home / "auth.json"
    auth.touch(mode=0o600)
    auth.write_text("{}")

    def launch(*args, **settings):
        env = dict(PATH=os.environ["PATH"], HOME=directory, TMPDIR=directory, **settings)
        child = subprocess.Popen(args, env=env, cwd=ROOT, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        stack.callback(stop, child)
        return child

    with socket.socket() as first, socket.socket() as second:
        first.bind((HOST, 0))
        second.bind((HOST, 0))
        backend = str(first.getsockname()[1])
        address = f"{HOST}:{second.getsockname()[1]}"
    origin = "http://" + address
    portal = launch(
        "node", "src/server.mjs", HOST=HOST, PORT=backend, DATA_DIR=directory,
        TRUST_PROXY="false", PORTAL_MEMORY_ENABLED="false", WORK_GRAPH_DISPATCH_ENABLED="false",
        ADMIN_USERNAME=owner, ADMIN_PASSWORD=password,
        CODEX_BIN=str(ROOT / "test/fixtures/fake-codex.mjs"),
        CODEX_MODEL="gpt-6-luna", CODEX_MODEL_PROVIDER="openai_http",
    )
    team = launch(".tools/alma-server", "team", "-portal", f"http://{HOST}:{backend}", "-listen", address)
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        check(portal.poll() is None and team.poll() is None, "A test service exited")
        try:
            with http.open(origin + "/api/health", timeout=1) as response:
                if json.load(response).get("codexState") == "ready":
                    break
        except (OSError, ValueError):
            pass
        time.sleep(0.15)
    else:
        raise TimeoutError("Services failed to start")
    for path, filename in [("/", "index.html"), ("/team/app.js", "app.js"), ("/team/style.css", "style.css")]:
        with http.open(origin + path, timeout=5) as response:
            check(response.read() == (UI / filename).read_bytes(), "Stale UI. Run npm run build:alma")
    return origin


def wait_text(page, selector, text):
    page.wait_for_function("([s,t]) => document.querySelector(s).textContent === t", arg=[selector, text])


def create(page, kind, name):
    page.click("#new-" + kind)
    page.fill("#create-name", name)
    page.click("#create-form button[type=submit]")
    wait_text(page, "#project-name" if kind == "project" else "#thread-title", name)


def verify_turn(page, prompt):
    page.locator("#messages .assistant").filter(has_text="FAKE_CODEX_DONE").first.wait_for(timeout=25000)
    check(page.locator("#messages .user p").all_text_contents() == [prompt], "Wrong user turn")
    check(page.locator("#messages .assistant").count() == 1, "Wrong number of replies")


def send(page):
    prompt = secrets.token_hex(16)
    page.fill("#prompt-input", prompt)
    with page.expect_response(lambda r: r.url.endswith("/send")) as queued:
        page.click("#send-button")
    check(queued.value.status == 202, "Message was not queued")
    verify_turn(page, prompt)
    return prompt


def run(stack, browser, origin, owner, password):
    errors = []
    sockets = {}

    def sign_in(page, username, secret, ready):
        page.fill("#login-username", username)
        page.fill("#login-password", secret)
        page.click("#login-form button[type=submit]")
        page.wait_for_selector(ready)

    def login(username, secret, width, height):
        context = browser.new_context(viewport={"width": width, "height": height},
                                      is_mobile=width < 500, has_touch=width < 500)
        stack.callback(context.close)
        context.set_default_timeout(18000)
        context.on("weberror", lambda _: errors.append(True))
        page = context.new_page()
        page.on("websocket", lambda ws: sockets.update({page: ws}))
        page.goto(origin)
        sign_in(page, username, secret, "#workbench")
        return page

    def api(page, path, method="GET", data=None, status=200):
        headers = {"Origin": origin}
        if method != "GET":
            headers["X-CSRF-Token"] = api(page, "/api/me")["csrfToken"]
        response = page.request.fetch(origin + path, method=method, data=data, headers=headers)
        check(response.status == status, f"Unexpected {method} status {response.status}")
        if status < 400:
            return response.json()

    print("Checking desktop login, project creation, delivery and reload", flush=True)
    admin = login(owner, password, 1112, 742)
    check(admin.locator("#portal").get_attribute("href") == "/boss/workbench", "Wrong admin route")
    project_name = "项目-" + secrets.token_hex(4)
    create(admin, "project", project_name)
    create(admin, "thread", "桌面-" + secrets.token_hex(4))
    prompt = send(admin)
    admin.reload()
    verify_turn(admin, prompt)
    project = api(admin, "/api/workspaces")[0]["id"]
    thread = api(admin, "/api/threads")[0]["id"]

    def account():
        name = "member_" + secrets.token_hex(5)
        secret = secrets.token_hex(24) + "Za!1"
        api(admin, "/api/admin/users", "POST",
            dict(username=name, password=secret, passwordConfirmation=secret), 201)
        return name, secret

    print("Checking mobile login, file-only grant and independent employee workbench", flush=True)
    name, secret = account()
    staff = login(name, secret, 390, 780)
    check(staff.locator("#portal").get_attribute("href") == "/employee", "Wrong staff route")
    check(api(staff, "/api/workspaces") == [], "Foreign project visible")
    api(staff, "/api/threads/" + thread, status=403)
    uid = api(staff, "/api/me")["user"]["id"]

    def grant(workspace, title, member=staff):
        shares = "/api/admin/projects/" + workspace + "/shares"
        recipient = api(member, "/api/me")["user"]["id"]
        result = api(admin, shares, "POST", {"userId": recipient, "scope": "files_only"}, 201)
        wait_text(member, "#project-name", title)
        member.wait_for_selector("#empty")
        return shares + "/" + result["access"]["id"]

    def revoke(access):
        api(admin, access, "DELETE")
        staff.wait_for_selector("#retry")
        for target in ("#messages", "#project-list", "#thread-list", "#project-name"):
            check(staff.locator(target).text_content() == "", "Content retained after revocation")
        check(not staff.input_value("#prompt-input"), "Draft retained after revocation")
        staff.click("#retry")
        staff.wait_for_selector("#workbench")
        check(staff.locator("#project-name").text_content() == "", "Revoked project restored")

    access = grant(project, project_name)
    staff.tap("#toggle-nav")
    check(staff.locator("#thread-list button").count() == 0, "Private conversation leaked")
    api(staff, "/api/threads/" + thread, status=403)
    create(staff, "thread", "手机-" + secrets.token_hex(4))
    staff_prompt = send(staff)
    staff_thread = api(staff, "/api/threads")[0]["id"]
    check(staff.evaluate("document.documentElement.scrollWidth") <= 390, "Mobile page overflow")
    draft = secrets.token_hex(16)
    staff.fill("#prompt-input", draft)
    staff.tap("#toggle-nav")
    staff.tap("#project-list button")
    staff.tap("#thread-list button")
    check(staff.input_value("#prompt-input") == draft, "Reselecting the current chat lost its draft")
    staff.tap("#toggle-nav")
    with staff.expect_popup() as popup:
        staff.tap("#portal")
    employee = popup.value
    employee.wait_for_selector("#login-username")
    check(employee.url == origin + "/employee" and employee.evaluate("window.opener === null"),
          "Employee tab was not isolated")
    with staff.expect_response(lambda r: r.url.endswith("/api/me") and r.status == 200):
        sign_in(employee, name, secret, "#app-view")
    employee.tap("button[data-view=workbench]")
    employee.tap("#project-list .project-item")
    path = "/api/chats/" + staff_thread + "/approvals"
    with employee.expect_response(lambda r: r.url == origin + path and r.status == 200) as approvals:
        employee.tap("#chat-list .chat-item")
    employee.locator("#message-list .user").filter(has_text=staff_prompt).first.wait_for()
    check(approvals.value.json() == api(staff, "/api/threads/" + staff_thread + "/approvals"),
          "Approval list mismatch across workbenches")
    employee.close()
    verify_turn(staff, staff_prompt)
    check(staff.input_value("#prompt-input") == draft, "Independent employee login discarded a draft")
    staff_socket = sockets[staff]

    print("Checking two employees in one project and selective revocation", flush=True)
    peer = login(*account(), 1010, 710)
    grant(project, project_name, peer)
    create(peer, "thread", "协作-" + secrets.token_hex(4))
    peer_prompt = send(peer)
    peer_socket = sockets[peer]
    peer_thread = api(peer, "/api/threads")[0]["id"]
    for member, own, foreign in [(staff, staff_thread, peer_thread), (peer, peer_thread, staff_thread)]:
        check([row["id"] for row in api(member, "/api/threads")] == [own], "Private history leaked")
        api(member, "/api/threads/" + foreign, status=403)
    check(not staff_socket.is_closed(), "Employee WebSocket closed before revocation")
    revoke(access)
    check(staff_socket.is_closed() and not peer_socket.is_closed(), "Wrong WebSocket revoked")
    verify_turn(peer, peer_prompt)
    peer.reload()
    verify_turn(peer, peer_prompt)

    print("Checking project switching, idle revocation and logout", flush=True)
    title = "授权-" + secrets.token_hex(4)
    create(admin, "project", title)
    empty = next(w["id"] for w in api(admin, "/api/workspaces") if w["name"] == title)
    check(not admin.locator("#messages").text_content(), "Previous project still visible")
    admin.locator("#project-list button").filter(has_text=project_name).click()
    verify_turn(admin, prompt)
    revoke(grant(empty, title))
    admin.click("#logout-button")
    admin.wait_for_selector("#login-username")
    check(admin.locator("#messages").text_content() == "", "Content retained after logout")
    check(api(staff, "/api/me")["user"]["id"] == uid, "Logout affected another account")

    print("Checking logout and identity changes across tabs in one browser context", flush=True)
    peer.fill("#prompt-input", secrets.token_hex(16))
    other = peer.context.new_page()
    other.goto(origin)
    verify_turn(other, peer_prompt)
    other.click("#logout-button")
    peer.wait_for_selector("#login-username")
    check(not peer.input_value("#prompt-input"), "Draft retained after logout")
    peer.reload()
    peer.wait_for_selector("#login-username")
    sign_in(other, name, secret, "#workbench")
    peer.wait_for_selector("#workbench")
    check(api(peer, "/api/me")["user"]["id"] == uid, "Changed identity not recognized")
    check(not peer.locator("#messages").text_content() and not peer.input_value("#prompt-input"),
          "Previous account content still visible")
    check(not errors, "JavaScript errors detected")


def main():
    # Suppress driver debugging. Playwright exceptions and traces can contain form inputs.
    for key in ("DEBUG", "PWDEBUG", "NODE_DEBUG", "NODE_OPTIONS"):
        os.environ.pop(key, None)
    from playwright.sync_api import sync_playwright

    owner = "owner_" + secrets.token_hex(5)
    password = secrets.token_hex(24) + "Za!1"
    with TemporaryDirectory(prefix="alma-browser-") as directory, ExitStack() as stack:
        origin = services(stack, directory, owner, password)
        playwright = stack.enter_context(sync_playwright())
        browser = playwright.chromium.launch(channel="chrome", headless=True, args=["--disable-gpu"])
        stack.callback(browser.close)
        run(stack, browser, origin, owner, password)
    print("PASS: Alma team UI with Portal and fake Codex. Temporary data removed.")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        main()
    except ModuleNotFoundError:
        sys.exit("Install Python Playwright and Google Chrome before running this test.")
    except KeyboardInterrupt:
        sys.exit("Browser test interrupted.")
    except TestFailure as error:
        sys.exit("FAIL: " + str(error))
    except Exception as error:
        sys.exit(f"FAIL: {type(error).__name__}. Check the build, Chrome and the last test step.")
