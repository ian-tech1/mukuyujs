# MUKUYU JUNIOR SCHOOL

[![Download latest Android app](https://img.shields.io/badge/Download%20latest%20Android%20app-APK-2ea44f?logo=android&logoColor=white)](https://github.com/ian-tech1/mukuyujs/releases/latest/download/Mukuyu-Junior-School.apk)

**Download the Android app:** [Tap here to download the APK directly](https://github.com/ian-tech1/mukuyujs/releases/latest/download/Mukuyu-Junior-School.apk). This link downloads the `.apk` installer itself, not the ZIP archive from GitHub Actions. Open the downloaded APK on your Android phone to install or update the app.

School portal: <https://mukuyujs.vercel.app/>. The website and desktop app are managed in this repository. The Android app source and its standalone release channel are maintained in the existing [Mukuyu Junior School Android app repository](https://github.com/ian-tech1/mukuyu-school-android-app). Current desktop builds focus on Windows 10/11 x64; existing Linux releases remain available in their original releases while Linux rebuilds are deferred.

[Standalone Android app releases](https://github.com/ian-tech1/mukuyu-school-android-app/releases). Existing installations originally installed from [MukuyuJS Android releases](https://github.com/ian-tech1/mukuyujs/releases) keep receiving root-signed compatibility updates built from the standalone source. The two release streams use different signing identities; do not switch an installed app between them, because Android will reject a cross-signed APK. Android opens the website in desktop mode and supports encrypted offline data with synchronization from the app's Sync action.

## Offline access and device pairing

For Windows, pairing links one approved device to the school's secure online sync service; it does **not** connect a laptop directly to a phone and does not share a person's website password. Android automatic enrollment is separate and requires an authenticated portal session.

1. For Windows pairing, while online a Super Admin signs in to the school portal, opens **Settings → Device synchronization**, and creates a one-use code. It expires after 10 minutes, can be used once, and each Windows device needs its own code.
2. Enter the code in the approved Windows app while that device has internet access. The device receives revocable access and synchronizes through the school HTTPS service. A phone hotspot works only as an internet connection, not as a direct device-to-device transfer.
3. On Windows, pair the laptop and choose **Refresh from school (download only)** to fill its local database before going offline. When back online, use **Sync now (two-way)** or opt in to automatic sync while the sync screen is open to send supported laptop edits and receive school updates; resolve conflicts deliberately. Pairing alone does not download data.
4. On Android, sign in online; the app automatically enrolls after it confirms the authenticated workspace. Tap **Sync** and wait for the verified encrypted offline copy. Supported numeric mark edits can be queued offline; a queued change is not official until the server accepts it, and conflicts require deliberate resolution.

Offline sync covers only supported academic setup, learner, mark, attendance, and term-note records. It excludes parent contacts, messages and confidential learner-support records, and is not a complete website backup. For detailed Windows setup, limitations, security, and troubleshooting, see [`desktop/README.md`](desktop/README.md).
