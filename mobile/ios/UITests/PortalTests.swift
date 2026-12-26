import XCTest

final class PortalTests: XCTestCase {
    @MainActor
    func testBossSession() throws {
        continueAfterFailure = false
        let environment = ProcessInfo.processInfo.environment
        let user = try XCTUnwrap(environment["MOBILE_E2E_USER"])
        let password = try XCTUnwrap(environment["MOBILE_E2E_PASSWORD"])
        let origin = "https://127.0.0.1:8443"
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()

        func visible(_ element: XCUIElement) -> XCUIElement {
            XCTAssertTrue(element.waitForExistence(timeout: 30))
            return element
        }

        print("HARNESS_UI:setup")
        let address = visible(app.textFields.firstMatch)
        address.tap()
        address.typeText(origin + "/boss/login\n")
        let confirmation = visible(app.alerts.firstMatch)
        let matchingOrigin = NSPredicate(format: "label CONTAINS %@", origin)
        XCTAssertTrue(confirmation.staticTexts.matching(matchingOrigin).firstMatch.exists)
        confirmation.buttons["连接"].tap()

        print("HARNESS_UI:login")
        let web = visible(app.webViews.firstMatch)
        let usernameField = visible(web.textFields.firstMatch)
        usernameField.tap()
        usernameField.typeText(user)
        let passwordField = visible(web.secureTextFields.firstMatch)
        passwordField.tap()
        passwordField.typeText(password)
        let submit = visible(web.buttons.matching(NSPredicate(format: "label CONTAINS %@", "进入工作台")).firstMatch)
        if submit.isHittable { submit.tap() } else { passwordField.typeText("\n") }

        print("HARNESS_UI:workbench")
        let drawer = web.buttons["项目与对话"]
        visible(drawer).tap()
        visible(web.buttons[environment["MOBILE_E2E_PROJECT"] ?? "MobileProject"]).tap()
        visible(web.buttons[environment["MOBILE_E2E_CHAT"] ?? "MobileChat"]).tap()

        print("HARNESS_UI:compose")
        let send = visible(web.buttons["发送消息"])
        let composer = web.textViews.firstMatch.exists ? web.textViews.firstMatch : web.textFields.firstMatch
        visible(composer).tap()
        let nonce = String(Int.random(in: 100000...999999))
        composer.typeText(nonce)
        if !send.isHittable && app.toolbars.buttons["Done"].exists { app.toolbars.buttons["Done"].tap() }
        send.tap()

        print("HARNESS_UI:reply")
        let response = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "FAKE_CODEX_DONE: " + nonce)).firstMatch
        XCTAssertTrue(response.waitForExistence(timeout: 45))

        print("HARNESS_UI:logout")
        visible(drawer).tap()
        let details = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "页面与账号"))
        visible(details.firstMatch).tap()
        visible(web.buttons["退出登录"]).tap()
        XCTAssertTrue(passwordField.waitForExistence(timeout: 30))

        print("HARNESS_UI:disconnect")
        visible(app.buttons["工作台连接选项"]).tap()
        visible(app.buttons["更换工作台"]).tap()
        visible(app.alerts.buttons["清除连接"]).tap()
        XCTAssertTrue(app.buttons["扫码连接"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.webViews.firstMatch.exists)
    }
}
