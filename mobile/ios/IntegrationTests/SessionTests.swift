import UIKit
import WebKit
import XCTest
@testable import Harness

// In-process testing avoids relying on simulated VoiceOver's representation of
// HTML controls. The app's WebKit session, navigation policy and TLS stay intact.
final class SessionTests: XCTestCase {
    @MainActor
    func testSession() async throws {
        print("HARNESS_UI:host")
        let env = ProcessInfo.processInfo.environment
        let user = try XCTUnwrap(env["MOBILE_E2E_USER"])
        let password = try XCTUnwrap(env["MOBILE_E2E_PASSWORD"])
        let site = try XCTUnwrap(PortalSite("https://localhost:8443"))
        // Verify simulator trust before opening the production WebKit session.
        do {
            let health = try XCTUnwrap(URL(string: site.origin + "/api/health"))
            let (_, response) = try await URLSession.shared.data(from: health)
            XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
            print("HARNESS_UI:secure")
        } catch {
            print("HARNESS_UI:network-\((error as NSError).code)")
            throw error
        }
        let session = PortalSession(site: site)
        let web = session.web
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let controller = UIViewController()
        controller.view = web
        window.rootViewController = controller
        window.makeKeyAndVisible()
        defer {
            session.forget()
            window.isHidden = true
            window.rootViewController = nil
        }

        @MainActor func waitFor(_ predicate: String, line: UInt = #line) async throws {
            let deadline = Date().addingTimeInterval(120)
            while Date() < deadline {
                if session.unavailable {
                    print("HARNESS_UI:unavailable")
                    XCTFail("WebKit navigation failed", line: line)
                    throw URLError(.cannotLoadFromNetwork)
                }
                if !web.isLoading, site.isPage(web.url),
                   let value = try? await web.evaluateJavaScript("Boolean(" + predicate + ")"),
                   value as? Bool == true { return }
                try await Task.sleep(nanoseconds: 250_000_000)
            }
            print("HARNESS_UI:timeout-\(line)")
            XCTFail("Timed out waiting for page state", line: line)
            throw URLError(.timedOut)
        }
        @MainActor func act(_ script: String, _ args: [String: Any] = [:]) async throws {
            guard site.isPage(web.url) else { throw URLError(.badURL) }
            _ = try await web.callAsyncJavaScript(script, arguments: args, in: nil, contentWorld: .page)
        }

        print("HARNESS_UI:login")
        let login = "location.pathname==='/boss/login' && document.body.dataset.auth==='guest' && document.querySelector('#login-form button:enabled')"
        try await waitFor(login)
        try await act("""
            document.querySelector('#login-username').value = account;
            document.querySelector('#login-password').value = secret;
            document.querySelector('#login-form button').click();
            """, ["account": user, "secret": password])
        print("HARNESS_UI:workbench")
        let active = "location.pathname==='/boss/workbench' && document.body.dataset.auth==='authenticated' && document.body.classList.contains('boss-mobile-chat')"
        try await waitFor(active)
        try await act("document.querySelector('#mobile-nav-open').click()")
        for (selector, title) in [(".mobile-project-row button", "MobileProject"), (".mobile-thread", "MobileChat")] {
            let item = "[...document.querySelectorAll('\(selector)')].find(el=>el.textContent==='\(title)')"
            try await waitFor(item)
            try await act(item + ".click()")
        }
        print("HARNESS_UI:compose")
        try await waitFor("document.querySelector('#chat-title').textContent==='MobileChat' && document.querySelector('#send-button:enabled') && new URLSearchParams(location.search).has('chat')")
        let nonce = UUID().uuidString
        try await act("""
            const field = document.querySelector('#prompt-input');
            field.value = message;
            field.dispatchEvent(new Event('input', {bubbles:true}));
            document.querySelector('#send-button').click();
            """, ["message": nonce])
        print("HARNESS_UI:reply")
        let reply = "[...document.querySelectorAll('.assistant:not([data-live-chat]) .message-body')].some(el=>el.textContent.includes('FAKE_CODEX_DONE') && el.textContent.includes('\(nonce)'))"
        try await waitFor(reply)
        print("HARNESS_UI:reload")
        try await act("window.__priorDocument = true")
        session.retry()
        try await waitFor("!window.__priorDocument && " + active + " && " + reply)
        print("HARNESS_UI:logout")
        try await act("""
            document.querySelector('#mobile-nav-open').click();
            document.querySelector('.mobile-workbench-links summary').click();
            document.querySelector('[data-mobile-action=logout-button]').click();
            """)
        try await waitFor(login)
    }
}
