# MUKUYU JUNIOR SCHOOL

[![Download latest Android app](https://img.shields.io/badge/Download%20Android%20app-APK-2ea44f?logo=android&logoColor=white)](https://github.com/ian-tech1/mukuyujs/releases/latest/download/Mukuyu-Junior-School.apk)

## Download the Android app

**[Tap here to download MUKUYU JUNIOR SCHOOL APK](https://github.com/ian-tech1/mukuyujs/releases/latest/download/Mukuyu-Junior-School.apk)**

This is a direct APK download, not a ZIP file. After downloading, open the APK on your Android phone and follow the installation instructions. If the app is already installed, install the update without uninstalling the existing app.

School portal: <https://mukuyujs.vercel.app/>

## Android app

- Android application name: **MUKUYU JUNIOR SCHOOL**
- Package ID: `com.mukuyujuniorschool.portal`
- Android source project: [`android-app/`](android-app/)
- The app opens the school portal using its desktop-style layout.
- [View published Android APK releases](https://github.com/ian-tech1/mukuyujs/releases)

## Offline access and device pairing

The Android app can download an encrypted offline snapshot from the school's secure online service to an approved, paired device.

1. Connect the phone to the internet and sign in to the school portal as a Super Admin.
2. Open **Settings → Device synchronization** and generate a one-use pairing code. The code expires after 10 minutes and can be used once.
3. Open the installed Android app while the phone is online and enter the pairing code.
4. Complete the sync to download the available encrypted offline snapshot. You can refresh it from the app when internet access is available.

**Current offline limitation:** the Android snapshot is read-only. It does not currently provide full offline editing across every school module, and Android offline edits are not queued for upload. Do not rely on offline mode for entering or changing marks, attendance, learner details, or other records until those offline operations are implemented and verified.

The available snapshot is limited to supported academic setup, learner, mark, attendance, and term-note records. It is not a complete backup of the school portal and does not include parent contacts, messages, or confidential learner-support records.

For security, never share your school password or a pairing code with another person. Generate a separate code for each device.
