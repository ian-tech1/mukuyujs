package com.mukuyujuniorschool.portal;

import android.content.Context;
import androidx.room.Room;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Isolated test database and Keystore alias; never opens or clears the installed app's real store. */
final class OfflineCacheTestSupport implements AutoCloseable {
    private final Context context = InstrumentationRegistry.getInstrumentation().getContext();
    private final String databaseName = "offline-cache-test-" + UUID.randomUUID() + ".db";
    private final String keyAlias = "mukuyu.offline.test." + UUID.randomUUID();
    private final List<OfflineRoomDatabase> databases = new ArrayList<>();

    OfflineCacheStore newStore() {
        File databaseDirectory = databaseFile().getParentFile();
        if (databaseDirectory != null && !databaseDirectory.exists()
            && !databaseDirectory.mkdirs() && !databaseDirectory.isDirectory()) {
            throw new IllegalStateException("The isolated test database directory could not be created.");
        }
        OfflineRoomDatabase database = Room.databaseBuilder(context, OfflineRoomDatabase.class, databaseName)
            .addMigrations(OfflineRoomDatabase.ALL_MIGRATIONS)
            .addCallback(OfflineRoomDatabase.INITIALIZATION_CALLBACK)
            .allowMainThreadQueries()
            .build();
        database.getOpenHelper().getWritableDatabase();
        databases.add(database);
        return new OfflineCacheStore(context, database, keyAlias);
    }

    OfflineRoomDatabase database() {
        if (databases.isEmpty()) throw new IllegalStateException("Create a test store before requesting its database.");
        return databases.get(0);
    }

    String keyAlias() {
        return keyAlias;
    }

    Context context() {
        return context;
    }

    File databaseFile() {
        return context.getDatabasePath(databaseName);
    }

    @Override
    public void close() throws Exception {
        for (OfflineRoomDatabase database : databases) {
            if (database.isOpen()) database.close();
        }
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(keyAlias)) keyStore.deleteEntry(keyAlias);
        context.deleteDatabase(databaseName);
    }
}
