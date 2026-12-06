package com.herotaksi.surucu;

import android.content.Context;
import java.util.Locale;

/** Uygulamanın dili (tr · en · ar). Web tarafı seçimi HopNative.setLang ile bildirir; seçilmemişse cihaz dili kullanılır. */
final class Lang {
    private Lang() {}
    static void set(Context c, String l) {
        if (!"tr".equals(l) && !"en".equals(l) && !"ar".equals(l)) return;
        c.getSharedPreferences("hero_lang", Context.MODE_PRIVATE).edit().putString("lang", l).apply();
    }
    static String get(Context c) {
        String l = c.getSharedPreferences("hero_lang", Context.MODE_PRIVATE).getString("lang", "");
        if ("tr".equals(l) || "en".equals(l) || "ar".equals(l)) return l;
        String d = Locale.getDefault().getLanguage();
        if ("tr".equals(d)) return "tr";
        if ("ar".equals(d)) return "ar";
        return "en";
    }
    static String t(Context c, String tr, String en, String ar) {
        String l = get(c);
        return "en".equals(l) ? en : "ar".equals(l) ? ar : tr;
    }
}
