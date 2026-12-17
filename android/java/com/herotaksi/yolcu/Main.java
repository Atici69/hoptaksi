package com.herotaksi.yolcu;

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
import android.content.Context;
import android.provider.Settings;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.content.Intent;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.PermissionRequest;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

public class Main extends Activity {

    /** Uygulama ön plandayken arka plan izleyicisi bildirim göstermez */
    static volatile boolean visible = false;

    /** Web sayfasının yolculuk izleyicisini başlatıp durdurduğu köprü (window.HopNative) */
    private class NativeBridge {
        @JavascriptInterface
        public void setToken(String value) {
            SecurePrefs.putString(Main.this, RideWatcherService.PREFS, "ptoken", value == null ? "" : value);
        }
        @JavascriptInterface
        public void clearToken() {
            SecurePrefs.removeString(Main.this, RideWatcherService.PREFS, "ptoken");
        }
        @JavascriptInterface
        public void watchRide(final String id) {
            runOnUiThread(new Runnable() { public void run() {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 3001);
                }
                RideWatcherService.start(Main.this, id);
            }});
        }
        @JavascriptInterface
        public void stopRide() { RideWatcherService.stop(Main.this); }
        @JavascriptInterface
        public void setLang(String l) { Lang.set(Main.this, l); }
    }


    private static final String HOME = "https://app.herotaksi.com.tr/";
    private static final int BG = Color.rgb(255, 246, 227);   // kahraman teması krem zemin
    private static final int INK = Color.rgb(31, 27, 46);
    private static final int MUTED = Color.rgb(107, 98, 118);
    // Açılış ekranı: koyu zemin, sarı Herotaksi logosu (marka kararı: iki uygulama da koyu açılır)
    private static final int SPLASH_BG = Color.rgb(59, 71, 89);
    private static final int SPLASH_MUTED = Color.rgb(231, 225, 213);
    private static final int LIME = Color.rgb(154, 106, 0);   // açık zeminde okunur koyu altın

    /* Açılış ekranı en az bu kadar görünür (harita daha erken hazır olsa bile). */
    private static final int SPLASH_MIN_MS = 1500;  // sade logo ve panel adı 1,5 saniye görünür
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

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 2001 && web != null) {
            // sayfaya haber ver: izin durumu değişti (konum yeniden istenebilir)
            web.evaluateJavascript("try{window.dispatchEvent(new Event('herolocperm'))}catch(e){}", null);
        }
        if (requestCode == 2001 && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocation(), false);
            geoCallback = null;
        }
        if (requestCode == 2003 && micRequest != null) {
            PermissionRequest pending = micRequest;
            micRequest = null;
            if (hasMic()) pending.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else pending.deny();
        }
    }

    /* uygulama içi sesli arama (sürücüyü ara): yalnız mikrofon, yalnız Hero Taksi sayfasına */
    private PermissionRequest micRequest;
    boolean hasMic() { return Build.VERSION.SDK_INT < 23 || checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED; }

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

        if (!askedBefore()) { markAsked(); askLocation(); }

        Window w = getWindow();
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(BG);
        if (Build.VERSION.SDK_INT >= 23) w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
            | (Build.VERSION.SDK_INT >= 26 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0));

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
        s.setUserAgentString(s.getUserAgentString() + " HeroTaksiApp/3.0");

        jsHopTaksi = new Bridge();
        jsHeroLoc = new LocBridge();
        jsHopNative = new NativeBridge();
        syncBridges(HOME);   // köprüler yalnız Hero Taksi adresinde açık

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() { public void run() {
                    if (!trustedOrigin(request.getOrigin().toString())) { request.deny(); return; }
                    for (String resource : request.getResources()) {
                        if (!PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) { request.deny(); return; }
                    }
                    if (hasMic()) request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    else {
                        if (micRequest != null) { try { micRequest.deny(); } catch (Exception ignored) {} }
                        micRequest = request;
                        requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, 2003);
                    }
                }});
            }
            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (micRequest == request) micRequest = null;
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
        fitSystemBars(root, BG, BG);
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
        sub.setText(Lang.t(Main.this, "Yolcu Paneli", "Passenger Panel", "لوحة الراكب"));
        sub.setTextColor(SPLASH_MUTED);
        sub.setTextSize(13f);
        sub.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        sub.setLetterSpacing(0.06f);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(-2, -2);
        slp.topMargin = (int) (20 * d);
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
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onResume() { super.onResume(); visible = true; }

    @Override
    protected void onPause() { visible = false; super.onPause(); }

    @Override
    protected void onDestroy() {
        ui.removeCallbacks(fadeOut);
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
