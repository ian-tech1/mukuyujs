# MUKUYU JUNIOR SCHOOL Desktop

## Online portal

The desktop app opens the live portal at `https://mukuyujs.vercel.app` by default. Sign in there using the same school account and password used on the website. Credentials are sent to the existing site over HTTPS; the app does not copy a browser password into the local database. The Electron app keeps its own persistent, isolated website session, so the first sign-in on this app may require entering the credentials again.

## Offline local database

Choose **MUKUYU JUNIOR SCHOOL → Offline local database** from the desktop menu (or press `Ctrl+Shift+L`) to open the persistent school database on this Windows user account. The app asks for confirmation because locally stored school data is sensitive. The local database remains available offline.

The existing sync feature requires the Super Admin's one-time device-pairing code and a working internet connection. It currently supports academic setup, learner/mark records, attendance and term notes; it does not mirror every website record. In local mode, the in-app Settings panel offers a download-only refresh and an opt-in automatic refresh every 15 minutes while that panel is open and visible. Background refresh never uploads laptop edits; use the separate two-way **Sync now** button for manual changes. The online portal and this local database are separate modes, and this partial refresh is not a complete Neon backup or tested restore facility.

## Window controls

- **F11** toggles full screen.
- Use **View → Zoom in**, **Zoom out**, and **Reset zoom** to adjust the portal display.
- **MUKUYU JUNIOR SCHOOL → Online portal** (or `Ctrl+Shift+O`) returns to the live site.

The app uses the portal's HTTPS certificate validation and allows only the exact portal HTTPS origin to navigate inside Online mode. Other HTTPS links open in the system browser; non-HTTPS links are blocked.
