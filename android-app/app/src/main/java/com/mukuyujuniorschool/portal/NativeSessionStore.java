package com.mukuyujuniorschool.portal;

import android.content.Context;
import android.content.Intent;

import org.json.JSONException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Stores only the server-authorized workspace handoff; credentials never enter this store. */
public final class NativeSessionStore {
    public static final String EXTRA_WORKSPACE_JSON = "native_workspace_json";
    private static final String PREFS = "native_session";
    private static final String KEY_WORKSPACE = "workspace_json";
    private static final String KEY_ACTOR_HASH = "actor_hash";

    private NativeSessionStore() { }

    public static void acceptHandoff(Context context, Intent intent) throws JSONException {
        if (intent == null) throw new JSONException("Native session handoff is missing");
        String json = intent.getStringExtra(EXTRA_WORKSPACE_JSON);
        NativeWorkspaceDto dto = NativeWorkspaceDto.parse(json);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY_WORKSPACE, json)
            .putString(KEY_ACTOR_HASH, actorHash(dto.actorId)).apply();
    }

    /** Persist only a non-reversible actor binding for an already validated cache. */
    public static void acceptActor(Context context, String actorId) throws JSONException {
        if (actorId == null || actorId.trim().isEmpty()) throw new JSONException("Offline actor binding is missing");
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY_ACTOR_HASH, actorHash(actorId)).apply();
    }

    public static NativeWorkspaceDto read(Context context) throws JSONException {
        String json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_WORKSPACE, null);
        NativeWorkspaceDto result = NativeWorkspaceDto.parse(json);
        String bound = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_ACTOR_HASH, null);
        if (bound == null || !bound.equals(actorHash(result.actorId))) throw new JSONException("Offline account binding could not be verified");
        return result;
    }

    public static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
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
