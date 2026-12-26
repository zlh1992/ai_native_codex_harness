package cc.winy.harness.boss;

import org.junit.Test;
import static org.junit.Assert.*;

public class EndpointTest {
    private static final String HOST = "https://boss.example.org";
    private final Endpoint site = Endpoint.parse(HOST + "/boss/login");

    @Test public void mapsScannedAndTypedAddressesToCleanLogin() {
        for (String path : new String[]{"", "/", "/boss/login", "/boss/login/", "/boss/workbench", "/boss/workbench/"}) {
            assertEquals(HOST + "/boss/login", Endpoint.parse(HOST + path).login());
        }
        assertEquals(HOST, Endpoint.parse("HTTPS://Boss.EXAMPLE.org:443/").origin);
        assertEquals("https://192.0.2.10:8443", Endpoint.parse("https://192.0.2.10:8443/boss/workbench").origin);
    }

    @Test public void rejectsUntrustedOrAmbiguousInput() {
        assertNull(Endpoint.parse(null));
        for (String bad : new String[]{"", "not a link", "http://boss.example.org", "https:///boss/login",
                "https://@boss.example.org", "https://user@boss.example.org", HOST + "@example.org",
                HOST + "?", HOST + "#", HOST + "/boss/login?view=tasks", HOST + "/boss/login#info",
                HOST + ":0", HOST + ":65536", HOST + ":", HOST + ":0443", HOST + "/employee",
                HOST + "/boss", HOST + "/boss/../boss/login", HOST + "/boss/%6cogin", HOST + "//",
                HOST + "\\@another.example", HOST + "\n", "https://boss.exam ple.org", "https://boss.exa\tmple.org",
                "https://bo%73s.example.org", "https://a..example.org", "https://-a.example.org",
                "https://a-.example.org", "https://" + "a".repeat(64) + ".example.org",
                HOST + ".", "https://256.2.3.4", "https://012.0.0.1", "https://127.1",
                "https://0x7f000001", "https://2130706433", "https://例子.example",
                "javascript:void(0)", "file:///boss/login"}) {
            assertNull(bad, Endpoint.parse(bad));
        }
    }

    @Test public void permitsOnlyBossPagesOnConfirmedOrigin() {
        for (String path : new String[]{"/boss/workbench?project=p&chat=c", "/boss#people",
                "/boss/login?returnTo=%2Fboss", "/boss/wechat-instruction", "/boss/"}) {
            assertTrue(path, site.page(HOST + path));
        }
        for (String denied : new String[]{HOST + ".example.net/boss", HOST + ":8443/boss",
                "http://boss.example.org/boss", "https://x@boss.example.org/boss", HOST + "/employee",
                HOST + "/api/me", HOST + "/boss/../employee", "about:blank", "file:///boss", "data:text/html,test"}) {
            assertFalse(denied, site.page(denied));
        }
        assertTrue(site.sameOrigin(HOST + "/assets/styles.css"));
        assertFalse(site.sameOrigin("https://other.example.org/assets/styles.css"));
    }

    @Test public void limitsAuthenticatedDownloads() {
        String raw = HOST + "/api/projects/P-123/raw?path=dir%2Ffile.png";
        String artifact = HOST + "/api/task-submissions/s_2/artifact?path=a%2Fb";
        assertTrue(site.download(raw));
        assertTrue(site.download(artifact + "&download=1"));
        assertFalse(site.page(raw));
        for (String denied : new String[]{raw + "#hash", raw + "&path=x", raw + "&query=1",
                artifact, artifact + "&preview=1", HOST + "/api/projects/p/raw?path=",
                HOST + "/api/projects/p%2F1/raw?path=x", HOST + "/api/me?path=x",
                raw.replace("boss.", "employee."), raw.replace("https:", "http:")}) {
            assertFalse(denied, site.download(denied));
        }
    }

    @Test public void sanitizesSuggestedFilename() {
        assertEquals("设计图.pdf", Endpoint.safeName("设计图.pdf"));
        assertEquals("附件", Endpoint.safeName(".."));
        assertEquals("_a_b__.txt", Endpoint.safeName("../a\\b:\n.txt"));
        assertEquals("预算_fdp.exe", Endpoint.safeName("预算\u202Efdp.exe"));
        assertEquals("附件", Endpoint.safeName("中".repeat(100)));
    }
}
