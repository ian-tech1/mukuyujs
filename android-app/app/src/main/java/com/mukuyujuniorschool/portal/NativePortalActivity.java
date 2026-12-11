package com.mukuyujuniorschool.portal;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONException;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;

/**
 * Stage-1 native host. It is intentionally a shell until each tab has a typed
 * repository and parity-tested implementation. It never invents workspace data.
 */
public final class NativePortalActivity extends Activity {
    private NativeWorkspaceDto workspace;
    private JSONObject cachedEnvelope;
    private JSONObject offlineSnapshot;
    private TextView title;
    private TextView message;
    private ProgressBar loading;
    private LinearLayout tabStrip;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(getResources().getColor(R.color.school_navy));
        getWindow().setNavigationBarColor(getResources().getColor(R.color.school_navy));
        setContentView(R.layout.activity_native_portal);
        title = findViewById(R.id.native_content_title);
        message = findViewById(R.id.native_content_message);
        loading = findViewById(R.id.native_loading);
        tabStrip = findViewById(R.id.native_tab_strip);

        try {
            String handoff = getIntent().getStringExtra(NativeSessionStore.EXTRA_WORKSPACE_JSON);
            if (handoff == null || handoff.trim().isEmpty()) {
                OfflineCacheStore store = new OfflineCacheStore(getApplicationContext());
                handoff = store.getAuthorizedWorkspace();
                store.close();
            }
            loadCachedWorkspace(handoff);
            renderAuthorizedShell();
        } catch (Exception exception) {
            renderHandoffPending(exception.getMessage());
        }
    }

    /** Parse the full encrypted account-bound handoff, not the old Stage-1 shell. */
    private void loadCachedWorkspace(String raw) throws Exception {
        if (raw == null || raw.trim().isEmpty()) throw new JSONException("No validated offline workspace is available.");
        cachedEnvelope = new JSONObject(raw);
        JSONObject cachedWorkspace = cachedEnvelope.optJSONObject("workspace");
        offlineSnapshot = cachedEnvelope.optJSONObject("offlineSnapshot");
        // Keep the explicit Stage-1 intent contract working for older callers.
        // It remains read-only until a full authorized Room envelope is present.
        if (cachedWorkspace == null && cachedEnvelope.optJSONObject("me") != null) {
            workspace = NativeWorkspaceDto.parse(raw);
            offlineSnapshot = new JSONObject();
            NativeSessionStore.acceptHandoff(this, getIntent());
            return;
        }
        if (cachedWorkspace == null || offlineSnapshot == null) throw new JSONException("The cached workspace is incomplete.");
        JSONObject nativeView = new JSONObject()
            .put("me", cachedWorkspace.optJSONObject("me"))
            .put("roleAccess", cachedWorkspace.optJSONObject("roleAccess"));
        workspace = NativeWorkspaceDto.parse(nativeView.toString());
        NativeSessionStore.acceptActor(this, workspace.actorId);
    }

    private void renderAuthorizedShell() {
        TextView actor = findViewById(R.id.native_actor_label);
        actor.setText(workspace.fullName + " · " + workspace.role);
        findViewById(R.id.native_connection_status).setContentDescription("Authorized native portal workspace");
        List<NativePortalTab> tabs = NativePortalTab.visibleTabs(workspace);
        if (tabs.isEmpty()) {
            renderMessage("No authorized portal views", "The server returned no active views for this account. Reconnect to revalidate access.");
            return;
        }
        for (NativePortalTab tab : tabs) {
            Button button = new Button(this);
            button.setAllCaps(false);
            button.setText(tab.title());
            button.setTextColor(Color.WHITE);
            button.setTextSize(12);
            button.setMinHeight(dp(42));
            button.setOnClickListener(view -> selectTab(tab));
            tabStrip.addView(button, new LinearLayout.LayoutParams(-2, dp(46)));
        }
        selectTab(tabs.get(0));
        TextView sync = findViewById(R.id.native_sync_status);
        sync.setText(buildSyncStatus());
        sync.setOnClickListener(view -> renderMessage("Synchronization", buildSyncStatus()
            + ". Reconnect to send approved queued changes and refresh this account-bound workspace."));
    }

    private void selectTab(NativePortalTab tab) {
        loading.setVisibility(View.GONE);
        title.setText(tab.title());
        String local = localTabSummary(tab);
        message.setText(local);
        if (tab == NativePortalTab.ENTER_MARKS || tab == NativePortalTab.REPORT_CARDS || tab == NativePortalTab.MARK_LISTS) {
            Button open = new Button(this);
            open.setAllCaps(false);
            open.setText(tab == NativePortalTab.ENTER_MARKS ? "Open offline marks and reports" : "Open offline records");
            open.setOnClickListener(view -> startActivity(new Intent(this, OfflineDataActivity.class)));
            ((LinearLayout) findViewById(R.id.native_content)).addView(open, new LinearLayout.LayoutParams(-1, dp(52)));
        }
    }

    private String localTabSummary(NativePortalTab tab) {
        if (offlineSnapshot == null) return "No validated local workspace is available.";
        if (tab == NativePortalTab.OVERVIEW) return "Encrypted local workspace ready. " + snapshotCounts()
            + " Role and account restrictions come from the server-authorized cache.";
        if (tab == NativePortalTab.LEARNERS) return "Cached learners: " + count("learners")
            + ". Cached marks: " + count("marks") + ". Select Enter marks or Reports to open the local academic tools.";
        if (tab == NativePortalTab.ANALYSIS) return "Cached analysis inputs: " + count("marks")
            + " mark rows and " + count("gradingBands") + " grading bands. Official server reports are refreshed after reconnect.";
        if (tab == NativePortalTab.STUDENTS_PROGRESS || tab == NativePortalTab.MY_RESULTS) return "Cached progress inputs: "
            + count("marks") + " marks and " + count("learnerTermNotes") + " term-note rows.";
        if (tab == NativePortalTab.ENTER_MARKS) return "Offline mark entry is available from the encrypted cached snapshot. Changes remain pending until synchronization is accepted by the server.";
        if (tab == NativePortalTab.REPORT_CARDS) return "Offline report generation is available when the cached learner, subject, term, grading, and mark records are complete.";
        if (tab == NativePortalTab.MARK_LISTS) return "Cached mark-list inputs are available. Exports not stored locally remain online-only and are never generated incomplete.";
        return tab.title() + " is authorized for this account, but its endpoint-specific offline contract is not enabled in this build. Continue online for live records.";
    }

    private int count(String key) {
        JSONArray rows = offlineSnapshot == null ? null : offlineSnapshot.optJSONArray(key);
        return rows == null ? 0 : rows.length();
    }

    private String snapshotCounts() {
        return "Learners " + count("learners") + " · marks " + count("marks") + " · subjects " + count("subjects")
            + " · classes " + count("streams") + " · terms " + count("terms");
    }

    private String buildSyncStatus() {
        try {
            OfflineCacheStore store = new OfflineCacheStore(getApplicationContext());
            String last = store.getLastSuccessfulSyncAt();
            int pending = store.countLocalFirstOperations(OfflineCacheStore.OP_PENDING);
            store.close();
            return "Offline Ready · " + pending + " pending change(s) · last sync " + (last == null ? "not recorded" : last);
        } catch (Exception exception) {
            return "Offline Ready · synchronization status unavailable";
        }
    }

    private void renderHandoffPending(String reason) {
        ((TextView) findViewById(R.id.native_actor_label)).setText("Typed session handoff required");
        renderMessage("Connect once to prepare offline mode", reason == null ? "No validated account workspace is saved on this phone." : reason);
        Button fallback = new Button(this);
        fallback.setAllCaps(false);
        fallback.setText("Continue to desktop portal");
        fallback.setOnClickListener(view -> openDesktopPortal());
        ((LinearLayout) findViewById(R.id.native_content)).addView(fallback, new LinearLayout.LayoutParams(-2, dp(52)));
    }

    private void renderMessage(String heading, String body) {
        loading.setVisibility(View.GONE);
        title.setText(heading);
        message.setText(body);
    }

    private void openDesktopPortal() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.putExtra("force_desktop_portal", true);
        startActivity(intent);
        finish();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
