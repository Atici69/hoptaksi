package com.herotaksi.yolcu;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Passenger session tokens encrypted with an AES-GCM key held by Android Keystore. */
public final class SecurePrefs {
    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "com.herotaksi.yolcu.session.v1";
    private static final int IV_BYTES = 12;
    private static final String SUFFIX = "_encrypted";

    private SecurePrefs() {}

    private static SecretKey getKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(STORE);
        keyStore.load(null);
        if (keyStore.containsAlias(ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(
                ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    private static String decrypt(String encoded) throws Exception {
        byte[] packed = Base64.decode(encoded, Base64.NO_WRAP);
        if (packed.length <= IV_BYTES) return "";
        byte[] iv = new byte[IV_BYTES];
        byte[] encrypted = new byte[packed.length - IV_BYTES];
        System.arraycopy(packed, 0, iv, 0, IV_BYTES);
        System.arraycopy(packed, IV_BYTES, encrypted, 0, encrypted.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
    }

    public static String getString(Context context, String preferencesName, String key) {
        SharedPreferences prefs = context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE);
        String encrypted = prefs.getString(key + SUFFIX, null);
        if (encrypted != null) {
            try {
                return decrypt(encrypted);
            } catch (Exception ignored) {
                prefs.edit().remove(key + SUFFIX).remove(key).apply();
                return "";
            }
        }

        // One-time migration from the old plaintext SharedPreferences entry.
        String legacy = prefs.getString(key, "");
        if (legacy == null || legacy.isEmpty()) return "";
        putString(context, preferencesName, key, legacy);
        String migrated = prefs.getString(key + SUFFIX, null);
        if (migrated == null) return "";
        try {
            return decrypt(migrated);
        } catch (Exception ignored) {
            prefs.edit().remove(key + SUFFIX).remove(key).apply();
            return "";
        }
    }

    public static void putString(Context context, String preferencesName, String key, String value) {
        SharedPreferences prefs = context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE);
        if (value == null || value.isEmpty()) {
            removeString(context, preferencesName, key);
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getKey());
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            ByteBuffer packed = ByteBuffer.allocate(iv.length + encrypted.length);
            packed.put(iv);
            packed.put(encrypted);
            prefs.edit()
                    .putString(key + SUFFIX, Base64.encodeToString(packed.array(), Base64.NO_WRAP))
                    .remove(key)
                    .apply();
        } catch (Exception ignored) {
            // Fail closed: never fall back to writing the session token in plaintext.
            prefs.edit().remove(key).remove(key + SUFFIX).apply();
        }
    }

    public static void removeString(Context context, String preferencesName, String key) {
        context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
                .edit().remove(key).remove(key + SUFFIX).apply();
    }
}
