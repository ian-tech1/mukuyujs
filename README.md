# MUKUYU JUNIOR SCHOOL

[![Download latest Android app](https://img.shields.io/badge/Download%20latest%20Android%20app-APK-2ea44f?logo=android&logoColor=white)](https://github.com/ian-tech1/mukuyujs/releases/latest/download/Mukuyu-Junior-School.apk)

**Quick Android test download:** [Open the successful GitHub Actions build](https://github.com/ian-tech1/mukuyujs/actions/runs/48768721510), scroll to **Artifacts**, and download **mukuyu-junior-school-android-debug-apk**. Extract the ZIP file and install the APK on your Android phone. This is a debug/test build; it may not install as an update over an existing release-signed app. Do not uninstall your current app just to try it.

School portal: <https://mukuyujs.vercel.app/>. The website, desktop app, and Android app source are managed in this repository; the Android project is under [`android-app/`](android-app/). **Android APK releases use `android-*` tags; desktop releases use `desktop-*` tags.** The former standalone Android repository is retained as a backup; new Android source changes and APK releases are owned by this repository. Current desktop builds focus on Windows 10/11 x64; existing Linux releases remain available in their original releases while Linux rebuilds are deferred.
[![Download Android test APK](https://img.shields.io/badge/Download-Android%20test%20APK-blue?logo=android&logoColor=white)](https://github.com/ian-tech1/mukuyujs/actions/runs/48768721510)

[Android releases](https://github.com/ian-tech1/mukuyujs/releases) · [latest Android release assets](https://github.com/ian-tech1/mukuyujs/releases). APK signing and release publishing use this repository's `android-app/` project and Android workflow. The same release signing secrets must be configured in this repository before the first signed APK build. Android always opens the website in desktop mode. Paired phones keep an encrypted offline snapshot and refresh it when opened or reconnected if it is more than 30 minutes old; tap Sync to refresh immediately.

## Offline access and device pairing

Pairing links one approved device to the school's secure online sync service; it does **not** connect a phone directly to a laptop and does not share a person's website password.

1. While online, a Super Admin signs in to the school portal, opens **Settings → Device synchronization**, and creates a one-use code. It expires after 10 minutes, can be used once, and each device needs its own code.
2. Enter the code in the approved installed app while that device has internet access. The device receives revocable access and synchronizes through the school HTTPS service. A phone hotspot works only as an internet connection, not as a direct device-to-device transfer.
3. On Windows, pair the laptop and choose **Refresh from school (download only)** to fill its local database before going offline. When back online, use **Sync now (two-way)** or opt in to automatic sync while the sync screen is open to send supported laptop edits and receive school updates; resolve conflicts deliberately. Pairing alone does not download data.
4. On Android, pair and sync to download an encrypted, **read-only** offline snapshot. Android offline edits are not queued or uploaded.

Offline sync covers only supported academic setup, learner, mark, attendance, and term-note records. It excludes parent contacts, messages and confidential learner-support records, and is not a complete website backup. For detailed Windows setup, limitations, security, and troubleshooting, see [`desktop/README.md`](desktop/README.md).
