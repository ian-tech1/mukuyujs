# QR scanned report: load once, faster opening

- Root cause of double loading: first `getPublicReport` response filled year/term state, retriggering the effect, blanking data and showing the full loading screen again. Request key dedupe (initial blank = active year/term), in-flight guard; later year/term changes keep report visible with small Updating note.
- Light loading screen: removed aurora/ribbon/ray/atom/star/dust animated layers; blurred pseudo layers off on phones.
- Write-to-teachers + parent dashboard are lazy chunks after report paints; PDF/jsPDF imported only on download tap.
- Holiday background mounts on browser idle (max 2.5s) so animation never competes with report loading.
- Red tabs/dashboard/phone-required/portal link/write order unchanged. No emails resent.
