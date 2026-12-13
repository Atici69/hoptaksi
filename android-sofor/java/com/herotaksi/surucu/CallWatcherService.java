package com.herotaksi.surucu;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class CallWatcherService extends Service {

    public static final String PREFS = "hoptaksi";
    public static final String CH_FOREGROUND = "sofor_fg";
    /* Kanal sesi oluşturulunca değişmez; yeni Hero zili için kanal yenilendi (eski "sofor_calls" silinir) */
    public static final String CH_CALLS = "sofor_calls_hero";
    private static final String FEED_URL = "https://app.herotaksi.com.tr/api/driver/feed";

    private ScheduledExecutorService exec;
    private static final String SEEN_CALLS_KEY = "seen_call_ids";
    private static final int MAX_SEEN_CALLS = 200;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "STOP".equals(intent.getAction())) {
            Bubble.hide(this);
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!p.getBoolean("online", false) || !p.getBoolean("bgListen", true)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(1, buildForegroundNotification());
        if (exec == null) {
            exec = Executors.newSingleThreadScheduledExecutor();
            exec.scheduleWithFixedDelay(new Runnable() {
                public void run() { poll(); }
            }, 2, 5, TimeUnit.SECONDS);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (exec != null) { exec.shutdownNow(); exec = null; }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    // Android 15+: "veri eşitleme" türündeki ön plan hizmeti günde en fazla 6 saat çalışabilir. Süre dolunca sistem
    // bunu çağırır; hizmet hemen durur ve sürücüye uygulamayı açması söylenir (açınca dinleme yeniden başlar).
    @Override
    public void onTimeout(int startId, int fgsType) {
        try {
            Intent open = new Intent(this, Main.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(this, 2, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification n = new Notification.Builder(this, CH_CALLS)
                .setContentTitle(Lang.t(CallWatcherService.this, "Arka planda çağrı dinleme durdu", "Background listening stopped", "توقف الاستماع في الخلفية"))
                .setContentText(Lang.t(CallWatcherService.this, "Android süre sınırı doldu. Çağrı almaya devam etmek için uygulamayı aç.", "Android time limit reached. Open the app to keep receiving requests.", "انتهى الحد الزمني في أندرويد. افتح التطبيق لمواصلة استقبال الطلبات."))
                .setSmallIcon(android.R.drawable.ic_dialog_info).setContentIntent(pi).setAutoCancel(true).build();
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(9, n);
        } catch (Exception ignored) {}
        if (exec != null) { exec.shutdownNow(); exec = null; }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel fg = new NotificationChannel(CH_FOREGROUND, Lang.t(CallWatcherService.this, "Sürücü durumu", "Driver status", "حالة السائق"), NotificationManager.IMPORTANCE_LOW);
            fg.setDescription(Lang.t(CallWatcherService.this, "Arka planda çağrı izleme", "Background request tracking", "تتبّع الطلبات في الخلفية"));
            nm.createNotificationChannel(fg);
            NotificationChannel calls = new NotificationChannel(CH_CALLS, Lang.t(CallWatcherService.this, "Yeni çağrılar", "New requests", "طلبات جديدة"), NotificationManager.IMPORTANCE_HIGH);
            calls.setDescription(Lang.t(CallWatcherService.this, "Gelen taksi çağrıları", "Incoming taxi requests", "طلبات التاكسي الواردة"));
            calls.enableVibration(true);
            calls.setSound(android.net.Uri.parse("android.resource://" + getPackageName() + "/raw/hero_zil"),
                new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            nm.createNotificationChannel(calls);
            try { nm.deleteNotificationChannel("sofor_calls"); } catch (Exception ignored) {}
        }
    }

    private Notification buildForegroundNotification() {
        Intent open = new Intent(this, Main.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stop = new Intent(this, CallWatcherService.class);
        stop.setAction("STOP");
        PendingIntent spi = PendingIntent.getService(this, 1, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(this, CH_FOREGROUND);
        } else {
            b = new Notification.Builder(this);
        }
        return b.setContentTitle(Lang.t(CallWatcherService.this, "HeroTaksi Sürücü - çevrimiçi", "HeroTaksi Driver - online", "HeroTaksi للسائقين - متصل"))
            .setContentText(Lang.t(CallWatcherService.this, "Çağrılar arka planda izleniyor", "Watching for requests in the background", "جارٍ متابعة الطلبات في الخلفية"))
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentIntent(pi)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_delete, Lang.t(CallWatcherService.this, "Mola", "Break", "استراحة"), spi)
            .build();
    }

    /** Bildirimi gönderilmiş son çağrı kimliklerini süreç kapanmalarına karşı kalıcı tut. */
    private boolean hasSeenCall(String id) {
        try {
            JSONArray ids = new JSONArray(getSharedPreferences(PREFS, MODE_PRIVATE).getString(SEEN_CALLS_KEY, "[]"));
            for (int i = 0; i < ids.length(); i++) if (id.equals(ids.optString(i))) return true;
        } catch (Exception ignored) { }
        return false;
    }

    private synchronized void rememberCall(String id) {
        try {
            SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
            JSONArray old = new JSONArray(p.getString(SEEN_CALLS_KEY, "[]"));
            JSONArray next = new JSONArray();
            for (int i = Math.max(0, old.length() - MAX_SEEN_CALLS + 1); i < old.length(); i++) {
                String value = old.optString(i);
                if (!id.equals(value) && !value.isEmpty()) next.put(value);
            }
            next.put(id);
            p.edit().putString(SEEN_CALLS_KEY, next.toString()).apply();
        } catch (Exception ignored) { }
    }

    private boolean canPostNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel channel = nm == null ? null : nm.getNotificationChannel(CH_CALLS);
            return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        }
        return true;
    }

    private String lastVoiceCall = "";

    private void notifyVoiceCall() {
        try {
            Intent open = new Intent(this, Main.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(this, 7, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? new Notification.Builder(this, CH_CALLS) : new Notification.Builder(this);
            b.setContentTitle(Lang.t(CallWatcherService.this, "Yolcun arıyor", "Your rider is calling", "راكبك يتصل"))
                .setContentText(Lang.t(CallWatcherService.this, "Cevaplamak için dokun", "Tap to answer", "اضغط للرد"))
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentIntent(pi).setAutoCancel(true)
                .setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setTimeoutAfter(45000);   // arama 45 sn çalar
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(7, b.build());
        } catch (Exception ignored) {}
    }

    private void poll() {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!p.getBoolean("online", false) || !p.getBoolean("bgListen", true)) {
            stopSelf();
            return;
        }
        HttpURLConnection c = null;
        try {
            URL u = new URL(FEED_URL + "?x=" + System.currentTimeMillis());
            c = (HttpURLConnection) u.openConnection();
            c.setRequestMethod("GET");
            String tok = SecurePrefs.getString(this, PREFS, "token");
            if (tok.isEmpty()) {
                p.edit().putBoolean("online", false).apply();
                stopSelf();
                return;
            }
            c.setRequestProperty("x-driver-token", tok);
            c.setRequestProperty("User-Agent", "HeroTaksiSurucu/3.0 (bg)");
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            int code = c.getResponseCode();
            if (code == 401) {
                SecurePrefs.removeString(this, PREFS, "token");
                p.edit().putBoolean("online", false).apply();
                stopSelf();
                return;
            }
            if (code != 200) return;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            r.close();
            JSONObject json = new JSONObject(sb.toString());
            // uygulama içi sesli arama: süren yolculukta yolcu arıyorsa (uygulama arka plandaysa) bildirim
            JSONObject act = json.optJSONObject("active");
            JSONObject vc = act == null ? null : act.optJSONObject("call");
            if (vc != null && "ringing".equals(vc.optString("status")) && "p".equals(vc.optString("from"))
                    && !vc.optString("id").equals(lastVoiceCall)) {
                lastVoiceCall = vc.optString("id");
                if (!Main.visible && canPostNotifications()) notifyVoiceCall();
            }
            JSONArray rides = json.optJSONArray("rides");
            if (rides == null) return;
            if (!canPostNotifications()) {
                p.edit().putBoolean("notificationPermissionMissing", true).apply();
                return;
            }
            p.edit().putBoolean("notificationPermissionMissing", false).apply();
            boolean muted = p.getBoolean("muted", false);
            // Artık listede olmayan (başkası aldı, iptal oldu, süresi doldu) çağrıların bildirimi kendiliğinden silinir
            java.util.HashSet<String> live = new java.util.HashSet<String>();
            for (int i = 0; i < rides.length(); i++) live.add(rides.getJSONObject(i).optString("id"));
            dropStaleCalls(this, live);
            for (int i = 0; i < rides.length(); i++) {
                JSONObject rd = rides.getJSONObject(i);
                String id = rd.optString("id");
                if (id.isEmpty() || hasSeenCall(id)) continue;
                String pickup = rd.optString("pickup", "-");
                String dest = rd.optString("dest_label", "-");
                int fare = rd.optInt("fare", 0);
                if (notifyCall(id, pickup, dest, fare, muted)) { rememberCall(id); markShown(this, id); Bubble.alert(this); }
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static final String SHOWN_KEY = "shown_call_notifs";

    private static synchronized void markShown(Context c, String id) {
        SharedPreferences p = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        java.util.HashSet<String> s = new java.util.HashSet<String>(p.getStringSet(SHOWN_KEY, new java.util.HashSet<String>()));
        s.add(id);
        p.edit().putStringSet(SHOWN_KEY, s).apply();
    }

    private static synchronized void dropStaleCalls(Context c, java.util.Set<String> live) {
        SharedPreferences p = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        java.util.Set<String> shown = p.getStringSet(SHOWN_KEY, null);
        if (shown == null || shown.isEmpty()) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        java.util.HashSet<String> keep = new java.util.HashSet<String>();
        for (String id : shown) {
            if (live.contains(id)) keep.add(id);
            else if (nm != null) nm.cancel(id.hashCode());
        }
        p.edit().putStringSet(SHOWN_KEY, keep).apply();
    }

    /** Sürücü uygulamayı açınca (bildirimleri gördü/okudu) tüm çağrı ve bilgi bildirimleri silinir.
     *  Çevrimiçi durumunu gösteren kalıcı hizmet bildirimi (id 1) silinmez. */
    public static synchronized void clearCalls(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        java.util.Set<String> shown = p.getStringSet(SHOWN_KEY, null);
        if (shown != null) for (String id : shown) nm.cancel(id.hashCode());
        nm.cancel(9);
        p.edit().remove(SHOWN_KEY).apply();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                for (android.service.notification.StatusBarNotification sb : nm.getActiveNotifications()) {
                    if (sb.getId() != 1) nm.cancel(sb.getTag(), sb.getId());
                }
            } catch (Exception ignored) {}
        }
    }

    private boolean notifyCall(String id, String pickup, String dest, int fare, boolean muted) {
        if (!canPostNotifications()) return false;
        if (Main.visible) return true; // sürücü uygulamada: çağrıyı ekranda görüyor, bildirim bırakma
        try {
        Intent open = new Intent(this, Main.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra("callId", id);
        PendingIntent pi = PendingIntent.getActivity(this, id.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(this, CH_CALLS);
        } else {
            b = new Notification.Builder(this);
        }
        b.setContentTitle(Lang.t(CallWatcherService.this, "Yeni çağrı", "New request", "طلب جديد"))
            .setContentText(pickup + " → " + dest + " · " + fare + " ₺")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setPriority(Notification.PRIORITY_HIGH);
        // Çağrı kısa sürede düşer; bildirim de en geç 2 dakikada kendiliğinden kalkar
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setTimeoutAfter(120000);
        if (!muted) {
            b.setSound(android.net.Uri.parse("android.resource://" + getPackageName() + "/raw/hero_zil"));   // Android 8 öncesi; sonrası kanal sesi
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b.setChannelId(CH_CALLS);
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(id.hashCode(), b.build());
        if (!muted) {
            try {
                android.os.Vibrator v = (android.os.Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v != null) v.vibrate(400);
            } catch (Exception ignored) {}
        }
        return true;
        } catch (Exception e) {
            Log.w("HeroTaksiCalls", "Çağrı bildirimi gönderilemedi", e);
            return false;
        }
    }
}
