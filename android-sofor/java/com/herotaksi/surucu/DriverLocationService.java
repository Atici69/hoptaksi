package com.herotaksi.surucu;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Aktif sürüş sırasında, uygulama arka plana geçtiğinde GPS örneklerini API'ye iletir.
 * Activity görünürken WebView'in mevcut konum akışı kullanılır; iki akış aynı anda gönderim yapmaz.
 * Servis yalnızca kullanıcı uygulama içinden yolculuğa başladıktan sonra açılır ve yolculuk bitince kapanır.
 */
public final class DriverLocationService extends Service {
    private static final String CHANNEL = "driver_ride_location";
    private static final int NOTIFICATION_ID = 12;
    private static final String LOCATION_URL = "https://app.herotaksi.com.tr/api/driver/location";
    private LocationManager locationManager;
    private LocationListener listener;
    private ExecutorService sender;
    private long lastSentAt = 0L;
    private volatile boolean sending = false;

    @Override
    public void onCreate() {
        super.onCreate();
        sender = Executors.newSingleThreadExecutor();
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!trackingAllowed() || !hasLocationPermission()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
            beginUpdates();
        } catch (SecurityException | IllegalStateException e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    private boolean trackingAllowed() {
        SharedPreferences p = getSharedPreferences(CallWatcherService.PREFS, MODE_PRIVATE);
        return p.getBoolean("online", false) && p.getBoolean("rideActive", false)
                && !SecurePrefs.getString(this, CallWatcherService.PREFS, "token").isEmpty();
    }

    private boolean hasLocationPermission() {
        if (Build.VERSION.SDK_INT < 23) return true;
        return checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL,
                "Aktif yolculuk konumu", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Aktif yolculuk sırasında GPS konumunun Hero Taksi'ye iletildiğini gösterir.");
        nm.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return b.setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle("Hero Taksi · Yolculuk konumu açık")
                .setContentText("Aktif yolculuk sırasında konumun güvenli şekilde iletiliyor.")
                .setOngoing(true)
                .build();
    }

    private void beginUpdates() {
        if (locationManager == null || listener != null) return;
        listener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                if (location == null || Main.visible || !trackingAllowed()) return;
                if (location.hasAccuracy() && location.getAccuracy() > 80f) return;
                long now = System.currentTimeMillis();
                if (now - lastSentAt < 3500L || sending) return;
                lastSentAt = now;
                if (sender != null && !sender.isShutdown()) {
                    sending = true;
                    try {
                        sender.execute(new Runnable() {
                            @Override public void run() { sendLocation(location); }
                        });
                    } catch (Exception e) { sending = false; }
                }
            }
            @Override public void onProviderEnabled(String provider) { }
            @Override public void onProviderDisabled(String provider) { }
            @Override @SuppressWarnings("deprecation") public void onStatusChanged(String provider, int status, android.os.Bundle extras) { }
        };
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 3500L, 4f, listener, Looper.getMainLooper());
            } else if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 5000L, 8f, listener, Looper.getMainLooper());
            }
        } catch (SecurityException ignored) {
            stopSelf();
        }
    }

    private void sendLocation(Location location) {
        if (!trackingAllowed() || Main.visible) return;
        HttpURLConnection c = null;
        try {
            String token = SecurePrefs.getString(this, CallWatcherService.PREFS, "token");
            if (token.isEmpty()) return;
            URL url = new URL(LOCATION_URL);
            c = (HttpURLConnection) url.openConnection();
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(7000);
            c.setReadTimeout(7000);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("x-driver-token", token);
            c.setRequestProperty("User-Agent", "HeroTaksiSurucu/3.2 (ride-location)");
            String json = String.format(Locale.US, "{\"lat\":%.7f,\"lon\":%.7f,\"acc\":%.1f}",
                    location.getLatitude(), location.getLongitude(),
                    location.hasAccuracy() ? location.getAccuracy() : 9999f);
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            int code = c.getResponseCode();
            if (code == 401) {
                getSharedPreferences(CallWatcherService.PREFS, MODE_PRIVATE).edit()
                        .putBoolean("online", false).putBoolean("rideActive", false).apply();
                stopSelf();
            }
        } catch (Exception ignored) {
            // Bir sonraki GPS örneği yeniden denenir; koordinatlar loglara yazılmaz.
        } finally {
            if (c != null) c.disconnect();
            sending = false;
        }
    }

    @Override
    public void onDestroy() {
        if (locationManager != null && listener != null) {
            try { locationManager.removeUpdates(listener); } catch (Exception ignored) { }
        }
        listener = null;
        if (sender != null) sender.shutdownNow();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
