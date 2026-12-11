package com.mukuyujuniorschool.portal;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** Immutable period scope for local report generation. Never mixes marks from different periods. */
public final class OfflineReportScope {
    public final String yearId;
    public final String termId;
    public final String yearName;
    public final String termName;
    public final List<String> examIds;

    private OfflineReportScope(String yearId, String termId, String yearName, String termName, List<String> examIds) {
        this.yearId = yearId;
        this.termId = termId;
        this.yearName = yearName;
        this.termName = termName;
        this.examIds = Collections.unmodifiableList(new ArrayList<>(examIds));
    }

    /** Selects the last sorted year and term as a safe default for the legacy one-tap report action. */
    public static OfflineReportScope latest(JSONObject snapshot) {
        JSONObject year = lastSorted(snapshot.optJSONArray("academicYears"));
        JSONObject term = lastSorted(snapshot.optJSONArray("terms"));
        if (year == null || term == null) throw new IllegalArgumentException("Cached academic year and term are required for a report PDF.");
        List<String> examIds = new ArrayList<>();
        JSONArray exams = snapshot.optJSONArray("exams");
        for (int i = 0; exams != null && i < exams.length(); i++) {
            JSONObject exam = exams.optJSONObject(i);
            if (exam != null && !exam.optString("id", "").isEmpty()) examIds.add(exam.optString("id"));
        }
        if (examIds.isEmpty()) throw new IllegalArgumentException("Cached examinations are required for a report PDF.");
        return new OfflineReportScope(year.optString("id"), term.optString("id"),
            year.optString("name", year.optString("id")), term.optString("name", term.optString("id")), examIds);
    }

    public boolean includes(JSONObject mark) {
        if (mark == null) return false;
        if (!yearId.equals(mark.optString("yearId")) || !termId.equals(mark.optString("termId"))) return false;
        return examIds.contains(mark.optString("examId"));
    }

    private static JSONObject lastSorted(JSONArray rows) {
        JSONObject result = null;
        int best = Integer.MIN_VALUE;
        for (int i = 0; rows != null && i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            int sort = row.optInt("sort", i);
            if (result == null || sort >= best) {
                result = row;
                best = sort;
            }
        }
        return result;
    }
}
