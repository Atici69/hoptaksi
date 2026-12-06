package com.herotaksi.yolcu;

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

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Yolcunun süren yolculuğunu arka planda izler. Uygulama arka plandayken ya da ekran kapalıyken
 * durum değişince bildirim gösterir: sürücü bulundu, taksi geldi, yolculuk bitti, iptal / sürücü bulunamadı.
 * Yolculuk bitince ya da en geç 4 saat sonra kendiliğinden durur.
 */
public class RideWatcherService extends Service {

    public static final String PREFS = "herotaksi";
    static final String CH_FG = "ride_fg";
    static final String CH_RIDE = "ride_updates";
    private static final String RIDE_URL = "https://app.herotaksi.com.tr/api/ride?id=";
    private static final long MAX_MS = 4L * 3600 * 1000;

    private ScheduledExecutorService exec;
    private String rideId = "";
    private String lastStatus = "";
    private long startedAt = 0;

    public static void start(Context ctx, String id) {
        if (id == null || id.isEmpty()) return;
        SharedPreferences p = ctx.getSharedPreferences(PREFS, MODE_PRIVATE);
        if (id.equals(p.getString("rideId", "")) && p.getBoolean("watching", false)) return;
        p.edit().putString("rideId", id).putString("rideStatus", "").putBoolean("watching", true).apply();
        Intent i = new Intent(ctx, RideWatcherService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {}
    }

    public static void stop(Context ctx) {
        ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("watching", false).putString("rideId", "").apply();
        ctx.stopService(new Intent(ctx, RideWatcherService.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel fg = new NotificationChannel(CH_FG, "Süren yolculuk", NotificationManager.IMPORTANCE_LOW);
            fg.setDescription("Yolculuk sürerken durumu izler");
            nm.createNotificationChannel(fg);
            NotificationChannel up = new NotificationChannel(CH_RIDE, "Yolculuk bildirimleri", NotificationManager.IMPORTANCE_HIGH);
            up.setDescription("Sürücü bulundu, taksin geldi, yolculuk bitti");
            up.enableVibration(true);
            nm.createNotificationChannel(up);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        rideId = p.getString("rideId", "");
        lastStatus = p.getString("rideStatus", "");
        startForeground(7, builder(CH_FG).setContentTitle("HeroTaksi")
                .setContentText("Yolculuğun izleniyor").setOngoing(true).build());
        if (rideId.isEmpty() || !p.getBoolean("watching", false)) { finish(); return START_NOT_STICKY; }
        if (startedAt == 0) startedAt = System.currentTimeMillis();
        if (exec == null) {
            exec = Executors.newSingleThreadScheduledExecutor();
            exec.scheduleWithFixedDelay(new Runnable() { public void run() { poll(); } }, 1, 4, TimeUnit.SECONDS);
        }
        return START_STICKY;
    }

    // Android 15+: veri eşitleme hizmetinin günlük süresi dolarsa sistem bunu çağırır; hizmet hemen durmalı
    @Override
    public void onTimeout(int startId, int fgsType) {
        if (exec != null) { exec.shutdownNow(); exec = null; }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (exec != null) { exec.shutdownNow(); exec = null; }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    private void finish() {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("watching", false).apply();
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
        stopSelf();
    }

    private Notification.Builder builder(String ch) {
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, ch) : new Notification.Builder(this);
        Intent open = new Intent(this, Main.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return b.setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentIntent(pi);
    }

    private void poll() {
        if (System.currentTimeMillis() - startedAt > MAX_MS) { finish(); return; }
        HttpURLConnection c = null;
        try {
            URL u = new URL(RIDE_URL + URLEncoder.encode(rideId, "UTF-8"));
            c = (HttpURLConnection) u.openConnection();
            c.setRequestProperty("User-Agent", "HeroTaksi/2.2 (bg)");
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            int code = c.getResponseCode();
            if (code == 404) { finish(); return; }
            if (code != 200) return;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            r.close();
            JSONObject ride = new JSONObject(sb.toString()).optJSONObject("ride");
            if (ride == null) return;
            String st = ride.optString("status");
            if (st.equals(lastStatus)) return;
            String prev = lastStatus;
            lastStatus = st;
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("rideStatus", st).apply();
            JSONObject d = ride.optJSONObject("driver");
            String who = d == null ? "" : (d.optString("name") + " · " + d.optString("plate")).trim();
            String title = null, text = "";
            boolean end = false;
            if ((st.equals("accepted") || st.equals("arriving")) && !prev.equals("accepted") && !prev.equals("arriving")) {
                title = "Sürücün yolda"; text = who;
            } else if (st.equals("arrived")) {
                title = "Taksin geldi!"; text = who.isEmpty() ? "Sürücün alış noktasında bekliyor" : who + " seni bekliyor";
            } else if (st.equals("done")) {
                title = "Yolculuk bitti"; text = "Ödemeyi tamamlamak ve sürücünü puanlamak için dokun"; end = true;
            } else if (st.equals("cancelled")) {
                title = "Çağrı kapandı"; text = "Yeni bir taksi çağırmak için dokun"; end = true;
            } else if (st.equals("expired")) {
                title = "Yakında müsait taksi bulunamadı"; text = "Tekrar denemek için dokun"; end = true;
            }
            if (title != null && !prev.isEmpty() && !Main.visible) notifyUser(title, text);
            if (end) finish();
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void notifyUser(String title, String text) {
        Notification.Builder b = builder(CH_RIDE).setContentTitle(title).setContentText(text)
                .setAutoCancel(true).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(8, b.build());
    }
}
