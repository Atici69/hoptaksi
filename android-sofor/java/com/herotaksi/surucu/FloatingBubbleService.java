package com.herotaksi.surucu;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.IBinder;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;

/** User-enabled draggable shortcut shown above other apps. */
public final class FloatingBubbleService extends Service {
    private static final String CHANNEL = "hero_driver_bubble";
    private WindowManager window;
    private View bubble;
    private WindowManager.LayoutParams params;
    private float downX, downY, touchX, touchY;
    private boolean dragged;
    private long downAt;

    @Override public void onCreate() {
        super.onCreate();
        createChannel();
        Intent open = new Intent(this, Main.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 41, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Hero Taksi sürücü kısayolu açık")
            .setContentText("Logoya dokunarak sürücü uygulamasına dön. Kapatmak için basılı tut.")
            .setContentIntent(pi).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(41, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(41, n);
        }
        if (Build.VERSION.SDK_INT >= 23 && !android.provider.Settings.canDrawOverlays(this)) {
            stopSelf();
            return;
        }
        showBubble();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel c = new NotificationChannel(CHANNEL,
                "Hero Taksi yüzen logo", NotificationManager.IMPORTANCE_LOW);
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(c);
        }
    }

    private void showBubble() {
        window = (WindowManager)getSystemService(WINDOW_SERVICE);
        FrameLayout frame = new FrameLayout(this);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xFFF8F4EA);
        bg.setShape(GradientDrawable.OVAL);
        bg.setStroke(dp(2), 0xFFDAA520);
        frame.setBackground(bg);
        frame.setElevation(dp(8));
        frame.setContentDescription("Hero Taksi sürücü uygulamasını aç. Kapatmak için basılı tut.");
        frame.setPadding(dp(7), dp(7), dp(7), dp(7));
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
        frame.addView(icon, new FrameLayout.LayoutParams(-1, -1));
        int type = Build.VERSION.SDK_INT >= 26
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;
        params = new WindowManager.LayoutParams(dp(58), dp(58), type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = dp(12);
        params.y = dp(180);
        frame.setOnTouchListener(new View.OnTouchListener() {
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = e.getRawX(); downY = e.getRawY(); downAt = android.os.SystemClock.elapsedRealtime();
                        touchX = params.x; touchY = params.y; dragged = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                        if (Math.abs(dx) + Math.abs(dy) > dp(6)) dragged = true;
                        if (dragged) {
                            params.x = (int)(touchX + dx);
                            params.y = (int)(touchY + dy);
                            try { window.updateViewLayout(bubble, params); } catch (Exception ignored) {}
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!dragged) {
                            if (android.os.SystemClock.elapsedRealtime() - downAt >= 700) {
                                getSharedPreferences("hoptaksi", MODE_PRIVATE).edit().putBoolean("floating_enabled", false).apply();
                                stopSelf();
                            } else openDriver();
                        }
                        return true;
                }
                return true;
            }
        });
        bubble = frame;
        try { window.addView(bubble, params); } catch (Exception e) { stopSelf(); }
    }

    private void openDriver() {
        Intent i = new Intent(this, Main.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        startActivity(i);
    }
    private int dp(int v) { return (int)(v * getResources().getDisplayMetrics().density + 0.5f); }

    @Override public int onStartCommand(Intent intent, int flags, int startId) { return START_STICKY; }
    @Override public void onDestroy() {
        if (window != null && bubble != null) try { window.removeView(bubble); } catch (Exception ignored) {}
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
