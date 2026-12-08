package com.urbeat.nativeprint;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The device token, stored where a rooted phone cannot simply read it out.
 *
 * <p>The token is the whole authority of this phone over the store's print queue, and it never
 * expires — so a plain SharedPreferences entry would be readable by anything with file access. The
 * key lives in the AndroidKeyStore, which does not leave the device and is not part of a backup, and
 * only the AES/GCM ciphertext is written to disk.
 *
 * <p>The keystore key can disappear: restoring a backup onto a new phone, or the user clearing
 * "credentials". Both surface as a decrypt failure, which is reported as "not paired" so the seller
 * generates a fresh code instead of seeing a crash on launch.
 */
public final class PrintAgentTokenStore {

    private static final String PREFERENCES = "print_agent";
    private static final String KEY_TOKEN = "token_ct";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_STORE_ID = "store_id";
    private static final String KEY_DEVICE_NAME = "device_name";
    private static final String KEY_API_BASE_URL = "api_base_url";
    private static final String KEY_CONNECTION_TYPE = "connection_type";
    private static final String KEYSTORE_ALIAS = "urbeat.print-agent.token";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;

    /** What the agent needs to talk to the API; the token is only kept encrypted on disk. */
    public static final class Session {
        public final String token;
        public final String deviceId;
        public final String storeId;
        public final String deviceName;
        public final String apiBaseUrl;

        /**
         * The store's printer transport at pairing time (`wifi`, `android-bluetooth`, …). Kept so
         * the screen knows whether it must ask for the Bluetooth permission; empty when the store
         * had no printer row or when the pairing predates this field.
         */
        public final String connectionType;

        Session(String token, String deviceId, String storeId, String deviceName, String apiBaseUrl,
            String connectionType) {
            this.token = token;
            this.deviceId = deviceId;
            this.storeId = storeId;
            this.deviceName = deviceName;
            this.apiBaseUrl = apiBaseUrl;
            this.connectionType = connectionType;
        }
    }

    private final Context context;

    public PrintAgentTokenStore(Context context) {
        this.context = context.getApplicationContext();
    }

    /**
     * Stores a completed pairing.
     *
     * @return false when the keystore refused to encrypt, in which case nothing was written and the
     *         caller must surface the failure rather than pretend the phone is paired
     */
    public boolean save(String token, String deviceId, String storeId, String deviceName,
        String apiBaseUrl, String connectionType) {
        String ciphertext = encrypt(token);
        if (ciphertext == null) return false;

        prefs()
            .edit()
            .putString(KEY_TOKEN, ciphertext)
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_STORE_ID, storeId)
            .putString(KEY_DEVICE_NAME, deviceName)
            .putString(KEY_API_BASE_URL, apiBaseUrl)
            .putString(KEY_CONNECTION_TYPE, connectionType == null ? "" : connectionType)
            .apply();
        return true;
    }

    /** The stored session, or {@code null} when this phone is not paired (or the key is gone). */
    public Session load() {
        SharedPreferences prefs = prefs();
        String ciphertext = prefs.getString(KEY_TOKEN, null);
        if (ciphertext == null || ciphertext.isEmpty()) return null;

        String token = decrypt(ciphertext);
        if (token == null) {
            // The key no longer exists, so the ciphertext is unrecoverable: start clean instead of
            // leaving a session that fails every request with a 401 the seller cannot explain.
            clear();
            return null;
        }

        return new Session(
            token,
            prefs.getString(KEY_DEVICE_ID, ""),
            prefs.getString(KEY_STORE_ID, ""),
            prefs.getString(KEY_DEVICE_NAME, ""),
            prefs.getString(KEY_API_BASE_URL, ""),
            prefs.getString(KEY_CONNECTION_TYPE, ""));
    }

    public boolean isPaired() {
        return load() != null;
    }

    /**
     * Remembers where the API lives, so the service can be started by PrintAgentBootReceiver at
     * boot, or restarted by the system (START_STICKY) after a kill, and still poll without the
     * WebView that paired it.
     */
    public void saveApiBaseUrl(String apiBaseUrl) {
        prefs().edit().putString(KEY_API_BASE_URL, apiBaseUrl).apply();
    }

    public void clear() {
        prefs().edit().clear().apply();
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private String encrypt(String plaintext) {
        try {
            Cipher cipher = Cipher.getInstance(CIPHER);
            // AndroidKeyStore requires the provider to generate the random IV for encryption.
            cipher.init(Cipher.ENCRYPT_MODE, secretKey());
            byte[] iv = cipher.getIV();
            if (iv == null || iv.length != IV_BYTES) return null;
            byte[] body = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));

            byte[] packed = new byte[iv.length + body.length];
            System.arraycopy(iv, 0, packed, 0, iv.length);
            System.arraycopy(body, 0, packed, iv.length, body.length);
            return Base64.encodeToString(packed, Base64.NO_WRAP);
        } catch (GeneralSecurityException | RuntimeException error) {
            return null;
        }
    }

    private String decrypt(String packedBase64) {
        try {
            byte[] packed = Base64.decode(packedBase64, Base64.NO_WRAP);
            if (packed.length <= IV_BYTES) return null;

            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(GCM_TAG_BITS, packed, 0, IV_BYTES));

            byte[] body = cipher.doFinal(packed, IV_BYTES, packed.length - IV_BYTES);
            return new String(body, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | RuntimeException error) {
            return null;
        }
    }

    /** The Keystore key, created on first use. It never leaves the device and is not backed up. */
    private SecretKey secretKey() throws GeneralSecurityException {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        try {
            keyStore.load(null);
        } catch (IOException error) {
            throw new GeneralSecurityException("AndroidKeyStore is unavailable", error);
        } catch (java.security.cert.CertificateException | java.security.NoSuchAlgorithmException error) {
            throw new GeneralSecurityException("AndroidKeyStore could not be read", error);
        }

        Key existing = keyStore.getKey(KEYSTORE_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
                KEYSTORE_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            // The agent polls while the seller is away from the phone; a key that required an
            // unlock would stop printing the moment the screen locked.
            .setUserAuthenticationRequired(false)
            .build());
        return generator.generateKey();
    }
}
