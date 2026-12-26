import Foundation

/// Only the origin survives setup. A scanned code cannot select a resource or carry a session.
struct PortalSite: Equatable {
    let origin: String
    var login: URL { URL(string: origin + "/boss/login")! }

    init?(_ text: String) {
        guard text.utf8.count <= 320,
              text.utf8.allSatisfy({ (33...126).contains($0) }),
              text.rangeOfCharacter(from: CharacterSet(charactersIn: "%\\?#@")) == nil,
              let parts = URLComponents(string: text), parts.scheme?.lowercased() == "https",
              let host = parts.host?.lowercased(), !host.isEmpty, host.utf8.count <= 253,
              ["", "/", "/boss/login", "/boss/login/", "/boss/workbench", "/boss/workbench/"]
                .contains(parts.percentEncodedPath) else { return nil }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.allSatisfy({ part in
            (1...63).contains(part.count) && part.first != "-" && part.last != "-" &&
            part.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
        }) else { return nil }
        // Reject numeric aliases, octal IPv4 and shortened addresses that WebKit could reinterpret.
        if let last = labels.last, last.allSatisfy(\.isNumber) ||
            (last.hasPrefix("0x") && last.dropFirst(2).allSatisfy(\.isHexDigit)) {
            guard labels.count == 4, labels.allSatisfy({ part in
                guard let byte = UInt8(part) else { return false }
                return String(byte) == part
            }) else { return nil }
        }
        let port = parts.port ?? 443
        let suffix = parts.port.map { ":\($0)" } ?? ""
        guard (1...65535).contains(port),
              text.lowercased() == "https://" + host + suffix + parts.percentEncodedPath else { return nil }
        origin = "https://" + host + (port == 443 ? "" : suffix)
    }

    func accepts(_ url: URL?) -> Bool {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: true),
              parts.scheme?.lowercased() == "https", parts.user == nil, parts.password == nil,
              let host = parts.percentEncodedHost?.lowercased(), !host.contains("%") else { return false }
        let port = parts.port ?? 443
        return origin == "https://" + host + (port == 443 ? "" : ":\(port)")
    }

    func isPage(_ url: URL?) -> Bool {
        guard accepts(url), let url else { return false }
        let path = url.path(percentEncoded: true)
        return ["/boss", "/boss/login", "/boss/workbench", "/boss/wechat-instruction"]
            .contains { path == $0 || path == $0 + "/" }
    }

    func isAttachment(_ url: URL?) -> Bool {
        guard accepts(url), let url,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return false }
        let path = parts.percentEncodedPath
        return path.range(of: #"^/api/(projects/[A-Za-z0-9_-]+/raw|task-submissions/[A-Za-z0-9_-]+/artifact)$"#,
                          options: .regularExpression) != nil &&
            parts.queryItems?.contains { $0.name == "path" && $0.value?.isEmpty == false } == true
    }

    func isDownload(_ url: URL?) -> Bool {
        guard isAttachment(url), let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: true),
              let query = parts.percentEncodedQuery, parts.fragment == nil else { return false }
        return query.range(of: #"^path=[^&]+(&download=1)?$"#, options: .regularExpression) != nil &&
            (!parts.percentEncodedPath.hasSuffix("/artifact") || query.hasSuffix("&download=1"))
    }

    static func safeFileName(_ suggested: String) -> String {
        let invalid = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))
        let value = suggested.components(separatedBy: invalid).joined(separator: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        guard !value.isEmpty, value.utf8.count <= 240 else { return "附件" }
        return value
    }
}
