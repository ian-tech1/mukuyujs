package com.mukuyujuniorschool.portal;

import android.content.Context;

import org.json.JSONException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Stores only a non-reversible actor binding for the encrypted authorized workspace cache. */
public final class NativeSessionStore {
    public static final String EXTRA_WORKSPACE_JSON = "native_workspace_json";
    private static final String PREFS = "native_session";
    private static final String KEY_ACTOR_HASH = "actor_hash";
    private static final String LEGACY_KEY_WORKSPACE = "workspace_json";

    private NativeSessionStore() { }

    /** Remove the obsolete plaintext cache left by older Android app versions. */
    public static void removeLegacyPlaintextWorkspace(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().remove(LEGACY_KEY_WORKSPACE).commit();
    }

    /** Persist only a non-reversible actor binding for an already validated cache. */
    public static void acceptActor(Context context, String actorId) throws JSONException {
        if (actorId == null || actorId.trim().isEmpty()) throw new JSONException("Offline actor binding is missing");
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY_ACTOR_HASH, actorHash(actorId)).apply();
    }

    private static String actorHash(String actorId) throws JSONException {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(actorId.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder(digest.length * 2);
            for (byte value : digest) result.append(String.format(java.util.Locale.US, "%02x", value & 0xff));
            return result.toString();
        } catch (Exception exception) {
            throw new JSONException("Could not create offline account binding");
        }
    }
}
