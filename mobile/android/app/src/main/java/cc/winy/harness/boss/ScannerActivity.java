package cc.winy.harness.boss;

import android.content.Intent;
import android.graphics.ImageFormat;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** QR only. Frames stay in memory. No external scanner, cloud decoder or camera roll. */
@SuppressWarnings("deprecation")
public final class ScannerActivity extends ShellActivity implements SurfaceHolder.Callback {
    private final ExecutorService decoder = Executors.newSingleThreadExecutor();
    private SurfaceView surface;
    private Camera camera;
    private boolean active;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        TextView tip = new TextView(this);
        tip.setText("请将工作台二维码放在画面中央");
        tip.setTextSize(17);
        tip.setPadding(24, 48, 24, 48);
        layout.addView(tip);
        surface = new SurfaceView(this);
        surface.getHolder().addCallback(this);
        layout.addView(surface, new LinearLayout.LayoutParams(-1, 0, 1));
        Button cancel = new Button(this);
        cancel.setText("取消扫描");
        cancel.setOnClickListener(v -> finish());
        layout.addView(cancel);
        setContentView(layout);
    }

    @Override protected void onResume() { super.onResume(); active = true; start(); }
    @Override protected void onPause() { active = false; stop(); super.onPause(); }
    @Override protected void onDestroy() { decoder.shutdownNow(); super.onDestroy(); }
    @Override public void surfaceCreated(SurfaceHolder h) { start(); }
    @Override public void surfaceDestroyed(SurfaceHolder h) { stop(); }
    @Override public void surfaceChanged(SurfaceHolder h, int fmt, int w, int height) {}

    private void start() {
        if (!active || camera != null || !surface.getHolder().getSurface().isValid()) return;
        try {
            Camera.CameraInfo info = new Camera.CameraInfo();
            int id = 0;
            for (; id < Camera.getNumberOfCameras(); id++) {
                Camera.getCameraInfo(id, info);
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) break;
            }
            camera = Camera.open(id);
            Camera.Parameters params = camera.getParameters();
            List<String> modes = params.getSupportedFocusModes();
            if (modes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
                params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            }
            Camera.Size best = null;
            for (Camera.Size s : params.getSupportedPreviewSizes()) {
                if (best == null || Math.abs(s.width - 1280) < Math.abs(best.width - 1280)) best = s;
            }
            if (best != null) params.setPreviewSize(best.width, best.height);
            params.setPreviewFormat(ImageFormat.NV21);
            camera.setParameters(params);
            int rotation = getWindowManager().getDefaultDisplay().getRotation() - Surface.ROTATION_0;
            camera.setDisplayOrientation((info.orientation + 360 - rotation * 90) % 360);
            camera.setPreviewDisplay(surface.getHolder());
            camera.startPreview();
            camera.setOneShotPreviewCallback(this::decode);
        } catch (IOException | RuntimeException error) {
            stop();
            Toast.makeText(this, "无法使用相机，请手动输入网址", Toast.LENGTH_LONG).show();
            finish();
        }
    }

    private void decode(byte[] frame, Camera source) {
        if (camera != source || !active) return;
        Camera.Size size = source.getParameters().getPreviewSize();
        decoder.execute(() -> {
            String value = null;
            try {
                PlanarYUVLuminanceSource image = new PlanarYUVLuminanceSource(frame,
                        size.width, size.height, 0, 0, size.width, size.height, false);
                value = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(image))).getText();
            } catch (ReaderException | IllegalArgumentException ignored) { /* Wait for another frame. */ }
            String result = value;
            runOnUiThread(() -> {
                if (!active || camera != source || isFinishing()) return;
                if (result == null) source.setOneShotPreviewCallback(this::decode);
                else {
                    Endpoint endpoint = Endpoint.parse(result);
                    if (endpoint != null) setResult(RESULT_OK, new Intent().putExtra("origin", endpoint.origin));
                    else Toast.makeText(this, "这不是有效的工作台地址", Toast.LENGTH_LONG).show();
                    finish();
                }
            });
        });
    }

    private void stop() {
        if (camera == null) return;
        camera.release();
        camera = null;
    }
}
