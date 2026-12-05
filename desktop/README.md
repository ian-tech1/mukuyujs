# MUKUYU JUNIOR SCHOOL Desktop

The desktop application has two separate modes. **Online portal** opens the existing website and uses the normal school login. **Offline local database** opens the records stored on this Windows account; it does not sign you in to the website and it may be empty until this laptop has been paired and refreshed.

## Prepare a laptop before using it offline

1. **Connect this laptop to the internet.** Wi-Fi or a phone hotspot is fine if it provides internet access to the school server. The hotspot does not directly connect this laptop to a phone's data.
2. **Ask the Super Admin to pair this laptop.** In a browser, the Super Admin signs in to the school portal, opens **Settings → Device synchronization**, and selects **Create device pairing code**. The one-use code expires after 10 minutes and can pair only one device. Each approved laptop or phone needs its own code. Share it privately; it is device authorization, not a website password.
3. **Enter the code in the installed desktop app.** Open the app's **Settings → Offline school data sync** card while online and choose **Pair this laptop**.
4. **Download the first local copy.** Choose **Refresh from school (download only)**. Wait for it to finish, check the record totals and last transfer time, and confirm that the needed records are present before disconnecting. A new laptop's local database starts empty; pairing alone does not download school records.
5. **Open offline mode.** Use **MUKUYU JUNIOR SCHOOL → Offline local database** or `Ctrl+Shift+L`. The persistent local database belongs to the current Windows user account. Keep the laptop secured because it contains sensitive school records.

If the laptop is not ready for offline use, choose **Open online portal** in the offline-mode warning. Reconnect it, pair it, and complete a successful refresh first.

## What the buttons do

- **Refresh from school (download only)** copies the supported current server records into this laptop. It does not send laptop edits.
- **Sync now (two-way)** is a manual online transfer: it sends supported local changes and downloads server changes. Review conflicts and deliberately choose which version to keep. Do not assume that deleting a record offline will delete it from the school system.
- **Automatically sync when internet is available or returns** is a separate, opt-in two-way option. While the sync Settings screen remains open, visible, and online, it sends supported local changes and downloads server updates when enabled, when connectivity returns, when the screen is reopened, and every 15 minutes. It does not run while the app is closed or while the screen is hidden/offline; conflicts still require deliberate review and are never auto-resolved.
- **Automatically refresh from school** is optional and download-only. It runs immediately when enabled and every 15 minutes only while the sync Settings screen remains open and visible. It never uploads local edits.

A completed pairing does not itself synchronize records. Both the Windows laptop and the Android phone connect separately to the school HTTPS service and database; they do not transfer records directly to each other over Wi-Fi, Bluetooth, or hotspot. A hotspot is only an internet connection. Online portal changes reach the laptop after a refresh or sync.

## What is available offline

Windows keeps a persistent local database for the supported sync scope: academic setup, learners, marks, attendance, and term notes. This is **not a copy of every website section** and is **not a full backup or tested restore facility**. Parent contacts, messaging and other communications, confidential learner-support records, and other excluded portal data are not synchronized. Make separate school backups and keep them secure.

The Android app has a different, narrower offline mode: after its own one-use pairing and online sync, it stores an encrypted **read-only snapshot** for offline viewing. Android does not queue or upload edits made while offline. To change official records, use the online portal or the supported Windows workflow; do not expect an Android snapshot or hotspot to send changes to a laptop.

## Pairing and device security

- Only a Super Admin should create pairing codes. Create a fresh code for each approved device; expired or exposed codes cannot be reused.
- The paired device receives revocable access for the supported sync API. Pairing does not share a staff password, and the apps do not contain database/Neon credentials.
- In **Settings → Device synchronization**, the Super Admin can review paired devices and revoke access. Revocation prevents future server sync; it cannot remotely erase a snapshot already stored on a disconnected device.
- On Android, use **Delete this phone's offline data and pairing** before handing over the phone. Revoking a device does not delete the Windows local database; protect the laptop and use the school's separate backup process.

## Troubleshooting

- **Offline screen is empty:** connect to the internet, pair the device with a new Super Admin code if needed, then run **Refresh from school** on Windows or **Sync** on Android. Check that the refresh completed before going offline.
- **Code expired or was already used:** ask the Super Admin to create a new code for this device. Do not reuse another device's code.
- **A laptop is out of date:** reconnect it and use **Refresh from school** to download server changes, or **Sync now** to transfer supported local changes and receive updates. Resolve conflicts before continuing.
- **A device is lost:** the Super Admin should revoke it promptly. Revocation blocks future synchronization but does not remotely erase data already cached offline.
- **Data appears missing:** first check whether that record type is in the supported scope. Pairing and synchronization are not a full portal backup; use the approved school backup process for other records.

## Online sign-in and window controls

The desktop app opens `https://mukuyujs.vercel.app` by default. Sign in with the normal school website account and password. The app keeps its own isolated website session, so the first sign-in on this app may require entering the credentials again. Online mode uses HTTPS and does not copy the password into the local database.

- **F11** toggles full screen.
- **View → Zoom in**, **Zoom out**, and **Reset zoom** adjust the portal display.
- **MUKUYU JUNIOR SCHOOL → Online portal** or `Ctrl+Shift+O` returns to the live website.

## Installation and updates

Windows setup, Windows portable, Linux AppImage, and Android APK downloads are published as separate release assets. For the current Windows 10/11 x64 release, use the evergreen [Windows installer](https://github.com/ian-tech1/mukuyujs/releases/latest/download/Mukuyu-Junior-School-Desktop-Setup.exe) or [Windows portable app](https://github.com/ian-tech1/mukuyujs/releases/latest/download/Mukuyu-Junior-School-Desktop-Portable.exe), and verify either file against the [release SHA256SUMS.txt](https://github.com/ian-tech1/mukuyujs/releases/latest/download/SHA256SUMS.txt). Windows releases set the repository's **Latest** pointer; Android releases use `android-*` tags and are published without replacing that pointer. To download Android, open the [MUKUYU JS GitHub Releases page](https://github.com/ian-tech1/mukuyujs/releases) and select the newest `android-*` release. Older Linux assets remain available there; new Linux releases are deferred.

The desktop app checks for an available desktop update while online and points to the official release page; it never installs updates silently. Use **MUKUYU JUNIOR SCHOOL → Check for updates…** to check manually. If GitHub cannot be reached, startup continues normally.

## Local database setup timing

The Windows installer installs the application; it does not create school data under an elevated installer account. On first app launch, the app creates the current Windows user's private application-data and database directories, then starts the embedded portal/database before opening the online window. This setup initializes an empty local database; it does not automatically import all live website records.
