import Foundation

private var count = 0
private func check(_ condition: Bool, line: Int = #line) {
    precondition(condition, "Failed URL or filename rule at line \(line)")
    count += 1
}

let site = PortalSite("https://boss.example.org/boss/login")!
check(site.login.absoluteString == "https://boss.example.org/boss/login")
for value in ["https://boss.example.org", "HTTPS://Boss.EXAMPLE.org:443/", "https://boss.example.org/boss/login/",
              "https://boss.example.org/boss/workbench", "https://boss.example.org/boss/workbench/"] {
    check(PortalSite(value) == site)
}
for bad in ["", "http://boss.example.org", "https:///boss/login", "https://@boss.example.org",
            "https://boss.example.org@other.example", "https://boss.example.org?", "https://boss.example.org#",
            "https://boss.example.org/boss/login?view=tasks", "https://boss.example.org/boss/login#foo",
            "https://boss.example.org:0", "https://boss.example.org:65536", "https://boss.example.org:",
            "https://boss.example.org:0443", "https://boss.example.org/employee", "https://boss.example.org/boss",
            "https://boss.example.org/boss/../boss/login", "https://boss.example.org/boss/%6cogin",
            "https://boss.example.org//", "https://boss.example.org\\@other.example",
            "https://boss.example.org\n", "https://boss.exam ple.org", "https://boss.exa\tmple.org",
            "https://bo%73s.example.org", "https://a..example.org", "https://-a.example.org", "https://a-.example.org",
            "https://example.org.", "https://256.2.3.4", "https://012.0.0.1", "https://127.1", "https://0x7f000001",
            "https://2130706433", "https://例子.example", "javascript:void(0)", "file:///boss/login"] {
    check(PortalSite(bad) == nil)
}
let ip = PortalSite("https://192.0.2.11:8843/boss/workbench")!
check(ip.origin == "https://192.0.2.11:8843")
check(ip.accepts(URL(string: ip.origin + "/boss")))
check(!ip.accepts(URL(string: "https://192.0.2.11/boss")))
for path in ["/boss/workbench?project=p&chat=c", "/boss#people", "/boss/login?returnTo=%2Fboss", "/boss/wechat-instruction"] {
    check(site.isPage(URL(string: site.origin + path)))
}
for bad in ["https://boss.example.org.evil.example/boss", "https://boss.example.org:8443/boss",
            "http://boss.example.org/boss", "https://x@boss.example.org/boss", "https://boss.example.org/employee",
            "https://boss.example.org/api/me", "about:blank", "file:///boss", "data:text/html,test"] {
    check(!site.isPage(URL(string: bad)))
}
for path in ["/api/projects/P-123/raw?path=figure.svg", "/api/task-submissions/s_2/artifact?path=a%2Fb&download=1"] {
    let attachment = URL(string: site.origin + path)
    check(site.isAttachment(attachment))
    check(site.isDownload(attachment))
    check(!site.isPage(attachment))
    check(!ip.isAttachment(attachment))
}
for path in ["/api/task-submissions/q/artifact?path=x", "/api/task-submissions/q/artifact?path=x&preview=1",
             "/api/projects/p1/raw?path=x&query=1", "/api/projects/p1/raw?path=x&path=y"] {
    check(!site.isDownload(URL(string: site.origin + path)))
}
for path in ["/boss/login", "/api/projects/p1/raw", "/api/projects/p1/raw?path=",
             "/api/task-submissions/../../artifact?path=x", "/api/projects/p%2F1/raw?path=x"] {
    check(!site.isAttachment(URL(string: site.origin + path)))
}
check(PortalSite.safeFileName("设计图.pdf") == "设计图.pdf")
check(PortalSite.safeFileName("..") == "附件")
check(PortalSite.safeFileName("../a\\b:\n.txt") == "_a_b__.txt")
check(PortalSite.safeFileName("预算\u{202E}fdp.exe") == "预算_fdp.exe")
check(PortalSite.safeFileName(String(repeating: "中", count: 100)) == "附件")
print("PortalSite: \(count) checks passed")
