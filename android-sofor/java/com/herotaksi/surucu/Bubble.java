package com.herotaksi.surucu;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;

/**
 * Yüzen logo (BiTaksi / Uber sürücü uygulamalarındaki gibi).
 * Sürücü çevrimiçiyken uygulama arka plana geçince (ör. navigasyon açıkken) ekranda HeroTaksi logosu yüzer.
 * Dokununca uygulama öne gelir; sürüklenip ekran kenarına bırakılabilir; yeni çağrıda kırmızı nokta yanar.
 * "Diğer uygulamaların üzerinde göster" izni gerekir; izin yoksa hiçbir şey göstermez.
 */
final class Bubble {
    private Bubble() {}

    private static FrameLayout view;
    private static View dot;
    private static WindowManager.LayoutParams lp;
    private static final Handler ui = new Handler(Looper.getMainLooper());

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(CallWatcherService.PREFS, Context.MODE_PRIVATE);
    }
    static boolean allowed(Context c) {
        return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c);
    }
    static boolean enabled(Context c) { return prefs(c).getBoolean("bubble", true); }

    /** Uygulama arka plana geçince çağrılır: çevrimiçi, açık ve izinliyse logoyu gösterir. */
    static void showIfNeeded(final Context ctx) {
        final Context c = ctx.getApplicationContext();
        ui.post(new Runnable() { public void run() {
            if (view != null) return;
            if (!prefs(c).getBoolean("online", false) || !enabled(c) || !allowed(c)) return;
            try { add(c); } catch (Exception ignored) { view = null; }
        }});
    }

    static void hide(final Context ctx) {
        final Context c = ctx.getApplicationContext();
        ui.post(new Runnable() { public void run() {
            if (view == null) return;
            try { ((WindowManager) c.getSystemService(Context.WINDOW_SERVICE)).removeView(view); } catch (Exception ignored) {}
            view = null; dot = null;
        }});
    }

    /** Arka planda yeni çağrı düşünce logonun üstünde kırmızı nokta yakar. */
    static void alert(final Context ctx) {
        ui.post(new Runnable() { public void run() { if (dot != null) dot.setVisibility(View.VISIBLE); }});
    }

    private static int dp(Context c, int v) {
        return Math.round(v * c.getResources().getDisplayMetrics().density);
    }

    private static void add(final Context c) {
        final WindowManager wm = (WindowManager) c.getSystemService(Context.WINDOW_SERVICE);
        final int size = dp(c, 60);

        FrameLayout box = new FrameLayout(c);
        // Kare yüzen logo (herkesinki yuvarlak; bizimki kare): koyu zemin, sarı H + "ero"
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.RECTANGLE);
        bg.setCornerRadius(dp(c, 15));
        bg.setColor(Color.parseColor("#1F1B2E"));
        box.setBackground(bg);
        if (Build.VERSION.SDK_INT >= 21) box.setElevation(dp(c, 8));
        box.setContentDescription("HeroTaksi");

        ImageView logo = new ImageView(c);
        logo.setImageResource(R.drawable.bubble_logo);
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        box.addView(logo, new FrameLayout.LayoutParams(size, size, Gravity.CENTER));

        View red = new View(c);
        GradientDrawable rb = new GradientDrawable();
        rb.setShape(GradientDrawable.OVAL);
        rb.setColor(Color.parseColor("#E8553B"));
        rb.setStroke(dp(c, 2), Color.WHITE);
        red.setBackground(rb);
        red.setVisibility(View.GONE);
        FrameLayout.LayoutParams lpRed = new FrameLayout.LayoutParams(dp(c, 16), dp(c, 16), Gravity.TOP | Gravity.END);
        box.addView(red, lpRed);

        int type = Build.VERSION.SDK_INT >= 26
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        final WindowManager.LayoutParams p = new WindowManager.LayoutParams(size, size, type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        p.gravity = Gravity.TOP | Gravity.START;
        DisplayMetrics dm = c.getResources().getDisplayMetrics();
        p.x = prefs(c).getInt("bubbleX", dm.widthPixels - size - dp(c, 8));
        p.y = prefs(c).getInt("bubbleY", dm.heightPixels / 3);

        box.setOnTouchListener(new View.OnTouchListener() {
            int sx, sy; float tx, ty; boolean moved;
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        sx = p.x; sy = p.y; tx = e.getRawX(); ty = e.getRawY(); moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = Math.round(e.getRawX() - tx), dy = Math.round(e.getRawY() - ty);
                        if (Math.abs(dx) > dp(c, 6) || Math.abs(dy) > dp(c, 6)) moved = true;
                        p.x = sx + dx; p.y = sy + dy;
                        try { wm.updateViewLayout(v, p); } catch (Exception ignored) {}
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!moved) { open(c); return true; }
                        DisplayMetrics m = c.getResources().getDisplayMetrics();
                        p.x = (p.x + size / 2 < m.widthPixels / 2) ? dp(c, 8) : m.widthPixels - size - dp(c, 8);
                        p.y = Math.max(dp(c, 24), Math.min(m.heightPixels - size - dp(c, 48), p.y));
                        try { wm.updateViewLayout(v, p); } catch (Exception ignored) {}
                        prefs(c).edit().putInt("bubbleX", p.x).putInt("bubbleY", p.y).apply();
                        return true;
                }
                return false;
            }
        });

        wm.addView(box, p);
        view = box; dot = red; lp = p;
    }

    private static void open(Context c) {
        Intent i = new Intent(c, Main.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try { c.startActivity(i); } catch (Exception ignored) {}
    }
}
