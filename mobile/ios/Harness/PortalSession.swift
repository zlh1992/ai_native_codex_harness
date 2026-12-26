import Combine
import Foundation
import WebKit

struct ExportFile: Identifiable {
    let id = UUID()
    let url: URL
}

/// WebKit owns the entire authenticated session, including uploads and downloads.
@MainActor final class PortalSession: NSObject, ObservableObject, WKNavigationDelegate, WKDownloadDelegate {
    let site: PortalSite
    let web: WKWebView
    @Published private(set) var loading = true
    @Published private(set) var unavailable = false
    @Published private(set) var downloading = false
    @Published var notice: String?
    @Published var export: ExportFile?

    private static let connectionKey = "harness.site.v1"
    private static let downloads = FileManager.default.temporaryDirectory.appendingPathComponent("exports", isDirectory: true)
    private var download: WKDownload?
    private var destination: URL?
    private var closed = false

    static func restore() -> PortalSession? {
        try? FileManager.default.removeItem(at: downloads)
        guard let pair = UserDefaults.standard.stringArray(forKey: connectionKey), pair.count == 2,
              let site = PortalSite(pair[0]), let identifier = UUID(uuidString: pair[1]) else { return nil }
        return PortalSession(site: site, identifier: identifier)
    }

    init(site: PortalSite, identifier: UUID = UUID()) {
        self.site = site
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore(forIdentifier: identifier)
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        UserDefaults.standard.set([site.origin, identifier.uuidString], forKey: Self.connectionKey)
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        retry()
    }

    func retry() {
        guard !closed else { return }
        unavailable = false
        loading = true
        // Retain the current view/project/chat on reload. Never resubmit a form or a turn.
        let target = web.url.flatMap { site.isPage($0) ? $0 : nil } ?? site.login
        web.load(URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30))
    }

    func forget() {
        closed = true
        UserDefaults.standard.removeObject(forKey: Self.connectionKey)
        web.navigationDelegate = nil
        web.stopLoading()
        download?.delegate = nil
        download?.cancel { _ in }
        cleanExport()
        web.configuration.websiteDataStore.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                                     modifiedSince: .distantPast) {}
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        guard !closed, let frame = action.targetFrame else {
            decisionHandler(.cancel)
            return
        }
        if action.shouldPerformDownload {
            guard frame.isMainFrame, action.sourceFrame.isMainFrame, site.isDownload(url),
                  action.request.httpMethod == "GET", !downloading else {
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.download)
            return
        }
        let allowed = frame.isMainFrame ? site.isPage(url) :
            (site.isAttachment(url) || url?.absoluteString == "about:blank")
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed && frame.isMainFrame { notice = "已拦截工作台以外的页面。" }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let response = navigationResponse.response
        if !navigationResponse.isForMainFrame {
            decisionHandler(site.isAttachment(response.url) || response.url?.absoluteString == "about:blank" ? .allow : .cancel)
            return
        }
        guard !closed, site.isPage(response.url), navigationResponse.canShowMIMEType,
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            decisionHandler(.cancel)
            failed()
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loading = true
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loading = false
        unavailable = false
    }

    private func failed(_ error: Error? = nil) {
        guard !closed else { return }
        loading = false
        if let error = error as NSError?, error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
        unavailable = true
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed() }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome newDownload: WKDownload) {
        guard !closed, !downloading, site.isDownload(newDownload.originalRequest?.url) else {
            newDownload.cancel { _ in }
            return
        }
        if #available(iOS 18.2, macOS 15.2, *), !newDownload.isUserInitiated {
            newDownload.cancel { _ in }
            return
        }
        loading = false
        downloading = true
        download = newDownload
        newDownload.delegate = self
    }

    // Portal serves both attachment routes directly. No redirect carries a download to another site.
    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping @MainActor (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(.cancel)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping @MainActor (URL?) -> Void) {
        guard !closed, self.download === download, site.isDownload(response.url),
              (response as? HTTPURLResponse)?.statusCode == 200 else {
            completionHandler(nil)
            downloadFailed(download)
            return
        }
        let folder = Self.downloads.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
            let file = folder.appendingPathComponent(PortalSite.safeFileName(suggestedFilename))
            destination = file
            completionHandler(file)
        } catch {
            completionHandler(nil)
            downloadFailed(download)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard !closed, self.download === download, let destination else { return }
        self.download = nil
        export = ExportFile(url: destination)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadFailed(download)
    }

    private func downloadFailed(_ download: WKDownload) {
        guard !closed, self.download === download else { return }
        cleanExport()
        notice = "未能下载附件，请确认登录状态与文件权限后重试。"
    }

    func cleanExport() {
        if let destination { try? FileManager.default.removeItem(at: destination.deletingLastPathComponent()) }
        destination = nil
        download = nil
        downloading = false
    }
}
