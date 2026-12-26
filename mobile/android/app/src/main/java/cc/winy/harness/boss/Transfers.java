package cc.winy.harness.boss;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Process;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebView;
import android.widget.Toast;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

/** Only user-selected documents. No external downloader receives an authenticated URL or cookies. */
final class Transfers {
    private static final int PICK = 3, SAVE = 4;
    private final Activity activity;
    private final Endpoint endpoint;
    private final WebView web;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private ValueCallback<Uri[]> upload;
    private String pendingDownload;
    private boolean multiple;
    private volatile boolean closed;

    Transfers(Activity activity, Endpoint endpoint, WebView web) {
        this.activity = activity;
        this.endpoint = endpoint;
        this.web = web;
    }

    private boolean busy() {
        return closed || upload != null || pendingDownload != null || !endpoint.page(web.getUrl());
    }

    boolean choose(ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (busy()) { callback.onReceiveValue(null); return true; }
        upload = callback;
        multiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        try { activity.startActivityForResult(intent, PICK); }
        catch (ActivityNotFoundException error) {
            upload = null;
            callback.onReceiveValue(null);
            toast("未找到系统文件选择器");
        }
        return true;
    }

    void download(String address, String userAgent, String disposition, String mimeType, long size) {
        save(address);
    }

    void save(String address) {
        if (busy() || !endpoint.download(address)) return;
        String path = Uri.parse(address).getQueryParameter("path");
        if (path == null) return;
        String name = Endpoint.safeName(path.substring(path.lastIndexOf('/') + 1));
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name);
        pendingDownload = address;
        try { activity.startActivityForResult(intent, SAVE); }
        catch (ActivityNotFoundException error) {
            pendingDownload = null;
            toast("未找到系统文件保存工具");
        }
    }

    private boolean granted(Uri uri, int flag) {
        return uri != null && "content".equals(uri.getScheme())
                && activity.checkUriPermission(uri, Process.myPid(), Process.myUid(), flag)
                == PackageManager.PERMISSION_GRANTED;
    }

    void result(int request, Intent data) {
        if (closed) return;
        if (!endpoint.page(web.getUrl())) data = null;
        if (request == PICK && upload != null) {
            ValueCallback<Uri[]> callback = upload;
            upload = null;
            if (data == null) { callback.onReceiveValue(null); return; }
            ClipData clip = multiple ? data.getClipData() : null;
            Uri[] items = new Uri[clip == null ? 1 : clip.getItemCount()];
            for (int i = 0; i < items.length; i++) {
                items[i] = clip == null ? data.getData() : clip.getItemAt(i).getUri();
                if (!granted(items[i], Intent.FLAG_GRANT_READ_URI_PERMISSION)) {
                    callback.onReceiveValue(null);
                    toast("无法读取所选文件");
                    return;
                }
            }
            callback.onReceiveValue(items);
        } else if (request == SAVE && pendingDownload != null) {
            String address = pendingDownload;
            pendingDownload = null;
            if (data == null) return;
            Uri dest = data.getData();
            if (!granted(dest, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
                toast("无法写入所选位置");
                return;
            }
            io.execute(() -> copy(address, dest));
        }
    }

    private void copy(String address, Uri dest) {
        HttpsURLConnection connection = null;
        try {
            if (closed || !endpoint.download(address)) return;
            String cookie = CookieManager.getInstance().getCookie(address);
            if (cookie == null || cookie.isEmpty()) throw new IOException();
            connection = (HttpsURLConnection) new URL(address).openConnection();
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(45_000);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Cookie", cookie);
            if (connection.getResponseCode() != 200 || connection.getHeaderField("Content-Disposition") == null
                    || closed) throw new IOException();
            try (InputStream in = connection.getInputStream();
                 OutputStream out = activity.getContentResolver().openOutputStream(dest, "w")) {
                if (out == null) throw new IOException();
                byte[] buffer = new byte[32 * 1024];
                for (int n; (n = in.read(buffer)) != -1;) {
                    if (closed) return;
                    out.write(buffer, 0, n);
                }
            }
            toast("文件已保存");
        } catch (IOException | RuntimeException e) {
            toast("文件未完整保存，请检查网络、登录状态和存储权限");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void toast(String text) {
        activity.runOnUiThread(() -> {
            if (!closed) Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
        });
    }

    void close() {
        closed = true;
        io.shutdownNow();
        if (upload != null) upload.onReceiveValue(null);
        upload = null;
        pendingDownload = null;
    }
}
