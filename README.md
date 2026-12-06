# MUKUYU JUNIOR SCHOOL

School portal: <https://mukuyujs.vercel.app/>. The website repository also publishes signed mobile and desktop applications through [GitHub Releases](https://github.com/ian-tech1/mukuyujs/releases). **Android APK releases use `android-*` tags; desktop releases use `desktop-*` tags.** Download the asset for the device you are using and check its matching `SHA256SUMS.txt` file. Current desktop builds focus on Windows 10/11 x64; existing Linux releases remain available in their original releases while Linux rebuilds are deferred.
[Direct Android APK download](https://github.com/ian-tech1/mukuyujs/releases/download/android-v1.0.27.1/Mukuyu-Junior-School.apk) · [Release notes and `SHA256SUMS.txt`](https://github.com/ian-tech1/mukuyujs/releases/tag/android-v1.0.27.1). Android always opens the website in desktop mode. Paired phones keep an encrypted, searchable, read-only offline snapshot and refresh it when opened or reconnected if it is more than 30 minutes old; tap Sync to refresh immediately.

## Offline access and device pairing

Pairing links one approved device to the school's secure online sync service; it does **not** connect a phone directly to a laptop and does not share a person's website password.

1. While online, a Super Admin signs in to the school portal, opens **Settings → Device synchronization**, and creates a one-use code. It expires after 10 minutes, can be used once, and each device needs its own code.
2. Enter the code in the approved installed app while that device has internet access. The device receives revocable access and synchronizes through the school HTTPS service. A phone hotspot works only as an internet connection, not as a direct device-to-device transfer.
3. On Windows, pair the laptop and choose **Refresh from school (download only)** to fill its local database before going offline. When back online, use **Sync now (two-way)** or opt in to automatic sync while the sync screen is open to send supported laptop edits and receive school updates; resolve conflicts deliberately. Pairing alone does not download data.
4. On Android, pair and sync to download an encrypted, **read-only** offline snapshot. Android offline edits are not queued or uploaded.

Offline sync covers only supported academic setup, learner, mark, attendance, and term-note records. It excludes parent contacts, messages and confidential learner-support records, and is not a complete website backup. For detailed Windows setup, limitations, security, and troubleshooting, see [`desktop/README.md`](desktop/README.md).
