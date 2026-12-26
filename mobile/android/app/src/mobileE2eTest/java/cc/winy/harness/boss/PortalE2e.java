package cc.winy.harness.boss;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.inspector.WindowInspector;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** Runs in the disposable target process, without a JS bridge or WebView debugging. */
public final class PortalE2e extends Instrumentation {
    private static final String SERVER = "https://127.0.0.1:8443";
    private static final String LOGIN = "location.pathname === '/boss/login' && document.body.dataset.auth === 'guest' " +
            "&& !!q('#login-form button:enabled')";
    private static final String WORKSPACE = "location.pathname === '/boss/workbench' " +
            "&& document.body.dataset.auth === 'authenticated' && document.body.classList.contains('boss-mobile-chat') " +
            "&& q('#user-chip').textContent.includes('超级管理员') && q('#mobile-nav-open').getClientRects().length > 0";
    private String stage = "launch";
    private WebView web;

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            exercise();
            result.putString("harness", "passed");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            // Diagnostics deliberately omit credential fields, page content and exception messages.
            result.putString("harness", "failed-" + stage);
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void exercise() throws Exception {
        Intent launch = new Intent(getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity activity = startActivitySync(launch);
        stage = "address";
        ui(() -> {
            EditText address = activity.findViewById(R.id.address);
            address.setText("http://127.0.0.1:8443");
            activity.findViewById(R.id.connect).performClick();
            require(address.getError() != null && activity.findViewById(R.id.browser) == null);
            address.setText(SERVER + "/boss/workbench");
            activity.findViewById(R.id.connect).performClick();
            return null;
        });
        await("confirmation", () -> ui(() -> {
            for (View window : WindowInspector.getGlobalWindowViews()) {
                TextView message = window.findViewById(android.R.id.message);
                View accept = window.findViewById(android.R.id.button1);
                if (message != null && accept != null && accept.isShown() &&
                        message.getText().toString().startsWith(SERVER + "\n")) return accept.performClick();
            }
            return false;
        }));
        await("browser", () -> ui(() -> {
            FrameLayout frame = activity.findViewById(R.id.browser);
            if (frame == null || !(frame.getChildAt(0) instanceof WebView)) return false;
            web = (WebView) frame.getChildAt(0);
            return true;
        }));

        waitPage("login-page", LOGIN);
        stage = "credentials";
        String user, password;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                getTargetContext().openFileInput("e2e-login"), StandardCharsets.UTF_8))) {
            user = reader.readLine();
            password = reader.readLine();
            require(user != null && !user.isEmpty() && password != null && !password.isEmpty());
        } finally {
            getTargetContext().deleteFile("e2e-login");
        }
        act("login-form", "if (!(" + LOGIN + ")) return false;" +
                "q('#login-username').value=" + JSONObject.quote(user) + ";" +
                "q('#login-password').value=" + JSONObject.quote(password) + ";" +
                "q('#login-form button').click();");
        waitPage("workspace", WORKSPACE);

        act("drawer", "q('#mobile-nav-open').click();");
        String project = "[...document.querySelectorAll('.mobile-project-row button')].find(b=>b.textContent==='MobileProject')";
        waitPage("project", "q('#mobile-nav').open && !!" + project);
        act("select-project", project + ".click();");
        String chat = "[...document.querySelectorAll('.mobile-thread')].find(b=>b.textContent==='MobileChat')";
        waitPage("chat", "!!" + chat);
        act("select-chat", chat + ".click();");
        waitPage("composer", "q('#chat-title').textContent==='MobileChat' && !q('#send-button').disabled " +
                "&& q('#prompt-input').getClientRects().length>0 && new URLSearchParams(location.search).has('chat')");
        String marker = "android-" + UUID.randomUUID();
        act("send", "const field=q('#prompt-input');field.value='" + marker + "';" +
                "field.dispatchEvent(new Event('input',{bubbles:true}));q('#send-button').click();");
        String reply = "[...document.querySelectorAll('#message-list .assistant:not([data-live-chat]) .message-body')]" +
                ".some(node=>node.textContent.includes('FAKE_CODEX_DONE') && node.textContent.includes('" + marker + "'))";
        waitPage("reply", reply);

        act("mark-before-reload", "window.__priorDocument=true;");
        ui(() -> { web.reload(); return null; });
        waitPage("reload", "!window.__priorDocument && " + WORKSPACE + " && " + reply);
        act("logout", "q('#mobile-nav-open').click();q('[data-mobile-action=logout-button]').click();");
        waitPage("signed-out", LOGIN);
        ui(() -> { activity.finish(); return null; });
    }

    private <T> T ui(Callable<T> action) throws Exception {
        FutureTask<T> task = new FutureTask<>(action);
        runOnMainSync(task);
        return task.get();
    }

    private static void require(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    private void await(String name, Callable<Boolean> condition) throws Exception {
        stage = name;
        long until = SystemClock.elapsedRealtime() + 30_000;
        do {
            if (condition.call()) return;
            SystemClock.sleep(200);
        } while (SystemClock.elapsedRealtime() < until);
        throw new AssertionError();
    }

    private boolean evaluate(String script) throws Exception {
        CompletableFuture<String> answer = new CompletableFuture<>();
        String code = "(()=>{try{if(location.origin!=='" + SERVER + "')return false;" +
                "const q=s=>document.querySelector(s);" + script + "}catch{return false}})()";
        ui(() -> { web.evaluateJavascript(code, answer::complete); return null; });
        return "true".equals(answer.get(5, TimeUnit.SECONDS));
    }

    private void waitPage(String name, String expression) throws Exception {
        await(name, () -> evaluate("return !!(" + expression + ");"));
    }

    private void act(String name, String script) throws Exception {
        stage = name;
        require(evaluate(script + "return true;"));
    }
}
