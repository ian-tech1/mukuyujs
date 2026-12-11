package com.mukuyujuniorschool.portal;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class OfflineReportScopeTest {
    private JSONObject snapshot() throws Exception {
        return new JSONObject()
            .put("academicYears", new JSONArray()
                .put(new JSONObject().put("id", "y1").put("name", "2025").put("sort", 1))
                .put(new JSONObject().put("id", "y2").put("name", "2026").put("sort", 2)))
            .put("terms", new JSONArray()
                .put(new JSONObject().put("id", "t1").put("name", "Term 1").put("sort", 1))
                .put(new JSONObject().put("id", "t2").put("name", "Term 2").put("sort", 2)))
            .put("exams", new JSONArray().put(new JSONObject().put("id", "e1").put("name", "CAT 1").put("sort", 1)));
    }

    @Test public void latestScopeUsesHighestSortedPeriodAndAllExams() throws Exception {
        OfflineReportScope scope = OfflineReportScope.latest(snapshot());
        assertEquals("y2", scope.yearId);
        assertEquals("t2", scope.termId);
        assertEquals("2026", scope.yearName);
        assertEquals(1, scope.examIds.size());
    }

    @Test public void scopeRejectsHistoricalMarks() throws Exception {
        OfflineReportScope scope = OfflineReportScope.latest(snapshot());
        assertTrue(scope.includes(new JSONObject().put("yearId", "y2").put("termId", "t2").put("examId", "e1")));
        assertFalse(scope.includes(new JSONObject().put("yearId", "y1").put("termId", "t2").put("examId", "e1")));
        assertFalse(scope.includes(new JSONObject().put("yearId", "y2").put("termId", "t1").put("examId", "e1")));
    }
}
