package com.hoptaksi.app;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.animation.AlphaAnimation;
import android.view.animation.Animation;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

public class Main extends Activity {

    private static final String HOME = "https://hop-yozlcr.freebuff.site/";
    private static final int BG = Color.rgb(11, 15, 20);
    private static final int LIME = Color.rgb(200, 255, 61);
    private static final int MUTED = Color.rgb(139, 153, 168);
    private static final int SPLASH_MAX_MS = 12000;

    /* Harita karoları yüklenince JS tarafı window.HopTaksi.mapReady() çağırır. */
    private static final String MAP_POLL_JS =
            "(function(){var n=0;var t=setInterval(function(){n++;"
          + "var c=document.querySelectorAll('.leaflet-tile-loaded').length;"
          + "var has=!!document.querySelector('.leaflet-container');"
          + "if(has && (c>=6 || n>48)){clearInterval(t);"
          + "try{window.HopTaksi.mapReady();}catch(e){}}"
          + "},250);})();";

    private WebView web;
    private FrameLayout root;
    private View splash;
    private TextView offline;
    private boolean splashGone = false;
    private final Handler ui = new Handler();

    private final Runnable splashFallback = new Runnable() {
        public void run() { hideSplash(); }
    };

    private class Bridge {
        @JavascriptInterface
        public void mapReady() {
            runOnUiThread(new Runnable() {
                public void run() { hideSplash(); }
            });
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window w = getWindow();
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(BG);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= 26) {
            s.setSafeBrowsingEnabled(true);
        }
        s.setUserAgentString(s.getUserAgentString() + " HopTaksiApp/1.0");

        web.addJavascriptInterface(new Bridge(), "HopTaksi");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String u = request.getUrl().toString();
                return !(u.startsWith("https://hop-yozlcr.freebuff.site")
                        || u.startsWith("https://tile.openstreetmap.org")
                        || u.startsWith("https://unpkg.com"));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (offline != null) offline.setVisibility(View.GONE);
                view.evaluateJavascript(MAP_POLL_JS, null);
                ui.removeCallbacks(splashFallback);
                ui.postDelayed(splashFallback, SPLASH_MAX_MS);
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
        offline.setText("Bağlantı kurulamadı.\n\nİnternetini kontrol edip\nuygulamayı yeniden aç.");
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

        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
        root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
    }

    /** Koyu zemin üzerinde HopTaksi ikonu ve adı. */
    private View buildSplash() {
        FrameLayout holder = new FrameLayout(this);
        holder.setBackgroundColor(BG);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);

        float d = getResources().getDisplayMetrics().density;

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        int size = (int) (116 * d);
        col.addView(logo, new LinearLayout.LayoutParams(size, size));

        TextView name = new TextView(this);
        name.setText("HopTaksi");
        name.setTextColor(LIME);
        name.setTextSize(26f);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(-2, -2);
        nlp.topMargin = (int) (18 * d);
        col.addView(name, nlp);

        TextView sub = new TextView(this);
        sub.setText("harita yükleniyor…");
        sub.setTextColor(MUTED);
        sub.setTextSize(12.5f);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(-2, -2);
        slp.topMargin = (int) (8 * d);
        col.addView(sub, slp);

        FrameLayout.LayoutParams lp =
                new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER);
        holder.addView(col, lp);
        return holder;
    }

    private void hideSplash() {
        if (splashGone || splash == null) return;
        splashGone = true;
        ui.removeCallbacks(splashFallback);
        AlphaAnimation fade = new AlphaAnimation(1f, 0f);
        fade.setDuration(280);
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
    protected void onDestroy() {
        ui.removeCallbacks(splashFallback);
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
