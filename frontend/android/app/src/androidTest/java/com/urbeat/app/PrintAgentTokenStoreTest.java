package com.urbeat.app;

import android.content.Context;
import android.content.ContextWrapper;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.urbeat.nativeprint.PrintAgentTokenStore;

import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class PrintAgentTokenStoreTest {
    @Test
    public void securelyStoresAndLoadsPairingOnAndroidKeystore() {
        Context testContext = InstrumentationRegistry.getInstrumentation().getContext();
        Context isolated = new ContextWrapper(testContext) {
            @Override public Context getApplicationContext() { return this; }
        };
        PrintAgentTokenStore store = new PrintAgentTokenStore(isolated);
        assertTrue("AndroidKeyStore must encrypt the pairing token", store.save(
            "test-token", "test-device", "test-store", "test-name", "https://example.invalid", "android-bluetooth"));
        PrintAgentTokenStore.Session session = new PrintAgentTokenStore(isolated).load();
        assertNotNull(session);
        assertEquals("test-token", session.token);
        assertEquals("test-device", session.deviceId);
        assertEquals("test-store", session.storeId);
        assertEquals("android-bluetooth", session.connectionType);
    }
}
