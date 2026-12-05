# MUKUYU JUNIOR SCHOOL Desktop

## Online portal

The desktop app opens the live portal at `https://mukuyujs.vercel.app` by default. Sign in there using the same school account and password used on the website. Credentials are sent to the existing site over HTTPS; the app does not copy a browser password into the local database. The Electron app keeps its own persistent, isolated website session, so the first sign-in on this app may require entering the credentials again.

## Offline local database

Choose **MUKUYU JUNIOR SCHOOL → Offline local database** from the desktop menu (or press `Ctrl+Shift+L`) to open the persistent school database on this Windows user account. The app asks for confirmation because locally stored school data is sensitive. The local database remains available offline.

The existing sync feature requires the Super Admin's one-time device-pairing code and a working internet connection. It currently supports academic setup, learner/mark records, attendance and term notes; it does not mirror every website record. In local mode, the in-app Settings panel offers a download-only refresh and an opt-in automatic refresh every 15 minutes while that panel is open and visible. Background refresh never uploads laptop edits; use the separate two-way **Sync now** button for manual changes. The online portal and this local database are separate modes, and this partial refresh is not a complete Neon backup or tested restore facility.

The Android app can download an encrypted, read-only copy of the same supported records using its own Super Admin pairing code. Both apps synchronize through the existing HTTPS school backend and Neon; they do not transfer directly over a phone hotspot or Wi-Fi. After online portal changes reach Neon, use **Refresh from school** (download only) on Windows to copy the current server records into this laptop's local database. Android does not upload edits made while offline.

## Window controls

- **F11** toggles full screen.
- Use **View → Zoom in**, **Zoom out**, and **Reset zoom** to adjust the portal display.
- **MUKUYU JUNIOR SCHOOL → Online portal** (or `Ctrl+Shift+O`) returns to the live site.

The app uses the portal's HTTPS certificate validation and allows only the exact portal HTTPS origin to navigate inside Online mode. Other HTTPS links open in the system browser; non-HTTPS links are blocked.

## Local database setup timing

The Windows installer installs the application; it does not create school data under an elevated installer account. On first app launch, the app creates the current Windows user's private application-data and database directories, then starts the embedded portal/database before opening the online window. The local database is initialized per Windows user and remains on that laptop. This setup does not import all live website records automatically.

## Desktop app updates

When the app starts while online, it checks the public GitHub Releases API for a newer desktop build. If one is available, it shows a notice once for that release and offers the official release page; it never downloads or installs an update silently. Use **MUKUYU JUNIOR SCHOOL → Check for updates…** to check manually. If the check cannot reach GitHub, startup continues normally. Older installed builds need to be replaced manually once with a build containing this checker.
