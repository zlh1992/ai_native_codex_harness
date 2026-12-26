import SwiftUI
import UIKit
import WebKit

private let graphite = Color(red: 0.075, green: 0.082, blue: 0.098)
private let amber = Color(red: 1, green: 0.75, blue: 0.33)

@main
struct HarnessApp: App {
    @Environment(\.scenePhase) private var phase
    @State private var session: PortalSession?

    var body: some Scene {
        WindowGroup {
            ZStack {
                graphite.ignoresSafeArea()
                if let session {
                    Workbench(session: session) {
                        session.forget()
                        self.session = nil
                    }
                } else {
                    SetupView { session = PortalSession(site: $0) }
                }
                if phase != .active {
                    graphite.ignoresSafeArea()
                    Image(systemName: "lock.fill").foregroundStyle(amber)
                        .accessibilityLabel("工作台已隐藏")
                }
            }
            .tint(amber)
            .preferredColorScheme(.dark)
            .onAppear {
                if session == nil { session = PortalSession.restore() }
            }
        }
    }
}

private struct SetupView: View {
    let connect: (PortalSite) -> Void
    @State private var address = ""
    @State private var scanning = false
    @State private var scanned: String?
    @State private var proposed: PortalSite?
    @State private var message: String?
    @FocusState private var editing: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Label("HARNESS", systemImage: "rectangle.connected.to.line.below")
                    .font(.caption.bold()).tracking(2).foregroundStyle(amber)
                Text("连接老板工作台").font(.largeTitle.bold())
                Text("扫描电脑上的工作台二维码，或输入管理员提供的 HTTPS 地址。")
                    .foregroundStyle(.secondary)
                Button {
                    editing = false
                    scanning = true
                } label: {
                    Label("扫码连接", systemImage: "qrcode.viewfinder")
                        .font(.headline).foregroundStyle(graphite)
                        .frame(maxWidth: .infinity, minHeight: 42)
                }
                .buttonStyle(.borderedProminent)
                HStack {
                    Rectangle().frame(height: 1)
                    Text("或").font(.footnote).fixedSize()
                    Rectangle().frame(height: 1)
                }.foregroundStyle(.tertiary)
                VStack(alignment: .leading, spacing: 10) {
                    Text("工作台地址").font(.subheadline.bold())
                    TextField("https://", text: $address)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .textContentType(.URL)
                        .focused($editing)
                        .submitLabel(.go)
                        .onSubmit { verify(address) }
                        .padding().background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityLabel("工作台地址")
                    if let message { Text(message).font(.footnote).foregroundStyle(amber) }
                }
                Button { verify(address) } label: {
                    Text("核对地址").font(.headline).frame(maxWidth: .infinity, minHeight: 40)
                }.buttonStyle(.bordered).disabled(address.isEmpty)
                Label("确认地址后，再在工作台内登录。", systemImage: "lock.shield")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 26).padding(.top, 44).padding(.bottom)
            .frame(maxWidth: 520)
        }
        .scrollDismissesKeyboard(.interactively)
        .sheet(isPresented: $scanning, onDismiss: {
            if let scanned { verify(scanned) }
            scanned = nil
        }) {
            ScannerView { value in
                scanned = value
                scanning = false
            }
        }
        .alert("确认工作台地址", isPresented: Binding(
            get: { proposed != nil }, set: { if !$0 { proposed = nil } }
        ), presenting: proposed) { site in
            Button("连接") { connect(site) }
            Button("取消", role: .cancel) {}
        } message: { site in
            Text("\(site.origin)\n\n请与电脑上的完整地址核对。仅连接你信任的服务器。")
        }
    }

    private func verify(_ value: String) {
        editing = false
        guard let site = PortalSite(value) else {
            message = "请使用纯 HTTPS 域名或老板登录、工作台地址，去掉参数、账号及空格。"
            return
        }
        message = nil
        address = site.origin
        proposed = site
    }
}

private struct Workbench: View {
    @Environment(\.scenePhase) private var phase
    @ObservedObject var session: PortalSession
    let disconnect: () -> Void
    @State private var forgetting = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "lock.fill").font(.caption2).foregroundStyle(amber)
                Text(session.site.origin).lineLimit(1).truncationMode(.middle).font(.caption)
                Spacer()
                if session.loading || session.downloading {
                    ProgressView().controlSize(.small)
                }
                Menu {
                    Button("重新加载", systemImage: "arrow.clockwise") { session.retry() }
                    Button("更换工作台", systemImage: "arrow.left.arrow.right", role: .destructive) {
                        forgetting = true
                    }
                } label: {
                    Image(systemName: "ellipsis.circle").frame(width: 44, height: 44)
                }.accessibilityLabel("工作台连接选项")
            }.padding(.leading, 16).padding(.trailing, 4)
            if let notice = session.notice {
                HStack {
                    Text(notice).font(.footnote)
                    Spacer()
                    Button("关闭") { session.notice = nil }
                }.padding(.horizontal).padding(.bottom, 8)
            }
            Browser(web: session.web)
                .overlay {
                    if session.unavailable {
                        ZStack {
                            graphite
                            VStack(spacing: 16) {
                                Image(systemName: "wifi.exclamationmark").font(.title).foregroundStyle(amber)
                                Text("暂时无法打开工作台").font(.headline)
                                Text("请检查网络和服务器地址，再重试。").font(.subheadline).foregroundStyle(.secondary)
                                Button("重新连接") { session.retry() }.buttonStyle(.bordered)
                            }
                        }
                    }
                }
        }
        .onChange(of: phase) { _, newPhase in
            // A live page revalidates /api/me on visibilitychange. Don't discard drafts.
            if newPhase == .active && session.unavailable { session.retry() }
        }
        .alert("清除本机连接并更换工作台？", isPresented: $forgetting) {
            Button("清除连接", role: .destructive, action: disconnect)
            Button("取消", role: .cancel) {}
        } message: {
            Text("\(session.site.origin)\n\n本机将清除该站点的登录信息及未保存内容。若要注销服务器会话，请先在工作台内退出账号。")
        }
        .sheet(item: $session.export, onDismiss: { session.cleanExport() }) { file in
            SaveAttachment(url: file.url)
        }
    }
}

private struct Browser: UIViewRepresentable {
    let web: WKWebView

    func makeUIView(context: Context) -> WKWebView {
        web.allowsLinkPreview = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

private struct SaveAttachment: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        UIDocumentPickerViewController(forExporting: [url], asCopy: true)
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}
