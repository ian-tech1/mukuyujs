# Android repair report

## Changes completed

The Android module now removes the obsolete manual pairing entry points. The `mukuyu-school://pair` manifest deep link, pairing-code parser, pairing-code unit test, and pairing illustration were removed. Android UI and Android documentation now describe authenticated automatic enrollment instead of manual codes or Super Admin setup.

Automatic enrollment remains gated by the existing authenticated WebView bridge. The bridge requires a trusted portal page, a per-page nonce, a validated actor identifier, and a server-issued token before it writes enrollment state. A fresh installation therefore cannot open private offline data or synchronize before a normal online sign-in and authorized handoff.

`NativeSessionStore` no longer writes workspace JSON or actor bindings to ordinary `SharedPreferences`. It now only validates transient handoffs. The authorized workspace, token, snapshot, and queued changes remain in the existing account-bound encrypted Room store.

The Keystore read path was repaired. Encryption may create the stable `mukuyu.offline.cache.v1` AES-256-GCM key on first use. Decryption now requires that key to already exist. If the alias is missing or invalid, reads fail with a safe error and preserve the Room database and pending queue. The code no longer creates a replacement key while trying to read old ciphertext. Existing authenticated encryption uses a fresh GCM IV for every encryption operation and verifies the GCM authentication tag during decryption.

Android backup handling is explicit. `allowBackup` remains disabled, and Android 12+ data-extraction rules exclude the database, files, shared preferences, and root data from cloud backup and device transfer. The device-bound Keystore key and its ciphertext therefore cannot be copied to another phone as if they were portable authorization. The existing password-encrypted portable snapshot flow remains the supported deliberate transfer mechanism; it excludes the enrollment token, pending queue, and Keystore key.

Room migrations and existing queued operations were not rewritten or deleted. The established actor checks, transactional queue writes, conflict preservation, WorkManager network constraints, retry policy, periodic refresh, and connectivity-triggered scheduling remain in place. The native offline activity now schedules one-time and periodic WorkManager refreshes when it becomes the first activity after a cold start. One-time sync uses a KEEP policy so connectivity callbacks and local edits do not create overlapping request chains. The native portal also renders the already-validated timetable, staff, mail, and settings collections from the encrypted authenticated workspace instead of discarding those tabs as unsupported; these views remain read-only unless an existing synchronized edit contract is available. I left the current main-thread compatibility flag in place because the Android module still has synchronous UI callers; removing it without converting all callers would introduce a runtime crash. A future asynchronous facade should replace it as a separate change.

## Files changed

- `android-app/app/src/main/AndroidManifest.xml`
- `android-app/app/src/main/res/xml/backup_rules.xml`
- `android-app/app/src/main/res/xml/data_extraction_rules.xml`
- `android-app/app/src/main/java/com/mukuyujuniorschool/portal/MainActivity.java`
- `android-app/app/src/main/java/com/mukuyujuniorschool/portal/NativeSessionStore.java`
- `android-app/app/src/main/java/com/mukuyujuniorschool/portal/OfflineCacheStore.java`
- `android-app/app/src/main/java/com/mukuyujuniorschool/portal/OfflineDataActivity.java`
- `android-app/app/src/main/java/com/mukuyujuniorschool/portal/OfflineHelpActivity.java`
- `android-app/app/src/main/java/com/mukuyujuniorschool/portal/PortableSnapshotBackup.java`
- `android-app/app/src/androidTest/java/com/mukuyujuniorschool/portal/AuthorizedWorkspaceCacheTest.java`
- `android-app/app/src/main/res/layout/activity_offline_data.xml`
- `android-app/app/src/main/res/layout/activity_offline_help.xml`
- `android-app/README.md`
- Removed `PairingCodeLink.java`, `PairingCodeLinkTest.java`, and `offline_help_pairing.png`.

No website, Windows, Linux, desktop, or root build-system files were modified.

## Validation results

Static validation passed:

- Android XML parsing passed for the manifest and both backup-rule files.
- Every Java drawable reference resolves to an Android resource.
- `git diff --check` passed.
- No obsolete pairing terms, pairing URI, Super Admin wording, or manual-approval wording remain under `android-app`.
- The final changed-path check reported only `android-app` files.

The following commands were attempted but could not reach compilation because this sandbox has no Android SDK, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or `adb`:

```text
cd android-app && ./gradlew assembleDebug
cd android-app && ./gradlew test
```

Both stopped with Gradle's `SDK location not found` error. No APK or AAB was produced. No connected Android device was available, so Redmi 14C or Android 16 compatibility was not physically tested. No signed APK download link can be provided from this environment, and no signing-certificate compatibility claim is made.

## Remaining limitations

The Android native offline surface still supports the existing approved cached groups and supported offline mark editing. It is not full parity with every online school module. Modules that do not have an Android cache and transport contract remain online-only or read-only. Expanding every school module into local-first editing requires corresponding authenticated backend APIs and Android persistence contracts; that work cannot be validated by changing Android UI text alone.

The server enrollment and `/api/offline-sync` contracts were not changed in this Android-only pass. Existing server authorization remains the source of truth for which school administrators and data groups may synchronize.

A missing or invalid Keystore key is now detected without overwriting the database. Recovery requires the user to re-authenticate and obtain fresh authorized enrollment. The old ciphertext is retained for diagnostics or a supported recovery path; it is not silently erased.
