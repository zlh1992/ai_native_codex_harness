package cc.winy.harness.boss;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.io.File;
import javax.imageio.ImageIO;

/** Desktop-only fixture. The input GIF comes from public/mobile-connect.js. */
final class CheckQr {
    public static void main(String[] args) throws Exception {
        var gif = ImageIO.read(new File(args[0]));
        int w = gif.getWidth();
        if (gif.getHeight() != w) throw new AssertionError("QR is not square");
        byte[] pixels = new byte[w * w];
        for (int i = 0; i < pixels.length; i++) pixels[i] = (byte) gif.getRGB(i % w, i / w);
        for (int rotation = 0; rotation < 4; rotation++) {
            var frame = new PlanarYUVLuminanceSource(pixels, w, w, 0, 0, w, w, false);
            var bitmap = new BinaryBitmap(new HybridBinarizer(frame));
            String payload = new QRCodeReader().decode(bitmap).getText();
            Endpoint endpoint = Endpoint.parse(payload);
            if (endpoint == null || !"https://boss.example.org/boss/login".equals(endpoint.login())) {
                throw new AssertionError("Unexpected QR payload");
            }
            byte[] rotated = new byte[pixels.length];
            for (int y = 0; y < w; y++) {
                for (int x = 0; x < w; x++) rotated[x * w + w - y - 1] = pixels[y * w + x];
            }
            pixels = rotated;
        }
        System.out.println("Portal GIF to Android QR decoder and endpoint parser passed at four rotations");
    }
}
