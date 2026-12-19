package app.thermik;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.OutputStream;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * Bluetooth printer link exposed to the web interface as window.ThermikNative.
 * Speaks to printers over classic Bluetooth (SPP / RFCOMM) or Bluetooth Low Energy (GATT).
 * Results go back to the page as JSON events through MainActivity.emit().
 */
@SuppressLint("MissingPermission") // permissions are checked by MainActivity before any call
public class PrinterBridge {
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    // Write characteristics known to be the print channel on common BLE printers, tried first.
    private static final String[] PREFERRED = {
            "00002af1", "0000ff02", "0000ae01", "0000ffe1", "0000fff2", "0000abf1", "0000ae81",
            "49535343-8841-43f4-a8d4-ecbe34729bb3", "bef8d6c9-9c21-4c9e-b632-bd58c1009f9f",
            "6e400002-b5a3-f393-e0a9-e50e24dcca9e"};

    private final MainActivity act;
    private final BluetoothAdapter adapter;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    // scan state
    private boolean scanning = false;
    private final Set<String> seen = new HashSet<>();
    private BroadcastReceiver discoveryReceiver;
    private ScanCallback leCallback;

    // link state
    private BluetoothDevice device;
    private String kind = "";          // "classic" or "ble"
    private BluetoothSocket socket;
    private OutputStream out;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic writeChar;
    private int mtu = 23;
    private volatile Semaphore writeDone = new Semaphore(0);
    private volatile Semaphore ready = new Semaphore(0);
    private volatile String gattError = null;

    public PrinterBridge(MainActivity act) {
        this.act = act;
        BluetoothManager bm = (BluetoothManager) act.getSystemService(Context.BLUETOOTH_SERVICE);
        this.adapter = bm != null ? bm.getAdapter() : null;
    }

    /* ---------------- events to JavaScript ---------------- */
    private void emit(String type, Object... kv) {
        try {
            JSONObject o = new JSONObject();
            o.put("t", type);
            for (int i = 0; i + 1 < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
            act.emit(o.toString());
        } catch (Exception ignored) { }
    }
    private void log(String msg) { emit("log", "msg", msg); }

    /* ---------------- calls from JavaScript ---------------- */
    @JavascriptInterface public boolean hasBluetooth() { return adapter != null; }
    @JavascriptInterface public boolean isConnected() {
        return "classic".equals(kind) ? socket != null && socket.isConnected() : gatt != null && writeChar != null;
    }
    @JavascriptInterface public String version() { return BuildInfo.VERSION; }

    @JavascriptInterface public void startScan() {
        main.post(() -> act.withBluetooth(ok -> { if (ok) doScan(); else emit("scanerr", "msg", "Autorisation Bluetooth refusée ou Bluetooth éteint."); }));
    }

    @JavascriptInterface public void stopScan() { main.post(this::doStopScan); }

    /** kind: "auto", "classic" or "ble" */
    @JavascriptInterface public void connect(String address, String kindWanted) {
        main.post(() -> act.withBluetooth(ok -> {
            if (!ok) { emit("conn", "ok", false, "msg", "Autorisation Bluetooth refusée ou Bluetooth éteint."); return; }
            doStopScan();
            io.execute(() -> doConnect(address, kindWanted == null ? "auto" : kindWanted));
        }));
    }

    @JavascriptInterface public void disconnect() { io.execute(this::closeLink); }

    /** The page stops between whole commands; cutting a raster command in half would jam the printer. */
    @JavascriptInterface public void cancel() { log("Annulation demandée : arrêt après le bloc en cours."); }

    @JavascriptInterface public void shareFile(String name, String mime, String base64, String title) {
        act.shareFile(name, mime, Base64.decode(base64, Base64.DEFAULT), title);
    }
    @JavascriptInterface public void saveFile(String name, String mime, String base64) {
        act.saveFile(name, mime, Base64.decode(base64, Base64.DEFAULT));
    }
    @JavascriptInterface public String getClipboardText() { return act.clipboardText(); }
    @JavascriptInterface public void keepScreenOn(boolean on) { act.keepScreenOn(on); }

    /** Downloads a new APK from this app's GitHub releases and opens Android's installer. */
    @JavascriptInterface public void installUpdate(String url, long size) { act.installUpdate(url, size); }

    /** News and update notifications (checked in the background every few hours). */
    @JavascriptInterface public void setNotifications(boolean on) { act.setNotifications(on); }
    @JavascriptInterface public boolean notificationsOn() { return act.notificationsOn(); }
    @JavascriptInterface public void markSeen(String key) { NewsJob.markSeen(act, key); }

    public void logMsg(String msg) { log(msg); }

    /** Sends one print job. speed: fast | normal | safe. Answers with prog / done / err events. */
    @JavascriptInterface public void write(String jobId, String base64, String speed) {
        final byte[] data = Base64.decode(base64, Base64.DEFAULT);
        io.execute(() -> {
            try {
                if (!isConnected()) {
                    if (device == null) throw new Exception("Aucune imprimante choisie.");
                    log("Reconnexion…");
                    doConnectOrThrow(device.getAddress(), kind.isEmpty() ? "auto" : kind);
                }
                if ("classic".equals(kind)) writeClassic(jobId, data, speed); else writeBle(jobId, data, speed);
                emit("done", "id", jobId);
            } catch (Exception e) {
                log("Erreur d'envoi : " + e.getMessage());
                emit("err", "id", jobId, "msg", e.getMessage() == null ? e.toString() : e.getMessage());
            }
        });
    }

    /* ---------------- scanning ---------------- */
    private void doScan() {
        if (adapter == null) { emit("scanerr", "msg", "Ce téléphone n'a pas de Bluetooth."); return; }
        doStopScan();
        seen.clear();
        scanning = true;
        // already paired devices first: they are the most likely printers
        for (BluetoothDevice d : adapter.getBondedDevices()) report(d, 0, true);

        discoveryReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                if (BluetoothDevice.ACTION_FOUND.equals(i.getAction())) {
                    BluetoothDevice d = i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                    short rssi = i.getShortExtra(BluetoothDevice.EXTRA_RSSI, (short) 0);
                    if (d != null) report(d, rssi, false);
                } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(i.getAction()) && scanning) {
                    emit("scanend");
                }
            }
        };
        IntentFilter f = new IntentFilter(BluetoothDevice.ACTION_FOUND);
        f.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
        if (Build.VERSION.SDK_INT >= 33) act.registerReceiver(discoveryReceiver, f, Context.RECEIVER_EXPORTED);
        else act.registerReceiver(discoveryReceiver, f);
        adapter.startDiscovery();

        BluetoothLeScanner le = adapter.getBluetoothLeScanner();
        if (le != null) {
            leCallback = new ScanCallback() {
                @Override public void onScanResult(int type, ScanResult r) { report(r.getDevice(), r.getRssi(), false); }
                @Override public void onBatchScanResults(List<ScanResult> rs) { for (ScanResult r : rs) report(r.getDevice(), r.getRssi(), false); }
            };
            le.startScan(leCallback);
        }
        main.postDelayed(() -> { if (scanning) { doStopScan(); emit("scanend"); } }, 20000);
        log("Recherche des imprimantes…");
    }

    private void doStopScan() {
        if (!scanning) return;
        scanning = false;
        try { adapter.cancelDiscovery(); } catch (Exception ignored) { }
        try { if (leCallback != null && adapter.getBluetoothLeScanner() != null) adapter.getBluetoothLeScanner().stopScan(leCallback); } catch (Exception ignored) { }
        try { if (discoveryReceiver != null) act.unregisterReceiver(discoveryReceiver); } catch (Exception ignored) { }
        leCallback = null; discoveryReceiver = null;
    }

    private void report(BluetoothDevice d, int rssi, boolean bonded) {
        String name = d.getName();
        String key = d.getAddress();
        boolean first = seen.add(key);
        if (!first && rssi == 0) return;
        if (name == null || name.isEmpty()) { if (!bonded) return; name = key; }
        String type;
        switch (d.getType()) {
            case BluetoothDevice.DEVICE_TYPE_CLASSIC: type = "classic"; break;
            case BluetoothDevice.DEVICE_TYPE_LE: type = "ble"; break;
            case BluetoothDevice.DEVICE_TYPE_DUAL: type = "dual"; break;
            default: type = "unknown";
        }
        int cls = d.getBluetoothClass() != null ? d.getBluetoothClass().getMajorDeviceClass() : -1;
        emit("dev", "address", key, "name", name, "type", type, "rssi", rssi,
                "bonded", bonded || d.getBondState() == BluetoothDevice.BOND_BONDED, "major", cls);
    }

    /* ---------------- connecting ---------------- */
    private void doConnect(String address, String wanted) {
        try {
            doConnectOrThrow(address, wanted);
            emit("conn", "ok", true, "name", device.getName() == null ? address : device.getName(), "address", address, "kind", kind);
        } catch (Exception e) {
            log("Échec : " + e.getMessage());
            emit("conn", "ok", false, "msg", e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }

    private void doConnectOrThrow(String address, String wanted) throws Exception {
        closeLink();
        device = adapter.getRemoteDevice(address);
        int t = device.getType();
        log("Connexion à « " + device.getName() + " » (" + address + ", type " + t + ")");
        boolean tryClassic = !"ble".equals(wanted) && t != BluetoothDevice.DEVICE_TYPE_LE;
        boolean tryBle = !"classic".equals(wanted) && t != BluetoothDevice.DEVICE_TYPE_CLASSIC;
        Exception last = null;
        if (tryClassic) {
            try { connectClassic(); kind = "classic"; return; }
            catch (Exception e) { last = e; log("Bluetooth classique : " + e.getMessage()); }
        }
        if (tryBle) {
            try { connectBle(); kind = "ble"; return; }
            catch (Exception e) { last = e; log("BLE : " + e.getMessage()); }
        }
        closeLink();
        throw new Exception("L'imprimante ne répond pas. Allumez-la, fermez SharpFox et réessayez." + (last != null ? " (" + last.getMessage() + ")" : ""));
    }

    private void connectClassic() throws Exception {
        adapter.cancelDiscovery();
        BluetoothSocket s = null;
        Exception err = null;
        for (int attempt = 0; attempt < 3 && s == null; attempt++) {
            BluetoothSocket c = null;
            try {
                if (attempt == 0) c = device.createRfcommSocketToServiceRecord(SPP);
                else if (attempt == 1) c = device.createInsecureRfcommSocketToServiceRecord(SPP);
                else { Method m = device.getClass().getMethod("createRfcommSocket", int.class); c = (BluetoothSocket) m.invoke(device, 1); }
                c.connect();
                s = c;
            } catch (Exception e) {
                err = e;
                try { if (c != null) c.close(); } catch (Exception ignored) { }
            }
        }
        if (s == null) throw err != null ? err : new Exception("connexion SPP impossible");
        socket = s;
        out = s.getOutputStream();
        log("Connectée en Bluetooth classique (SPP).");
    }

    private void connectBle() throws Exception {
        ready = new Semaphore(0);
        gattError = null;
        writeChar = null;
        mtu = 23;
        BluetoothGattCallback cb = new BluetoothGattCallback() {
            @Override public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
                if (state == BluetoothProfile.STATE_CONNECTED) {
                    log("BLE connecté, négociation…");
                    if (!g.requestMtu(512)) g.discoverServices();
                } else if (state == BluetoothProfile.STATE_DISCONNECTED) {
                    boolean wasReady = writeChar != null;
                    gattError = "déconnectée (code " + status + ")";
                    writeChar = null;
                    ready.release();
                    writeDone.release();
                    try { g.close(); } catch (Exception ignored) { }
                    if (gatt == g) gatt = null;
                    if (wasReady) { log("Imprimante déconnectée."); emit("drop"); }
                }
            }
            @Override public void onMtuChanged(BluetoothGatt g, int m, int status) {
                if (status == BluetoothGatt.GATT_SUCCESS) mtu = m;
                log("MTU : " + mtu);
                g.discoverServices();
            }
            @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
                List<BluetoothGattCharacteristic> writable = new ArrayList<>();
                for (BluetoothGattService s : g.getServices()) {
                    log("Service " + s.getUuid());
                    for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
                        int p = c.getProperties();
                        StringBuilder fl = new StringBuilder();
                        if ((p & BluetoothGattCharacteristic.PROPERTY_READ) != 0) fl.append("read,");
                        if ((p & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0) fl.append("write,");
                        if ((p & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) fl.append("writeNoResp,");
                        if ((p & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0) fl.append("notify,");
                        log("   ↳ " + c.getUuid() + " [" + fl + "]");
                        if ((p & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0
                                && !s.getUuid().toString().startsWith("00001800") && !s.getUuid().toString().startsWith("00001801"))
                            writable.add(c);
                    }
                }
                writable.sort((a, b) -> rank(a) - rank(b));
                if (writable.isEmpty()) gattError = "aucun canal d'impression trouvé";
                else {
                    writeChar = writable.get(0);
                    log("Canal choisi : " + writeChar.getUuid());
                    // some printers only accept data once notifications are on (flow control)
                    for (BluetoothGattCharacteristic c : writeChar.getService().getCharacteristics()) {
                        if ((c.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0) {
                            g.setCharacteristicNotification(c, true);
                            break;
                        }
                    }
                }
                ready.release();
            }
            @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
                if (status != BluetoothGatt.GATT_SUCCESS) log("Écriture refusée (code " + status + ")");
                writeDone.release();
            }
        };
        gatt = device.connectGatt(act, false, cb, BluetoothDevice.TRANSPORT_LE);
        if (!ready.tryAcquire(20, TimeUnit.SECONDS)) throw new Exception("délai dépassé");
        if (gattError != null || writeChar == null) throw new Exception(gattError != null ? gattError : "pas de canal");
        Thread.sleep(200);
    }

    private int rank(BluetoothGattCharacteristic c) {
        String u = c.getUuid().toString();
        for (int i = 0; i < PREFERRED.length; i++) if (u.startsWith(PREFERRED[i])) return i;
        // prefer write-without-response channels after the known list
        return (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0 ? 50 : 60;
    }

    private void closeLink() {
        try { if (out != null) out.close(); } catch (Exception ignored) { }
        try { if (socket != null) socket.close(); } catch (Exception ignored) { }
        try { if (gatt != null) { gatt.disconnect(); gatt.close(); } } catch (Exception ignored) { }
        out = null; socket = null; gatt = null; writeChar = null;
    }

    /* ---------------- writing ---------------- */
    private void writeClassic(String id, byte[] data, String speed) throws Exception {
        int size = "safe".equals(speed) ? 128 : "fast".equals(speed) ? 2048 : 512;
        int gap = "safe".equals(speed) ? 25 : "fast".equals(speed) ? 0 : 5;
        log("Envoi de " + data.length + " octets en Bluetooth classique");
        for (int i = 0; i < data.length; i += size) {
            int n = Math.min(size, data.length - i);
            out.write(data, i, n);
            out.flush();
            if (gap > 0) Thread.sleep(gap);
            progress(id, i + n, data.length);
        }
    }

    @SuppressWarnings("deprecation")
    private void writeBle(String id, byte[] data, String speed) throws Exception {
        BluetoothGattCharacteristic c = writeChar;
        boolean noResp = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
                && (!"safe".equals(speed) || (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) == 0);
        int type = noResp ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT;
        int max = Math.max(20, mtu - 3);
        int size = Math.min(max, "safe".equals(speed) ? 20 : "fast".equals(speed) ? 240 : 128);
        int gap = "safe".equals(speed) ? 20 : "fast".equals(speed) ? 2 : 8;
        log("Envoi de " + data.length + " octets en BLE (" + size + " o/paquet, " + (noResp ? "sans" : "avec") + " accusé)");
        for (int i = 0; i < data.length; i += size) {
            byte[] chunk = java.util.Arrays.copyOfRange(data, i, Math.min(data.length, i + size));
            writeDone = new Semaphore(0);
            boolean queued = false;
            for (int tries = 0; tries < 200 && !queued; tries++) {
                if (gatt == null) throw new Exception("imprimante déconnectée");
                if (Build.VERSION.SDK_INT >= 33) {
                    queued = gatt.writeCharacteristic(c, chunk, type) == BluetoothGatt.GATT_SUCCESS;
                } else {
                    c.setWriteType(type);
                    c.setValue(chunk);
                    queued = gatt.writeCharacteristic(c);
                }
                if (!queued) Thread.sleep(10);
            }
            if (!queued) throw new Exception("l'imprimante n'accepte plus de données");
            if (!writeDone.tryAcquire(3, TimeUnit.SECONDS) && !noResp) throw new Exception("pas de réponse de l'imprimante");
            if (gap > 0) Thread.sleep(gap);
            progress(id, i + chunk.length, data.length);
        }
    }

    private long lastProg = 0;
    private void progress(String id, int done, int total) {
        long now = System.currentTimeMillis();
        if (done < total && now - lastProg < 80) return;
        lastProg = now;
        emit("prog", "id", id, "p", (double) done / total);
    }

    public void shutdown() { doStopScan(); closeLink(); io.shutdownNow(); }
}
