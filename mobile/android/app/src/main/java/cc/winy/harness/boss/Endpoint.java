package cc.winy.harness.boss;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Pattern;

/** One parser for scanned, typed, stored and WebView URLs. Never trust a hostname prefix. */
final class Endpoint {
    private static final Pattern HOST = Pattern.compile("[a-zA-Z0-9.-]+");
    private static final Pattern FILE = Pattern.compile("/api/(?:projects/[\\w-]+/raw|task-submissions/[\\w-]+/artifact)");
    final String origin;

    private Endpoint(String origin) { this.origin = origin; }

    static Endpoint parse(String input) {
        if (input == null || input.length() > 320 || !input.matches("[!-~]+")) return null;
        URI u = parseUri(input);
        String origin = originOf(u);
        if (origin == null || u.getRawQuery() != null || u.getRawFragment() != null) return null;
        String path = u.getRawPath();
        if (!(path.isEmpty() || path.equals("/") || path.matches("/boss/(login|workbench)/?"))) return null;
        return new Endpoint(origin);
    }

    private static URI parseUri(String value) {
        if (value == null || value.indexOf('\\') >= 0) return null;
        try { return URI.create(value); }
        catch (IllegalArgumentException ignored) { return null; }
    }

    private static String originOf(URI u) {
        if (u == null || !"https".equalsIgnoreCase(u.getScheme()) || u.getRawUserInfo() != null) return null;
        String host = u.getHost();
        int port = u.getPort();
        if (host == null || host.length() > 253 || !HOST.matcher(host).matches() || host.endsWith(".")
                || port == 0 || port > 65535) return null;
        for (String label : host.split("\\.")) {
            if (label.isEmpty() || label.length() > 63 || label.startsWith("-") || label.endsWith("-")) return null;
        }
        String authority = host + (port < 0 ? "" : ":" + port);
        if (!authority.equalsIgnoreCase(u.getRawAuthority())) return null;
        // Reject numeric shorthand and octal/hex forms interpreted differently by Chromium.
        String last = host.substring(host.lastIndexOf('.') + 1);
        if (last.matches("(?i)(0x[0-9a-f]*|[0-9]+)")) {
            String[] octets = host.split("\\.");
            if (octets.length != 4) return null;
            for (String s : octets) {
                if (!s.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(s) > 255) return null;
            }
        }
        return "https://" + host.toLowerCase(Locale.ROOT) + (port < 0 || port == 443 ? "" : ":" + port);
    }

    boolean sameOrigin(String value) { return origin.equals(originOf(parseUri(value))); }

    boolean page(String value) {
        if (!sameOrigin(value)) return false;
        String path = URI.create(value).getRawPath();
        return path.matches("/boss(?:/(?:login|workbench|wechat-instruction))?/?");
    }

    boolean download(String value) {
        if (!sameOrigin(value)) return false;
        URI uri = URI.create(value);
        String query = uri.getRawQuery();
        return uri.getRawFragment() == null && FILE.matcher(uri.getRawPath()).matches() && query != null
                && query.matches("path=[^&]+(?:&download=1)?")
                && (!uri.getRawPath().endsWith("/artifact") || query.endsWith("&download=1"));
    }

    static String safeName(String name) {
        String value = name.replaceAll("[\\p{Cntrl}\\p{Cf}\\\\/:]", "_").replaceAll("^[.\\s]+|[.\\s]+$", "");
        return value.isEmpty() || value.getBytes(StandardCharsets.UTF_8).length > 240 ? "附件" : value;
    }

    String login() { return origin + "/boss/login"; }
}
