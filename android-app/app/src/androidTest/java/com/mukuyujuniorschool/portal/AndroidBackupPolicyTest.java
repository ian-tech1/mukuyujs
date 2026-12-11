package com.mukuyujuniorschool.portal;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.res.XmlResourceParser;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.AndroidJUnit4;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.xmlpull.v1.XmlPullParser;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public final class AndroidBackupPolicyTest {
    @Test
    public void cloudAndDeviceTransferRulesIncludeOnlyUpdaterPreferences() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        XmlResourceParser parser = app.getResources().getXml(R.xml.data_extraction_rules);
        Set<String> modes = new HashSet<>();
        String currentMode = null;
        int includeCount = 0;
        try {
            int event;
            while ((event = parser.next()) != XmlPullParser.END_DOCUMENT) {
                if (event == XmlPullParser.START_TAG) {
                    String tag = parser.getName();
                    if ("cloud-backup".equals(tag) || "device-transfer".equals(tag)) {
                        currentMode = tag;
                        modes.add(tag);
                    } else if ("include".equals(tag)) {
                        assertTrue("Include rule must be nested inside an explicit extraction mode.", currentMode != null);
                        assertEquals("sharedpref", parser.getAttributeValue(null, "domain"));
                        assertEquals("android_updater.xml", parser.getAttributeValue(null, "path"));
                        includeCount++;
                    }
                } else if (event == XmlPullParser.END_TAG
                    && ("cloud-backup".equals(parser.getName()) || "device-transfer".equals(parser.getName()))) {
                    currentMode = null;
                }
            }
        } finally {
            parser.close();
        }
        assertEquals(2, includeCount);
        assertTrue(modes.contains("cloud-backup"));
        assertTrue(modes.contains("device-transfer"));
    }

    @Test
    public void legacyBackupExcludesDatabasesAndIncludesOnlyUpdaterPreferences() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        XmlResourceParser parser = app.getResources().getXml(R.xml.backup_rules);
        int includeCount = 0;
        try {
            int event;
            while ((event = parser.next()) != XmlPullParser.END_DOCUMENT) {
                if (event == XmlPullParser.START_TAG && "include".equals(parser.getName())) {
                    assertEquals("sharedpref", parser.getAttributeValue(null, "domain"));
                    assertEquals("android_updater.xml", parser.getAttributeValue(null, "path"));
                    includeCount++;
                }
            }
        } finally {
            parser.close();
        }
        assertEquals(1, includeCount);
        ApplicationInfo info = app.getPackageManager().getApplicationInfo(app.getPackageName(), 0);
        assertFalse((info.flags & ApplicationInfo.FLAG_ALLOW_BACKUP) != 0);
    }
}
