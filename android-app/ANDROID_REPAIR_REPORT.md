# Android repair report

**Repository:** `ian-tech1/mukuyujs`

**Branch:** `fix/android-offline-storage-and-sync`

**Scope:** Android app and Android-specific resources only

## Findings

The Android app already performs device enrollment after normal portal authentication. Its native bridge accepts the server-issued authorization only from a trusted portal page, validates the handoff, stores it in encrypted Room, and schedules WorkManager sync. No website or backend changes were made.

The Android Keystore key alias is `mukuyu.offline.cache.v1`. `OfflineCacheStore` uses Android Keystore AES-256-GCM with a provider-generated 12-byte IV and verifies the authentication tag during decryption. The code does not require StrongBox. The original ciphertext format had no version field. New writes use a versioned envelope, while reads remain compatible with the original format.

The previous key lookup path could regenerate a key if an existing alias did not yield a usable AES key. Concurrent initializations could also race. Key access and generation are now serialized. An unusable existing alias is not replaced. A missing alias with encrypted Room payloads causes a fail-closed error; the cache and queues remain untouched. The error now explains that the original key is required and that signing in alone cannot recover those local records. There is no in-app recovery for an irrecoverably lost Keystore key, so this remains a limitation.

An unused `NativeSessionStore` helper could persist a complete Workspace as plaintext SharedPreferences JSON. No live caller was found. The helper was removed, and app startup now deletes any old `workspace_json` preference. The remaining preference stores only a non-reversible actor hash. `android:allowBackup="false"` remains set, with explicit exclusions for databases, preferences, files, and external files in both legacy backup rules and Android 12+ cloud/device-transfer rules.

The source review cannot establish the cause of a past failure on the Redmi 14C. No affected-device trace or failing data image was available. Key replacement and unversioned ciphertext were confirmed code risks, not proof of the reported incident's specific cause.

## Changes made

- Removed the Android pairing URI handler, pairing-code parser and tests, obsolete pairing UI wording, and the old help illustration name. Ordinary account permissions and authenticated enrollment remain unchanged.
- Hardened Keystore initialization, blocked silent key replacement, refused new-key generation when encrypted Room rows remain, added a versioned AES-GCM envelope, and retained legacy ciphertext reads.
- Made the explicit delete-data action clear both the supported mark queue and the generic local-first outbox in one Room transaction. Its confirmation now describes all pending and failed offline changes.
- Removed unused plaintext Workspace persistence and clear any legacy plaintext preference on app launch.
- Added explicit Android backup and data-extraction rules.
- Added instrumentation regression tests for missing-key preservation, generic-outbox deletion, legacy ciphertext reads, and rejection of tampered ciphertext.
- Updated Android enrollment and offline-capability documentation.

All changed files are under `android-app/`. No website, server, Windows, Linux, desktop, or production database files were modified.

## Offline and synchronization limits

Automatic WorkManager scheduling, authenticated enrollment, and the supported mark-edit queue were already present. The existing `/api/offline-sync` contract supports mark changes; it does not replay arbitrary generic local-first operations. The native offline screen therefore remains a subset, not a complete offline copy of every portal module. Marks are the implemented local-first mutation. Attendance and learner mutations, full portal navigation, and other server-only actions are not made offline by this change. Cached report PDFs can be generated from the supported saved academic snapshot, but this is not full report-card workflow parity.

## Verification

| Check | Result |
|---|---|
| Android unit tests | Passed: 62 tests, 0 failures, 0 errors, 0 skipped. |
| Debug APK assembly | Passed with Android SDK Platform 35 and Build Tools 35.0.0. Package is `com.mukuyujuniorschool.portal`, min SDK 23, target SDK 35. The local debug build uses the default local version (`2.0.0`, version code `1`) and is not a release APK. |
| Instrumentation-test compilation | Passed. The test APK was assembled; device/emulator execution was not available locally. |
| Android XML resources and manifest | Parsed and validated. |
| Diff hygiene and scope | `git diff --check` passed. All tracked source changes are Android-only. |
| Physical Redmi 14C / Android 16 | Not run. `adb devices` showed no device, and the environment has no `/dev/kvm`. |
| Signed release APK | Not produced locally. The repository release workflow signs on `main` using a repository-held key and checks the expected certificate digest. A matching signed APK cannot be claimed until that authorized workflow runs successfully. |

The build command that passed was `./gradlew testDebugUnitTest assembleDebug assembleDebugAndroidTest --no-daemon`. The Android instrumentation tests were compiled but not executed. Fresh-install, offline-reopen/edit, network-return sync, upgrade-on-device, restore, and Redmi 14C acceptance tests remain unverified.

## Remaining work

The branch must pass the repository's pull-request checks. Full module-level offline support and replay for operations without a backend contract require additional Android and backend work; the backend was intentionally left unchanged to honor the Android-only scope. Physical-device validation and a signed, same-certificate release APK require access to the Redmi 14C and the repository's authorized release workflow.
