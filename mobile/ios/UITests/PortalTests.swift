import XCTest

final class PortalTests: XCTestCase {
    @MainActor
    func testConnectAndForget() throws {
        continueAfterFailure = false
        let origin = "https://localhost:8443"
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()

        func visible(_ element: XCUIElement, line: UInt = #line) -> XCUIElement {
            XCTAssertTrue(element.waitForExistence(timeout: 60), line: line)
            return element
        }

        print("HARNESS_UI:setup")
        let address = visible(app.textFields.firstMatch)
        address.tap()
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 45))
        address.typeText(origin)
        visible(app.buttons["核对地址"]).tap()
        let confirmation = visible(app.alerts.firstMatch)
        let matchingOrigin = NSPredicate(format: "label CONTAINS %@", origin)
        XCTAssertTrue(confirmation.staticTexts.matching(matchingOrigin).firstMatch.exists)
        confirmation.buttons["连接"].tap()

        // The hosted integration test drives the real WKWebView. Use the
        // accessibility hierarchy only for the controls owned by SwiftUI.
        XCTAssertTrue(app.buttons["工作台连接选项"].waitForExistence(timeout: 90))
        print("HARNESS_UI:disconnect")
        visible(app.buttons["工作台连接选项"]).tap()
        visible(app.descendants(matching: .any)["更换工作台"].firstMatch).tap()
        visible(app.alerts.buttons["清除连接"]).tap()
        XCTAssertTrue(app.buttons["扫码连接"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.webViews.firstMatch.exists)
    }
}
