package com.herotaksi.surucu;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.animation.AlphaAnimation;
import android.view.animation.Animation;
import android.view.animation.AnimationSet;
import android.view.animation.DecelerateInterpolator;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.PermissionRequest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

public class Main extends Activity {

    private static final String HOME = "https://app.herotaksi.com.tr/sofor?ui=20261213-soft1";
    private static final int BG = Color.rgb(255, 246, 227);   // kahraman teması krem zemin
    private static final int INK = Color.rgb(31, 27, 46);
    private static final int MUTED = Color.rgb(107, 98, 118);
    // Açılış ekranı: koyu zemin, sarı Herotaksi logosu (marka kararı: iki uygulama da koyu açılır)
    private static final int SPLASH_BG = Color.rgb(31, 27, 46);
    private static final int SPLASH_MUTED = Color.rgb(185, 179, 201);
    private static final int LIME = Color.rgb(154, 106, 0);   // açık zeminde okunur koyu altın

    /* Açılış ekranı en az bu kadar görünür (harita daha erken hazır olsa bile). */
    private static final int SPLASH_MIN_MS = 300;   // asıl açılış animasyonu sayfada (pelerinli taksi)
    /* Harita hiç yüklenmezse bu süre sonunda yine kapanır. */
    private static final int SPLASH_MAX_MS = 9000;

    private static final String MAP_POLL_JS =
            "(function(){var n=0;var t=setInterval(function(){n++;"
          + "var map=document.getElementById('map')||document.getElementById('lmap');"
          + "var has=!!(map&&map.querySelector('.gm-style'));"
          + "var drawn=!!(map&&map.querySelector('canvas,img,[class*=tile]'));"
          + "if(has && (drawn || n>40)){clearInterval(t);"
          + "try{window.HopTaksi.mapReady();}catch(e){}}"
          + "},250);})();";

    private WebView web;
    private FrameLayout root;
    private View splash;
    private TextView offline;
    private boolean splashGone = false;
    private long splashStart = 0;
    private final Handler ui = new Handler();

    /* Uygulama içinde açılmasına izin verilen alan adları: tam eşleşme ya da nokta sınırlı alt alan adı.
       Böylece "evilherotaksi.com.tr" gibi benzer adlı alan adları eşleşmez. */
    private static final String[] TRUSTED_HOSTS = { "app.herotaksi.com.tr" };
    /* Ödeme sağlayıcılarının yönlendirme adresleri ayrı izin listesinde tutulur. */
    private static final String[] PAYMENT_HOSTS = { "iyzipay.com", "iyzico.com", "sipay.com.tr" };

    private static boolean hostIn(String host, String[] list) {
        if (host == null) return false;
        String h = host.toLowerCase(java.util.Locale.ROOT);
        for (int i = 0; i < list.length; i++) {
            if (h.equals(list[i]) || h.endsWith("." + list[i])) return true;
        }
        return false;
    }

    /** Yalnız HTTPS ve izinli alan adları uygulama içinde açılır. */
    private static boolean inAppUrl(Uri uri) {
        return uri != null && "https".equals(uri.getScheme())
                && (hostIn(uri.getHost(), TRUSTED_HOSTS) || hostIn(uri.getHost(), PAYMENT_HOSTS));
    }

    /** Yerel köprüler ve konum izni yalnız Hero Taksi sayfalarından kullanılabilir. */
    private static boolean trustedOrigin(String origin) {
        if (origin == null) return false;
        try {
            Uri u = Uri.parse(origin);
            return "https".equals(u.getScheme()) && "app.herotaksi.com.tr".equalsIgnoreCase(u.getHost());
        } catch (Exception e) { return false; }
    }

    private void openOutside(Uri uri) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
        catch (Exception e) { /* uygun uygulama yok: yok say */ }
    }

    /* Köprü nesneleri: güvenilmeyen sayfalarda WebView'den çıkarılır. */
    private Object jsHopTaksi, jsHeroLoc, jsHopNative;
    private boolean bridgesOn = false;

    private void syncBridges(String url) {
        boolean on;
        // Ödeme sağlayıcıları WebView içinde kalabilir; ancak yerel JS köprüleri yalnızca app origin'inde açık olmalı.
        try { on = trustedOrigin(url); } catch (Exception e) { on = false; }
        if (on == bridgesOn) return;
        bridgesOn = on;
        if (on) {
            web.addJavascriptInterface(jsHopTaksi, "HopTaksi");
            web.addJavascriptInterface(jsHeroLoc, "HeroLoc");
            web.addJavascriptInterface(jsHopNative, "HopNative");
        } else {
            web.removeJavascriptInterface("HopTaksi");
            web.removeJavascriptInterface("HeroLoc");
            web.removeJavascriptInterface("HopNative");
        }
    }

    private final Runnable fadeOut = new Runnable() {
        public void run() { hideSplash(); }
    };

    private class Bridge {
        @JavascriptInterface
        public void mapReady() {
            runOnUiThread(new Runnable() {
                public void run() {
                    long elapsed = SystemClock.uptimeMillis() - splashStart;
                    long wait = Math.max(0, SPLASH_MIN_MS - elapsed);
                    ui.removeCallbacks(fadeOut);
                    ui.postDelayed(fadeOut, wait);
                }
            });
        }
    }

    public static class NativeBridge {
        private final Context ctx;
        NativeBridge(Context c){ ctx = c; }
        private SharedPreferences p(){ return ctx.getSharedPreferences(CallWatcherService.PREFS, Context.MODE_PRIVATE); }
        @JavascriptInterface
        public void setOnline(boolean b){
            SharedPreferences.Editor e = p().edit().putBoolean("online", b);
            if (!b) e.putBoolean("rideActive", false);
            e.apply();
            updateService(ctx);
            updateLocationService(ctx);
        }
        /* Konum servisi yalnızca sürücü uygulama içinden başlatılmış aktif yolculuktayken çalışır. */
        @JavascriptInterface
        public void setRideActive(boolean active){
            p().edit().putBoolean("rideActive", active).apply();
            updateLocationService(ctx);
        }
        @JavascriptInterface
        public void setLang(String l){ Lang.set(ctx, l); }
        @JavascriptInterface
        public boolean isOnline(){ return p().getBoolean("online", false); }
        @JavascriptInterface
        public void setMuted(boolean b){ p().edit().putBoolean("muted", b).apply(); }
        @JavascriptInterface
        public boolean isMuted(){ return p().getBoolean("muted", false); }
        @JavascriptInterface
        public void setBgListen(boolean b){
            p().edit().putBoolean("bgListen", b).apply();
            updateService(ctx);
        }
        @JavascriptInterface
        public boolean isBgListen(){ return p().getBoolean("bgListen", true); }
        /* Çağrı sesi: Hero'ya özel zil (res/raw/hero_zil.ogg) alarm ses kanalından, tam seviyede çalar;
           medya ya da bildirim sesi kısık olsa da duyulur. Dosya açılamazsa yedek bip sesi çalar. */
        @JavascriptInterface
        public void ring(){
            try {
                if (p().getBoolean("muted", false)) return;
                synchronized (NativeBridge.class) {
                    if (player != null && player.isPlaying()) return;
                    if (player == null) {
                        player = new android.media.MediaPlayer();
                        player.setAudioAttributes(new android.media.AudioAttributes.Builder()
                            .setUsage(android.media.AudioAttributes.USAGE_ALARM)
                            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
                        player.setDataSource(ctx, android.net.Uri.parse("android.resource://" + ctx.getPackageName() + "/raw/hero_zil"));
                        player.prepare();
                        player.setVolume(1f, 1f);
                    }
                    player.seekTo(0);
                    player.start();
                }
            } catch (Exception e) {
                try {
                    synchronized (NativeBridge.class) {
                        if (player != null) { try { player.release(); } catch (Exception ignored) {} player = null; }
                        if (tone == null) tone = new android.media.ToneGenerator(android.media.AudioManager.STREAM_ALARM, 100);
                        tone.startTone(android.media.ToneGenerator.TONE_PROP_BEEP2, 900);
                    }
                } catch (Exception ignored) {}
            }
        }
        @JavascriptInterface
        public void stopRing(){
            try { synchronized (NativeBridge.class) { if (player != null && player.isPlaying()) { player.pause(); player.seekTo(0); } if (tone != null) tone.stopTone(); } } catch (Exception ignored) {}
        }
        private static android.media.MediaPlayer player;
        private static android.media.ToneGenerator tone;
        /* Arka plan çağrı izleyicisi /api/driver/feed'e bu anahtarla bağlanır (yoksa sunucu 401 döner) */
        @JavascriptInterface
        public void setToken(String v){ SecurePrefs.putString(ctx, CallWatcherService.PREFS, "token", v==null?"":v); }
        @JavascriptInterface
        public void clearToken(){ SecurePrefs.removeString(ctx, CallWatcherService.PREFS, "token"); p().edit().putBoolean("online", false).putBoolean("rideActive", false).apply(); updateService(ctx); updateLocationService(ctx); }
        @JavascriptInterface
        public void setPlate(String v){ p().edit().putString("plate", v==null?"":v).apply(); }
        /* Yüzen logo: uygulama arka plandayken (ör. navigasyonda) HeroTaksi logosu ekranda yüzer */
        @JavascriptInterface
        public void clearNotifications(){ CallWatcherService.clearCalls(ctx); }
        /* Pil optimizasyonu kapalı mı (uygulama arka planda serbestçe çalışabilir mi) */
        @JavascriptInterface
        public boolean batteryOk(){
            try {
                if (Build.VERSION.SDK_INT < 23) return true;
                android.os.PowerManager pm = (android.os.PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
            } catch (Exception e) { return true; }
        }
        @JavascriptInterface
        public void openBatterySettings(){
            try {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + ctx.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
            } catch (Exception ignored) {}
        }
        private static void updateService(Context ctx){
            SharedPreferences p = ctx.getSharedPreferences(CallWatcherService.PREFS, Context.MODE_PRIVATE);
            boolean online = p.getBoolean("online", false);
            boolean bg = p.getBoolean("bgListen", true);
            Intent i = new Intent(ctx, CallWatcherService.class);
            if (online && bg) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
                else ctx.startService(i);
            } else {
                ctx.stopService(i);
            }
        }
        static void updateLocationServiceFromActivity(Context ctx){ updateLocationService(ctx); }
        private static void updateLocationService(Context ctx){
            SharedPreferences p = ctx.getSharedPreferences(CallWatcherService.PREFS, Context.MODE_PRIVATE);
            boolean active = p.getBoolean("online", false) && p.getBoolean("rideActive", false);
            boolean granted = Build.VERSION.SDK_INT < 23
                || ctx.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ctx.checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            Intent i = new Intent(ctx, DriverLocationService.class);
            if (active && granted) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
                    else ctx.startService(i);
                } catch (Exception ignored) { }
            } else {
                ctx.stopService(i);
            }
        }
    }

    /** Hassas ya da yaklaşık konum izinlerinden biri verilmiş mi */
    boolean hasLocation() {
        if (Build.VERSION.SDK_INT < 23) return true;
        return checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }
    void askLocation() {
        if (Build.VERSION.SDK_INT >= 23 && !hasLocation()) {
            requestPermissions(new String[]{android.Manifest.permission.ACCESS_FINE_LOCATION,
                    android.Manifest.permission.ACCESS_COARSE_LOCATION}, 2001);
        }
    }
    boolean gpsOn() {
        try {
            android.location.LocationManager lm = (android.location.LocationManager) getSystemService(Context.LOCATION_SERVICE);
            return lm != null && (lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER)
                || lm.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER));
        } catch (Exception e) { return true; }
    }

    /** Web sayfasının konum izni ve ayarlar için kullandığı köprü (window.HeroLoc) */
    private class LocBridge {
        @JavascriptInterface public String status() {
            if (hasLocation()) return gpsOn() ? "granted" : "gps-off";
            if (Build.VERSION.SDK_INT >= 23 && askedBefore() && !shouldShowRequestPermissionRationale(android.Manifest.permission.ACCESS_FINE_LOCATION)) return "blocked";
            return "denied";
        }
        @JavascriptInterface public void request() { runOnUiThread(new Runnable() { public void run() { markAsked(); askLocation(); } }); }
        @JavascriptInterface public void openAppSettings() {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception e) { }
            } });
        }
        @JavascriptInterface public void openLocationSettings() {
            runOnUiThread(new Runnable() { public void run() {
                try { startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)); } catch (Exception e) { }
            } });
        }
    }
    boolean askedBefore() { return getSharedPreferences("hero_loc", MODE_PRIVATE).getBoolean("asked", false); }
    void markAsked() { getSharedPreferences("hero_loc", MODE_PRIVATE).edit().putBoolean("asked", true).apply(); }

    private String geoOrigin;
    private GeolocationPermissions.Callback geoCallback;
    private PermissionRequest cameraPermissionRequest;
    boolean hasCamera() { return Build.VERSION.SDK_INT < 23 || checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED; }
    /* uygulama içi sesli arama (yolcuyu ara) mikrofonu kullanır */
    boolean hasMic() { return Build.VERSION.SDK_INT < 23 || checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED; }
    /* sayfanın istediği kamera / mikrofon kaynaklarından izni verilmiş olanlar */
    String[] grantable(PermissionRequest r) {
        java.util.ArrayList<String> ok = new java.util.ArrayList<String>();
        for (String res : r.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && hasCamera()) ok.add(res);
            else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && hasMic()) ok.add(res);
        }
        return ok.toArray(new String[0]);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 2001) {
            NativeBridge.updateLocationServiceFromActivity(this);
            if (web != null) {
                // sayfaya haber ver: izin durumu değişti (konum yeniden istenebilir)
                web.evaluateJavascript("try{window.dispatchEvent(new Event('herolocperm'))}catch(e){}", null);
            }
        }
        if (requestCode == 2001 && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocation(), false);
            geoCallback = null;
        }
        if (requestCode == 2002 && cameraPermissionRequest != null) {
            PermissionRequest pending = cameraPermissionRequest;
            cameraPermissionRequest = null;
            String[] ok = grantable(pending);
            if (ok.length > 0) pending.grant(ok);
            else pending.deny();
        }
    }

    // Android 15+ (hedef API 35 ve üstü) uygulamayı kenardan kenara çizer: durum çubuğu, gezinme çubuğu ve klavye
    // içeriğin üstüne biner. Kök görünüme bu alanlar kadar iç boşluk verilir; üst şerit topColor renginde kalır.
    void fitSystemBars(final FrameLayout v, final int topColor, final int bgColor) {
        if (Build.VERSION.SDK_INT < 35) return;
        v.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            public android.view.WindowInsets onApplyWindowInsets(View view, android.view.WindowInsets in) {
                android.graphics.Insets b = in.getInsets(android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                view.setPadding(b.left, b.top, b.right, b.bottom);
                android.graphics.drawable.LayerDrawable bg = new android.graphics.drawable.LayerDrawable(new android.graphics.drawable.Drawable[]{
                        new android.graphics.drawable.ColorDrawable(bgColor), new android.graphics.drawable.ColorDrawable(topColor)});
                bg.setLayerGravity(1, Gravity.TOP | Gravity.FILL_HORIZONTAL);
                bg.setLayerHeight(1, b.top);
                view.setBackground(bg);
                return android.view.WindowInsets.CONSUMED;
            }
        });
        android.view.WindowInsetsController c = getWindow().getInsetsController();
        if (c != null) {
            int light = android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    | (topColor == bgColor ? android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS : 0);
            c.setSystemBarsAppearance(light, android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Android aynı anda tek izin penceresi gösterir: konum ve bildirim izni tek istekte
        java.util.ArrayList<String> perms = new java.util.ArrayList<String>();
        if (!hasLocation()) {
            perms.add(android.Manifest.permission.ACCESS_FINE_LOCATION);
            perms.add(android.Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            perms.add(android.Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!perms.isEmpty() && !askedBefore()) {
            markAsked();
            requestPermissions(perms.toArray(new String[0]), 2001);
        } else if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 1001);
        }

        Window w = getWindow();
        w.setStatusBarColor(INK);   // sürücü uygulamasının koyu başlığıyla aynı
        w.setNavigationBarColor(BG);
        if (Build.VERSION.SDK_INT >= 26) w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(true);
        if (Build.VERSION.SDK_INT >= 26) {
            s.setSafeBrowsingEnabled(true);
        }
        s.setUserAgentString(s.getUserAgentString() + " HeroTaksiSurucu/3.0");

        jsHopTaksi = new Bridge();
        jsHeroLoc = new LocBridge();
        jsHopNative = new NativeBridge(this);
        syncBridges(HOME);   // köprüler yalnız Hero Taksi adresinde açık

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() { public void run() {
                    if (!trustedOrigin(request.getOrigin().toString())) { request.deny(); return; }
                    // yalnız kamera (selfie, belge) ve mikrofon (uygulama içi sesli arama) verilebilir
                    boolean video = false, audio = false;
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) video = true;
                        else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) audio = true;
                        else { request.deny(); return; }
                    }
                    if (!video && !audio) { request.deny(); return; }
                    java.util.ArrayList<String> need = new java.util.ArrayList<String>();
                    if (video && !hasCamera()) need.add(android.Manifest.permission.CAMERA);
                    if (audio && !hasMic()) need.add(android.Manifest.permission.RECORD_AUDIO);
                    if (need.isEmpty()) request.grant(request.getResources());
                    else {
                        if (cameraPermissionRequest != null) { try { cameraPermissionRequest.deny(); } catch (Exception ignored) {} }
                        cameraPermissionRequest = request;
                        requestPermissions(need.toArray(new String[0]), 2002);
                    }
                }});
            }
            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (cameraPermissionRequest == request) cameraPermissionRequest = null;
            }
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                // konum izni yalnız güvenilir sayfaya verilir
                if (!trustedOrigin(origin)) { callback.invoke(origin, false, false); return; }
                if (!hasLocation()) {
                    if (geoCallback != null) geoCallback.invoke(geoOrigin, false, false); // bekleyen eski istek
                    geoOrigin = origin;
                    geoCallback = callback;
                    markAsked();
                    askLocation();
                } else {
                    callback.invoke(origin, true, false);
                }
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (inAppUrl(uri)) return false;   // Hero Taksi sayfaları ve ödeme adresleri uygulama içinde açılır
                // Ödeme 3D yönlendirmeleri (banka sayfaları) ve sayfanın kendi yönlendirmeleri uygulama içinde kalır;
                // kullanıcının dokunarak açtığı yabancı bağlantılar sistem tarayıcısına gider.
                if (request.isRedirect() || !request.hasGesture()) return false;
                openOutside(uri);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                // güvenilmeyen sayfa açılıyorsa yerel köprüler kapatılır
                syncBridges(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (offline != null) offline.setVisibility(View.GONE);
                view.evaluateJavascript(MAP_POLL_JS, null);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    hideSplash();
                    showOffline();
                }
            }
        });

        web.loadUrl(HOME);

        offline = new TextView(this);
        offline.setText(Lang.t(Main.this, "Bağlantı kurulamadı.\n\nİnternetini kontrol edip\nuygulamayı yeniden aç.", "Could not connect.\n\nCheck your internet\nand reopen the app.", "تعذّر الاتصال.\n\nتحقّق من الإنترنت\nوأعد فتح التطبيق."));
        offline.setTextColor(LIME);
        offline.setTextSize(16f);
        offline.setGravity(Gravity.CENTER);
        offline.setBackgroundColor(BG);
        offline.setVisibility(View.GONE);
        offline.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                offline.setVisibility(View.GONE);
                web.loadUrl(HOME);
            }
        });

        splash = buildSplash();
        splashStart = SystemClock.uptimeMillis();
        ui.postDelayed(fadeOut, SPLASH_MAX_MS);

        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
        root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        fitSystemBars(root, INK, BG);
    }

    /** Ekranın ortasında HeroTaksi logosu + "harita yükleniyor" notu. */
    private View buildSplash() {
        FrameLayout holder = new FrameLayout(this);
        holder.setBackgroundColor(SPLASH_BG);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);

        float d = getResources().getDisplayMetrics().density;
        int screenW = getResources().getDisplayMetrics().widthPixels;
        int logoW = (int) (screenW * 0.80f);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.splash_logo);
        logo.setAdjustViewBounds(true);
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        col.addView(logo, new LinearLayout.LayoutParams(logoW,
                LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView sub = new TextView(this);
        sub.setText(Lang.t(Main.this, "sürücü paneline bağlanılıyor…", "connecting to the driver panel…", "جارٍ الاتصال بلوحة السائق…"));
        sub.setTextColor(SPLASH_MUTED);
        sub.setTextSize(13f);
        sub.setTypeface(Typeface.DEFAULT_BOLD);
        sub.setLetterSpacing(0.06f);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(-2, -2);
        slp.topMargin = (int) (34 * d);
        col.addView(sub, slp);

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER);
        holder.addView(col, lp);

        // logo ve yazı yumuşakça belirsin
        AnimationSet in = new AnimationSet(true);
        AlphaAnimation alpha = new AlphaAnimation(0f, 1f);
        alpha.setDuration(600);
        in.addAnimation(alpha);
        in.setInterpolator(new DecelerateInterpolator());
        col.startAnimation(in);

        return holder;
    }

    private void hideSplash() {
        if (splashGone || splash == null) return;
        splashGone = true;
        ui.removeCallbacks(fadeOut);
        AlphaAnimation fade = new AlphaAnimation(1f, 0f);
        fade.setDuration(380);
        fade.setAnimationListener(new Animation.AnimationListener() {
            public void onAnimationStart(Animation a) { }
            public void onAnimationRepeat(Animation a) { }
            public void onAnimationEnd(Animation a) {
                splash.setVisibility(View.GONE);
            }
        });
        splash.startAnimation(fade);
    }

    private void showOffline() {
        if (offline != null) offline.setVisibility(View.VISIBLE);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack()) {
            web.goBack();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            // Ana sayfada geri: uygulamayı kapatma, arka plana al.
            moveTaskToBack(true);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        // Sürücü uygulamayı açtı: bildirim çubuğundaki eski çağrı bildirimleri okunmuş sayılır ve silinir
        CallWatcherService.clearCalls(this);
    }

    /** Uygulama ekrandayken çağrı zaten uygulamanın içinde çalar; bildirim çubuğu doldurulmaz. */
    static volatile boolean visible = false;

    @Override
    protected void onPause() {
        super.onPause();
        visible = false;
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacks(fadeOut);

        // Activity kapanırken WebView kamera izni bekliyor olabilir.
        // Bekleyen izin isteğini açıkça reddet; aksi halde WebChromeClient tarafında
        // eski PermissionRequest referansı yaşamaya devam edebilir.
        if (cameraPermissionRequest != null) {
            try { cameraPermissionRequest.deny(); } catch (Exception ignored) {}
            cameraPermissionRequest = null;
        }

        // Bekleyen konum izni geri çağrısını da kapat.
        if (geoCallback != null) {
            try { geoCallback.invoke(geoOrigin, false, false); } catch (Exception ignored) {}
            geoCallback = null;
            geoOrigin = null;
        }

        // Modal açıkken Activity kapanırsa kamera izlerini serbest bırak.
        if (web != null) {
            try {
                web.evaluateJavascript(
                    "try{if(typeof closeSelfieCapture==='function')closeSelfieCapture();" +
                    "else if(window.SELFIE_STREAM){window.SELFIE_STREAM.getTracks().forEach(function(t){t.stop();});}}" +
                    "catch(e){}", null);
            } catch (Exception ignored) {}
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
