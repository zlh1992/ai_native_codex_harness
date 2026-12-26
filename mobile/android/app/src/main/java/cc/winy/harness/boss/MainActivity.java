package cc.winy.harness.boss;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;

public final class MainActivity extends ShellActivity {
    private static final int CAMERA = 1, SCAN = 2;
    private static final String ORIGIN = "origin";
    private WebView web;
    private Transfers transfers;
    private Endpoint endpoint;
    private boolean failed;
    private boolean clearing;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        WebView.setWebContentsDebuggingEnabled(false);
        Endpoint savedEndpoint = Endpoint.parse(getPreferences(MODE_PRIVATE).getString(ORIGIN, null));
        if (savedEndpoint == null) setup();
        else open(savedEndpoint);
    }

    private void setup() {
        endpoint = null;
        setContentView(R.layout.connect);
        EditText address = findViewById(R.id.address);
        findViewById(R.id.connect).setOnClickListener(v -> confirm(address.getText().toString()));
        address.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            confirm(address.getText().toString());
            return true;
        });
        findViewById(R.id.scan).setOnClickListener(v -> {
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) scan();
            else requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
        });
    }

    private void scan() {
        startActivityForResult(new Intent(this, ScannerActivity.class), SCAN);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != CAMERA || endpoint != null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) scan();
        else toast("未授权相机，也可以手动输入网址");
    }

    @Override protected void onActivityResult(int request, int status, Intent data) {
        super.onActivityResult(request, status, data);
        if (request == SCAN) {
            if (status == RESULT_OK && data != null && endpoint == null) confirm(data.getStringExtra("origin"));
        } else if (transfers != null) {
            transfers.result(request, status == RESULT_OK ? data : null);
        }
    }

    private void confirm(String input) {
        Endpoint target = Endpoint.parse(input);
        if (target == null) {
            ((EditText) findViewById(R.id.address)).setError("请输入 HTTPS 域名或老板工作台地址，不含参数、片段或账号信息。");
            return;
        }
        ((EditText) findViewById(R.id.address)).setText(target.origin);
        new AlertDialog.Builder(this)
                .setTitle("确认工作台地址")
                .setMessage(target.origin + "\n\n请与电脑上显示的地址逐字核对。仅连接你信任的服务器。")
                .setPositiveButton("信任并连接", (dialog, which) -> {
                    getPreferences(MODE_PRIVATE).edit().putString(ORIGIN, target.origin).apply();
                    open(target);
                })
                .setNegativeButton("取消", null).show();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void open(Endpoint target) {
        endpoint = target;
        failed = false;
        setContentView(R.layout.portal);
        ((TextView) findViewById(R.id.domain)).setText(target.origin);
        findViewById(R.id.menu).setOnClickListener(this::menu);
        FrameLayout browser = findViewById(R.id.browser);
        ProgressBar progress = findViewById(R.id.progress);
        WebView view = new WebView(this);
        web = view;
        browser.addView(view);
        view.setSaveEnabled(false);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
        Transfers files = new Transfers(this, target, view);
        transfers = files;
        view.setDownloadListener(files::download);
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView source, int percent) {
                progress.setVisibility(percent < 100 ? View.VISIBLE : View.INVISIBLE);
                progress.setProgress(percent);
            }

            @Override public boolean onShowFileChooser(WebView source, ValueCallback<Uri[]> callback,
                                                       FileChooserParams params) {
                return files.choose(callback, params);
            }
        });
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView source, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (!request.isForMainFrame()) return !target.sameOrigin(url);
                if (target.download(url)) {
                    files.save(url);
                    return true;
                }
                if (target.page(url)) return false;
                toast("仅允许打开当前老板工作台");
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView source, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (request.isForMainFrame() ? target.page(url) : target.sameOrigin(url)) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null,
                        new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onPageStarted(WebView source, String url, Bitmap icon) {
                if (!target.page(url)) {
                    source.stopLoading();
                    failure(source, "已阻止工作台以外的跳转");
                }
            }

            @Override public void onReceivedSslError(WebView source, SslErrorHandler handler, SslError error) {
                handler.cancel();
                failure(source, "无法验证服务器证书，请检查域名和手机时间。");
            }

            @Override public void onReceivedError(WebView source, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) failure(source, "检查手机网络、电脑和工作台服务后重试。");
            }

            @Override public void onReceivedHttpError(WebView source, WebResourceRequest request,
                                                       WebResourceResponse response) {
                if (request.isForMainFrame()) failure(source, "工作台返回 HTTP " + response.getStatusCode());
            }
        });
        view.loadUrl(target.login());
    }

    private void failure(WebView source, String message) {
        if (source != web || failed || isFinishing() || isDestroyed()) return;
        failed = true;
        source.setVisibility(View.INVISIBLE);
        new AlertDialog.Builder(this).setTitle("连接未完成").setMessage(message)
                .setCancelable(false)
                .setPositiveButton("重试", (d, w) -> {
                    failed = false;
                    source.setVisibility(View.VISIBLE);
                    source.loadUrl(endpoint.login());
                })
                .setNegativeButton("更换地址", (d, w) -> forget())
                .setNeutralButton("关闭", (d, w) -> finish()).show();
    }

    private void menu(View anchor) {
        PopupMenu popup = new PopupMenu(this, anchor);
        popup.getMenu().add("重新加载").setOnMenuItemClickListener(item -> {
            if (web != null) web.reload();
            return true;
        });
        popup.getMenu().add("返回工作台").setOnMenuItemClickListener(item -> {
            if (web != null) web.loadUrl(endpoint.login());
            return true;
        });
        popup.getMenu().add("断开并更换地址").setOnMenuItemClickListener(item -> {
            new AlertDialog.Builder(this).setTitle("断开当前工作台？")
                    .setMessage("会清除本机登录信息和网页数据。若还需要注销服务器会话，请先在工作台中退出登录。")
                    .setPositiveButton("清除并断开", (d, w) -> forget())
                    .setNegativeButton("取消", null).show();
            return true;
        });
        popup.show();
    }

    private void forget() {
        clearing = true;
        getPreferences(MODE_PRIVATE).edit().remove(ORIGIN).apply();
        web.clearCache(true);
        destroyWeb();
        WebStorage.getInstance().deleteAllData();
        CookieManager.getInstance().removeAllCookies(done -> {
            if (isFinishing() || isDestroyed()) return;
            clearing = false;
            setup();
        });
    }

    private void destroyWeb() {
        if (web == null) return;
        WebView old = web;
        web = null;
        transfers.close();
        transfers = null;
        old.stopLoading();
        ((ViewGroup) old.getParent()).removeView(old);
        old.destroy();
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() { destroyWeb(); super.onDestroy(); }

    @Override public void onBackPressed() { back(); }

    private void back() {
        if (clearing) return;
        if (web != null && web.canGoBack()) web.goBack();
        else finish();
    }
}
