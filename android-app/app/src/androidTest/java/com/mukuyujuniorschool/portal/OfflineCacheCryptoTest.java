package com.mukuyujuniorschool.portal;

import android.security.keystore.KeyProperties;
import androidx.test.runner.AndroidJUnit4;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

@RunWith(AndroidJUnit4.class)
public final class OfflineCacheCryptoTest {
    private static final byte[] MAGIC = new byte[] {0x4d, 0x4b, 0x43};
    private static final int IV_BYTES = 12;

    @Test
    public void versionedAesGcmRoundTripsAndUsesUniqueTwelveByteIvs() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            Method encrypt = method("encrypt", String.class);
            Method decrypt = method("decrypt", byte[].class);
            Set<String> ivs = new HashSet<>();

            for (int index = 0; index < 64; index++) {
                String clear = "authorized offline test payload " + index;
                byte[] cipher = (byte[]) invoke(encrypt, store, clear);
                assertArrayEquals(MAGIC, new byte[] {cipher[0], cipher[1], cipher[2]});
                assertEquals(1, cipher[3] & 0xff);
                assertEquals(IV_BYTES, cipher[4] & 0xff);
                byte[] iv = new byte[IV_BYTES];
                System.arraycopy(cipher, 5, iv, 0, IV_BYTES);
                assertTrue("AES-GCM IV was reused", ivs.add(toHex(iv)));
                assertEquals(clear, invoke(decrypt, store, cipher));
            }
        }
    }

    @Test
    public void readsLegacyUnversionedAesGcmRecords() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            invoke(method("encrypt", String.class), store, "initialize isolated test key");
            SecretKey key = existingKey(store);
            Cipher legacyCipher = Cipher.getInstance("AES/GCM/NoPadding");
            legacyCipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = legacyCipher.getIV();
            assertEquals(IV_BYTES, iv.length);
            byte[] encrypted = legacyCipher.doFinal("legacy offline value".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            byte[] legacyRecord = new byte[1 + iv.length + encrypted.length];
            legacyRecord[0] = (byte) iv.length;
            System.arraycopy(iv, 0, legacyRecord, 1, iv.length);
            System.arraycopy(encrypted, 0, legacyRecord, 1 + iv.length, encrypted.length);

            assertEquals("legacy offline value", invoke(method("decrypt", byte[].class), store, legacyRecord));
        }
    }

    @Test
    public void rejectsCiphertextWithModifiedAuthenticationTag() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            byte[] cipher = (byte[]) invoke(method("encrypt", String.class), store, "tamper test");
            cipher[cipher.length - 1] ^= 0x01;
            try {
                invoke(method("decrypt", byte[].class), store, cipher);
                fail("Modified AES-GCM ciphertext must not decrypt.");
            } catch (AEADBadTagException expected) {
                // The authentication tag rejects altered data.
            }
        }
    }

    @Test
    public void concurrentFirstUseCreatesOneReadableKeyForAllEncryptions() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            List<OfflineCacheStore> stores = new ArrayList<>();
            for (int index = 0; index < 8; index++) stores.add(fixture.newStore());
            Method encrypt = method("encrypt", String.class);
            Method decrypt = method("decrypt", byte[].class);
            int taskCount = 24;
            CountDownLatch start = new CountDownLatch(1);
            ExecutorService executor = Executors.newFixedThreadPool(8);
            List<Future<byte[]>> results = new ArrayList<>();
            try {
                for (int index = 0; index < taskCount; index++) {
                    final int task = index;
                    results.add(executor.submit(() -> {
                        start.await();
                        return (byte[]) invoke(encrypt, stores.get(task % stores.size()), "parallel payload " + task);
                    }));
                }
                start.countDown();
                for (int index = 0; index < taskCount; index++) {
                    byte[] cipher = results.get(index).get(30, TimeUnit.SECONDS);
                    assertEquals("parallel payload " + index, invoke(decrypt, stores.get(0), cipher));
                }
            } finally {
                executor.shutdownNow();
            }
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            assertTrue(keyStore.containsAlias(fixture.keyAlias()));
        }
    }

    @Test
    public void missingKeyNeverRegeneratesOverExistingCiphertext() throws Exception {
        try (OfflineCacheTestSupport fixture = new OfflineCacheTestSupport()) {
            OfflineCacheStore store = fixture.newStore();
            store.saveTokenForActor("test-enrollment-token", "test-actor");
            OfflineStateEntity before = fixture.database().cacheDao().getState();
            assertNotNull(before);
            byte[] preservedCipher = before.tokenCipher.clone();

            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            assertTrue(keyStore.containsAlias(fixture.keyAlias()));
            keyStore.deleteEntry(fixture.keyAlias());

            try {
                invoke(method("encrypt", String.class), store, "must not overwrite old data");
                fail("The missing key must not be regenerated while ciphertext exists.");
            } catch (OfflineCacheStore.KeyUnavailableException expected) {
                assertEquals("keystore_key_missing_with_saved_data", expected.reasonCode);
            }
            assertFalse(keyStore.containsAlias(fixture.keyAlias()));
            assertArrayEquals(preservedCipher, fixture.database().cacheDao().getState().tokenCipher);

            try {
                invoke(method("decrypt", byte[].class), store, preservedCipher);
                fail("Existing ciphertext must remain unreadable rather than being accepted under a new key.");
            } catch (OfflineCacheStore.KeyUnavailableException expected) {
                assertEquals("keystore_alias_missing", expected.reasonCode);
            }
            assertArrayEquals(preservedCipher, fixture.database().cacheDao().getState().tokenCipher);
        }
    }

    private static SecretKey existingKey(OfflineCacheStore store) throws Exception {
        return (SecretKey) invoke(method("getExistingKey"), store);
    }

    private static Method method(String name, Class<?>... parameterTypes) throws Exception {
        Method method = OfflineCacheStore.class.getDeclaredMethod(name, parameterTypes);
        method.setAccessible(true);
        return method;
    }

    private static Object invoke(Method method, Object receiver, Object... arguments) throws Exception {
        try {
            return method.invoke(receiver, arguments);
        } catch (InvocationTargetException exception) {
            Throwable cause = exception.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            throw exception;
        }
    }

    private static String toHex(byte[] value) {
        StringBuilder result = new StringBuilder(value.length * 2);
        for (byte item : value) result.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
        return result.toString();
    }
}
