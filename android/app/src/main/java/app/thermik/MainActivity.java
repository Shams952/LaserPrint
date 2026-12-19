package app.thermik;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.database.Cursor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.view.WindowManager;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/** Hosts the Thermik interface (assets/www) in a WebView and connects it to the native Bluetooth bridge. */
public class MainActivity extends Activity {
    public interface Done { void run(boolean ok); }

    private static final int REQ_PERM = 1, REQ_ENABLE = 2, REQ_FILE = 3, REQ_CAMERA = 4, REQ_SAVE = 5, REQ_NOTIF = 6;
    private static final String AUTH = "com.shams.leyprint.files";
    private static final String HOME = "https://appassets.androidplatform.net/assets/www/index.html";

    private WebView web;
    private PrinterBridge bridge;
    private ValueCallback<Uri[]> fileCallback;
    private final List<Done> waiting = new ArrayList<>();
    private boolean pageReady = false;
    private Intent pendingShare;
    private Uri cameraUri;
    private byte[] saveBytes;
    private String saveName;
    private File pendingApk;
    private static long lastRendererDeath = 0;
    private static int rendererDeaths = 0;
    private static final String RELEASES = "https://raw.githubusercontent.com/Moushamir/LaserPrint/main/dist/";

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        paintBars();

        web = new WebView(this);
        web.setBackgroundColor(isNight() ? Color.rgb(1, 1, 1) : Color.rgb(246, 246, 246));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("appassets.androidplatform.net".equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
            // The page's engine can be stopped by Android (low memory) or crash: rebuild the screen instead of closing the app.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                long now = System.currentTimeMillis();
                rendererDeaths = now - lastRendererDeath < 30000 ? rendererDeaths + 1 : 1;
                lastRendererDeath = now;
                if (v == web) {
                    web = null;
                    try { v.destroy(); } catch (Exception ignored) { }
                    if (rendererDeaths <= 2) recreate(); else finish();
                }
                return true;
            }
            @Override public void onPageFinished(WebView v, String url) {
                pageReady = true;
                if (pendingShare != null) { handleShare(pendingShare); pendingShare = null; }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                if (p.isCaptureEnabled() && openCamera()) return true;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                List<String> mimes = new ArrayList<>();
                for (String t : p.getAcceptTypes()) for (String part : t.split(",")) if (!part.trim().isEmpty()) mimes.add(part.trim());
                if (!mimes.isEmpty()) i.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
                if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(i, REQ_FILE); } catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });

        bridge = new PrinterBridge(this);
        web.addJavascriptInterface(bridge, "ThermikNative");
        web.loadUrl(HOME);

        if (isShare(getIntent())) pendingShare = getIntent();
        NewsJob.schedule(this);
    }

    /* ---------- events from the bridge to the page ---------- */
    public void emit(String json) {
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.ThermikNativeEvent&&window.ThermikNativeEvent(" + JSONObject.quote(json) + ")", null); });
    }

    /* ---------- Bluetooth permissions and power ---------- */
    private String[] needed() {
        if (Build.VERSION.SDK_INT >= 31) return new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT};
        return new String[]{Manifest.permission.ACCESS_FINE_LOCATION};
    }
    private boolean granted() {
        for (String p : needed()) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }
    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getSystemService(BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    /** Makes sure permissions are granted and Bluetooth is on, then calls back. */
    public void withBluetooth(Done d) {
        if (adapter() == null) { d.run(false); return; }
        waiting.add(d);
        if (waiting.size() > 1) return;
        step();
    }
    private void step() {
        if (!granted()) { requestPermissions(needed(), REQ_PERM); return; }
        BluetoothAdapter a = adapter();
        if (a != null && !a.isEnabled()) {
            try { startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQ_ENABLE); return; }
            catch (Exception e) { finish(false); return; }
        }
        finish(true);
    }
    private void finish(boolean ok) {
        List<Done> list = new ArrayList<>(waiting);
        waiting.clear();
        for (Done d : list) d.run(ok);
    }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == REQ_PERM) { if (granted()) step(); else finish(false); }
        if (code == REQ_NOTIF) emitEvent("notif", "ok", notificationsOn());
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == REQ_ENABLE) {
            BluetoothAdapter a = adapter();
            finish(a != null && a.isEnabled());
        } else if (code == REQ_FILE && fileCallback != null) {
            List<Uri> uris = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                ClipData c = data.getClipData();
                if (c != null) for (int k = 0; k < c.getItemCount(); k++) uris.add(c.getItemAt(k).getUri());
                else if (data.getData() != null) uris.add(data.getData());
            }
            fileCallback.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
            fileCallback = null;
        } else if (code == REQ_CAMERA && fileCallback != null) {
            fileCallback.onReceiveValue(result == RESULT_OK && cameraUri != null ? new Uri[]{cameraUri} : null);
            fileCallback = null;
        } else if (code == REQ_SAVE) {
            String name = saveName;
            byte[] bytes = saveBytes;
            saveBytes = null;
            if (result != RESULT_OK || data == null || data.getData() == null || bytes == null) { emitSaved(false, name, "Annulé"); return; }
            try (OutputStream o = getContentResolver().openOutputStream(data.getData())) {
                o.write(bytes);
                emitSaved(true, displayName(data.getData(), name), null);
            } catch (Exception e) { emitSaved(false, name, e.getMessage()); }
        }
    }

    /* ---------- "Share to Thermik" from other apps ---------- */
    private boolean isShare(Intent i) { return i != null && (Intent.ACTION_SEND.equals(i.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())); }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (!isShare(i)) return;
        if (pageReady) handleShare(i); else pendingShare = i;
    }

    @SuppressWarnings("deprecation")
    private void handleShare(Intent i) {
        try {
            JSONObject o = new JSONObject();
            String type = i.getType() == null ? "" : i.getType();
            List<Uri> uris = new ArrayList<>();
            if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) {
                ArrayList<Uri> list = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) uris.addAll(list);
            } else {
                Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u != null) uris.add(u);
            }
            if (uris.isEmpty()) {
                String text = i.getStringExtra(Intent.EXTRA_TEXT);
                if (text == null) return;
                o.put("kind", "text");
                o.put("text", text);
            } else {
                org.json.JSONArray items = new org.json.JSONArray();
                for (Uri u : uris) {
                    String mime = getContentResolver().getType(u);
                    if (mime == null) mime = type.contains("*") || type.isEmpty() ? "image/jpeg" : type;
                    JSONObject it = new JSONObject();
                    it.put("kind", mime.equals("application/pdf") ? "pdf" : "image");
                    it.put("name", displayName(u, "Image"));
                    it.put("src", "data:" + mime + ";base64," + Base64.encodeToString(read(u), Base64.NO_WRAP));
                    items.put(it);
                }
                o.put("items", items);
            }
            if (web != null) web.evaluateJavascript("window.thermikShare&&window.thermikShare(" + o + ")", null);
        } catch (Exception ignored) { }
    }

    private String displayName(Uri u, String fallback) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) { }
        return fallback;
    }

    /* ---------- camera, share, save, clipboard (called by PrinterBridge) ---------- */
    private File shareDir() {
        File d = new File(getCacheDir(), "shared");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private boolean openCamera() {
        try {
            File f = new File(shareDir(), "scan-" + System.currentTimeMillis() + ".jpg");
            cameraUri = FileProvider.getUriForFile(this, AUTH, f);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(i, REQ_CAMERA);
            return true;
        } catch (Exception e) { cameraUri = null; return false; }
    }

    private static String safeName(String name) {
        String n = name == null ? "document" : name.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        return n.isEmpty() ? "document" : n;
    }

    public void shareFile(String name, String mime, byte[] bytes, String title) {
        runOnUiThread(() -> {
            try {
                File old[] = shareDir().listFiles();
                if (old != null) for (File f : old) if (f.getName().startsWith("out-") || f.lastModified() < System.currentTimeMillis() - 86400000L) f.delete();
                File dir = new File(shareDir(), "out-" + System.currentTimeMillis());
                dir.mkdirs();
                File f = new File(dir, safeName(name));
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(bytes); }
                Uri u = FileProvider.getUriForFile(this, AUTH, f);
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType(mime);
                i.putExtra(Intent.EXTRA_STREAM, u);
                i.putExtra(Intent.EXTRA_SUBJECT, title);
                i.setClipData(ClipData.newRawUri(name, u));
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(i, title == null || title.isEmpty() ? "Partager" : title));
            } catch (Exception e) { bridge.logMsg("Partage impossible : " + e.getMessage()); }
        });
    }

    public void saveFile(String name, String mime, byte[] bytes) {
        runOnUiThread(() -> {
            saveBytes = bytes;
            saveName = safeName(name);
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(mime);
            i.putExtra(Intent.EXTRA_TITLE, saveName);
            try { startActivityForResult(i, REQ_SAVE); }
            catch (Exception e) { saveBytes = null; emitSaved(false, saveName, "Aucune application de fichiers"); }
        });
    }

    private void emitSaved(boolean ok, String name, String msg) {
        try {
            JSONObject o = new JSONObject();
            o.put("t", "saved"); o.put("ok", ok); o.put("name", name);
            if (msg != null) o.put("msg", msg);
            emit(o.toString());
        } catch (Exception ignored) { }
    }

    public String clipboardText() {
        AtomicReference<String> r = new AtomicReference<>("");
        CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                ClipData c = cm == null ? null : cm.getPrimaryClip();
                if (c != null && c.getItemCount() > 0) {
                    CharSequence t = c.getItemAt(0).coerceToText(this);
                    if (t != null) r.set(t.toString());
                }
            } catch (Exception ignored) { }
            latch.countDown();
        });
        try { latch.await(2, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        return r.get();
    }

    /* ---------- in-app update from GitHub releases ---------- */
    private void emitEvent(String type, Object... kv) {
        try {
            JSONObject o = new JSONObject();
            o.put("t", type);
            for (int k = 0; k + 1 < kv.length; k += 2) o.put((String) kv[k], kv[k + 1]);
            emit(o.toString());
        } catch (Exception ignored) { }
    }

    public void installUpdate(String url, long size) {
        if (url == null || !url.toLowerCase().startsWith(RELEASES.toLowerCase())) { emitEvent("upderr", "msg", "Adresse de mise à jour refusée."); return; }
        new Thread(() -> {
            File f = new File(shareDir(), "LaserPrint-update.apk");
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                c.setRequestProperty("Accept", "application/octet-stream");
                if (c.getResponseCode() != 200) throw new Exception("le serveur a répondu " + c.getResponseCode());
                long total = c.getContentLengthLong() > 0 ? c.getContentLengthLong() : size;
                long got = 0, last = 0;
                try (InputStream in = c.getInputStream(); FileOutputStream o = new FileOutputStream(f)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        o.write(buf, 0, n);
                        got += n;
                        long now = System.currentTimeMillis();
                        if (total > 0 && now - last > 150) { last = now; emitEvent("upd", "p", Math.min(1.0, (double) got / total)); }
                    }
                }
                if (got < 1024 || (total > 0 && got != total)) throw new Exception("téléchargement incomplet");
                emitEvent("upd", "p", 1.0);
                runOnUiThread(() -> openInstaller(f));
            } catch (Exception e) {
                f.delete();
                emitEvent("upderr", "msg", "Téléchargement impossible : " + e.getMessage());
            }
        }).start();
    }

    private void openInstaller(File apk) {
        if (!getPackageManager().canRequestPackageInstalls()) {
            // Android asks once: "Allow installing apps from LaserPrint"
            pendingApk = apk;
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            } catch (Exception e) { pendingApk = null; emitEvent("upderr", "msg", "Autorisez LaserPrint à installer des applis dans les paramètres."); }
            return;
        }
        try {
            Uri u = FileProvider.getUriForFile(this, AUTH, apk);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(u, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(i);
            emitEvent("updok");
        } catch (Exception e) { emitEvent("upderr", "msg", e.getMessage()); }
    }

    @Override protected void onResume() {
        super.onResume();
        if (pendingApk != null) {
            File f = pendingApk;
            pendingApk = null;
            if (getPackageManager().canRequestPackageInstalls()) openInstaller(f);
            else emitEvent("upderr", "msg", "Installation non autorisée. Réessayez depuis Réglages › LaserPrint.");
        }
    }

    /* ---------- news notifications ---------- */
    public void setNotifications(boolean on) {
        runOnUiThread(() -> {
            NewsJob.prefs(this).edit().putBoolean("enabled", on).apply();
            NewsJob.schedule(this);
            if (on && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
        });
    }
    public boolean notificationsOn() {
        boolean allowed = Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        return NewsJob.enabled(this) && allowed;
    }

    public void keepScreenOn(boolean on) {
        runOnUiThread(() -> {
            if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private byte[] read(Uri u) throws Exception {
        try (InputStream in = getContentResolver().openInputStream(u); ByteArrayOutputStream b = new ByteArrayOutputStream()) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            return b.toByteArray();
        }
    }

    /* ---------- look ---------- */
    private boolean isNight() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }
    @SuppressWarnings("deprecation")
    private void paintBars() {
        Window w = getWindow();
        int bg = isNight() ? Color.rgb(1, 1, 1) : Color.rgb(246, 246, 246);
        w.setStatusBarColor(bg);
        w.setNavigationBarColor(bg);
        int flags = 0;
        if (!isNight()) flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        w.getDecorView().setSystemUiVisibility(flags);
    }
    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        paintBars();
        if (web != null) web.setBackgroundColor(isNight() ? Color.rgb(1, 1, 1) : Color.rgb(246, 246, 246));
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        // let the page close an open sheet first
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("window.thermikBack?window.thermikBack():false", v -> {
            if (!"true".equals(v)) MainActivity.super.onBackPressed();
        });
    }

    @Override protected void onDestroy() {
        if (bridge != null) bridge.shutdown();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
