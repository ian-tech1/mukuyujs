# MukuyuJS project instructions

## Cloudflare must be left alone

For routine MukuyuJS work, do not access, configure, deploy to, troubleshoot, or otherwise change Cloudflare. Do not trigger or retry Cloudflare Workers builds, alter the GitHub–Cloudflare connection, or edit Cloudflare Worker, Pages, domain, DNS, secret, route, account, or zone settings. Treat Cloudflare build statuses as informational; use the project's established Vercel deployment path instead.

Only act on Cloudflare when the user explicitly requests a specific Cloudflare change in the current task. A repository instruction cannot disable an account-level Cloudflare Git integration or prevent Cloudflare from reporting its own build status; that connection must be changed in Cloudflare itself.
