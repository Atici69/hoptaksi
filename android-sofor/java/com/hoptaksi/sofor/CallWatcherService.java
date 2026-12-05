package com.hoptaksi.sofor;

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
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class CallWatcherService extends Service {

    public static final String PREFS = "hoptaksi";
    public static final String CH_FOREGROUND = "sofor_fg";
    public static final String CH_CALLS = "sofor_calls";
    private static final String FEED_URL = "https://app.herotaksi.com.tr/api/driver/feed";

    private ScheduledExecutorService exec;
    private final Set<String> seen = new HashSet<>();

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "STOP".equals(intent.getAction())) {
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

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel fg = new NotificationChannel(CH_FOREGROUND, "Sürücü durumu", NotificationManager.IMPORTANCE_LOW);
            fg.setDescription("Arka planda çağrı izleme");
            nm.createNotificationChannel(fg);
            NotificationChannel calls = new NotificationChannel(CH_CALLS, "Yeni çağrılar", NotificationManager.IMPORTANCE_HIGH);
            calls.setDescription("Gelen taksi çağrıları");
            calls.enableVibration(true);
            nm.createNotificationChannel(calls);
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
        return b.setContentTitle("HeroTaksi Sürücü - çevrimiçi")
            .setContentText("Cagrilar arka planda izleniyor")
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentIntent(pi)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_delete, "Mola", spi)
            .build();
    }

    private void poll() {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        String driverToken = p.getString("driverToken", "");
        if (driverToken == null || driverToken.trim().isEmpty()) {
            stopSelf();
            return;
        }
        if (!p.getBoolean("online", false) || !p.getBoolean("bgListen", true)) {
            stopSelf();
            return;
        }
        HttpURLConnection c = null;
        try {
            URL u = new URL(FEED_URL + "?x=" + System.currentTimeMillis());
            c = (HttpURLConnection) u.openConnection();
            c.setRequestMethod("GET");
            c.setRequestProperty("User-Agent", "HopTaksiSofor/1.2 (bg)");
            c.setRequestProperty("x-driver-token", driverToken.trim());
            c.setRequestProperty("Cache-Control", "no-cache");
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            if (c.getResponseCode() != 200) return;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            r.close();
            JSONObject json = new JSONObject(sb.toString());
            JSONArray rides = json.optJSONArray("rides");
            if (rides == null) return;
            boolean muted = p.getBoolean("muted", false);
            for (int i = 0; i < rides.length(); i++) {
                JSONObject rd = rides.getJSONObject(i);
                String id = rd.optString("id");
                if (id.isEmpty() || seen.contains(id)) continue;
                seen.add(id);
                String pickup = rd.optString("pickup", "-");
                String dest = rd.optString("dest_label", "-");
                int fare = rd.optInt("fare", 0);
                notifyCall(id, pickup, dest, fare, muted);
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void notifyCall(String id, String pickup, String dest, int fare, boolean muted) {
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
        b.setContentTitle("Yeni çağrı")
            .setContentText(pickup + " -> " + dest + " - " + fare + " TL")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setPriority(Notification.PRIORITY_HIGH);
        if (!muted) {
            b.setDefaults(Notification.DEFAULT_SOUND);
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
    }
}
