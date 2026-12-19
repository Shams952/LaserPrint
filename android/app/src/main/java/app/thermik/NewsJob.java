package app.thermik;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;

/**
 * Every few hours, reads dist/news.json and dist/latest.json from the GitHub repository and shows
 * an Android notification for each new message or version. No server or account is needed:
 * publishing a message means pushing news.json.
 */
public class NewsJob extends JobService {
    static final String DIST = "https://raw.githubusercontent.com/Moushamir/LaserPrint/main/dist/";
    private static final int JOB_ID = 4201;
    private static final String CHANNEL = "news";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("news", MODE_PRIVATE); }
    static boolean enabled(Context c) { return prefs(c).getBoolean("enabled", true); }

    /** Starts (or keeps) the periodic check; stops it when notifications are off. */
    static void schedule(Context c) {
        try { doSchedule(c); } catch (Exception ignored) { }  // never let notifications break the app
    }
    private static void doSchedule(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        if (!enabled(c)) { js.cancel(JOB_ID); return; }
        if (js.getPendingJob(JOB_ID) != null) return;
        js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(c, NewsJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(6 * 60 * 60 * 1000L)
                .setPersisted(true)
                .build());
    }

    /** Messages already shown (as a notification or a popup) are not notified again. */
    static void markSeen(Context c, String key) {
        Set<String> seen = new HashSet<>(prefs(c).getStringSet("seen", new HashSet<>()));
        if (seen.add(key)) prefs(c).edit().putStringSet("seen", seen).apply();
    }

    @Override public boolean onStartJob(JobParameters p) {
        new Thread(() -> {
            try { check(this); } catch (Exception ignored) { }
            jobFinished(p, false);
        }).start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters p) { return true; }

    static void check(Context c) throws Exception {
        if (!enabled(c)) return;
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        Set<String> seen = prefs(c).getStringSet("seen", new HashSet<>());
        long now = System.currentTimeMillis();

        try {
            JSONObject latest = new JSONObject(get(DIST + "latest.json"));
            String v = latest.optString("version");
            if (!v.isEmpty() && newer(v, BuildInfo.VERSION) && !seen.contains("upd:" + v)) {
                notify(c, 1, "Mise à jour " + v + " disponible", "Touchez pour installer la nouvelle version de LaserPrint.");
                markSeen(c, "upd:" + v);
            }
        } catch (Exception ignored) { }

        JSONArray list = new JSONObject(get(DIST + "news.json")).optJSONArray("messages");
        if (list == null) return;
        for (int i = 0; i < list.length(); i++) {
            JSONObject m = list.getJSONObject(i);
            String id = m.optString("id");
            if (id.isEmpty() || seen.contains("msg:" + id) || !m.optBoolean("notify", true)) continue;
            if (!active(m, now)) continue;
            notify(c, 100 + Math.abs(id.hashCode() % 10000), m.optString("title", "LaserPrint"), m.optString("text", ""));
            markSeen(c, "msg:" + id);
        }
    }

    static boolean active(JSONObject m, long now) {
        try {
            String s = m.optString("start"), e = m.optString("end");
            java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT);
            if (!s.isEmpty() && now < f.parse(s).getTime()) return false;
            if (!e.isEmpty() && now > f.parse(e).getTime() + 86400000L) return false;
        } catch (Exception ignored) { }
        return true;
    }

    static boolean newer(String a, String b) {
        String[] x = a.replaceFirst("^[vV]", "").split("[.-]"), y = b.replaceFirst("^[vV]", "").split("[.-]");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? num(x[i]) : 0, q = i < y.length ? num(y[i]) : 0;
            if (p != q) return p > q;
        }
        return false;
    }
    private static int num(String s) { try { return Integer.parseInt(s.replaceAll("\\D", "")); } catch (Exception e) { return 0; } }

    private static String get(String url) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url + "?t=" + System.currentTimeMillis()).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(20000);
        h.setUseCaches(false);
        if (h.getResponseCode() != 200) throw new Exception("HTTP " + h.getResponseCode());
        try (InputStream in = h.getInputStream(); ByteArrayOutputStream b = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) { b.write(buf, 0, n); if (b.size() > 256 * 1024) break; }
            return b.toString("UTF-8");
        }
    }

    private static void notify(Context c, int id, String title, String text) {
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Nouveautés et mises à jour", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_notif)
                .setColor(0xFF0381FE)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build();
        nm.notify(id, n);
    }
}
