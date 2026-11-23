# GemReady security

Two parts: what the code already does, and what only you can do with your
accounts. Most real-world break-ins come through a stolen password on GitHub,
the host or the domain registrar, not through the app's code, so the second
list matters as much as the first.

## Built in

| Attack | What stops it |
|---|---|
| Guessing admin pages or tokens | No admin UI. The one export needs `ADMIN_TOKEN` (24+ chars, constant-time check, rate limited) and otherwise says "not found" |
| Reading someone else's data | Scans and collection stay on the phone; server rows are scoped to the caller's random sign-in |
| Keys in the browser | Paid API keys live only on the server |
| Faking prices or fees | All math runs on the server from `shared/fees.json`; inputs are clamped |
| Spamming fake slab results | 30 a day per sign-in, 5 a day per IP without one, each cert number once, PSA certs checked against the grade, App Attest on iPhone, `--trusted-only` training |
| Getting around rate limits by faking an IP header | Limits use the real IP from the host's proxy (`TRUST_PROXY`, default 1 hop) |
| Scripts injected through text | Everything rendered is escaped; Content Security Policy allows only our own scripts, no inline code |
| Loading the app in a hidden frame | `frame-ancestors 'none'`, `X-Frame-Options: DENY` |
| Other websites calling the API | CORS allows only the app itself (`ALLOWED_ORIGINS` to add more) |
| Using the server to reach internal addresses (SSRF) | Push subscriptions only to Apple, Google, Mozilla and Microsoft push hosts |
| Uploading non-photos | Must be a complete JPEG, under 2 MB, without camera data; stored under server-chosen names; never served |
| SQL injection | Every query is parameterized |
| Swapped third-party scripts | Text reader is self-hosted in `web/vendor/tesseract`; no script CDN |
| Secrets committed to Git | Root `.gitignore` covers `.env*`, keys, certificates; CI fails if one is tracked |
| Vulnerable dependencies | Dependabot weekly; CI runs `npm audit` |

Tests for each are in `backend/test/api.test.ts` (the "security" section).

## Your accounts (do these before launch)

- ⬜ **Two-factor on everything**, with an authenticator app or security key, not SMS: GitHub, Render, Apple Developer, the domain registrar, your email, PriceCharting, PSA
- ⬜ **Make the GitHub repo private** (Settings → General → Danger Zone → Change visibility). It is public today, so anyone can copy the code. Render needs its GitHub app re-authorized for private repos
- ⬜ GitHub → Settings → Code security: turn on **Dependabot alerts**, **Dependabot security updates** and **secret scanning + push protection** (free on public repos; on a private personal repo secret scanning needs a paid plan, so the CI check and `.gitignore` are the backstop)
- ⬜ GitHub → Settings → Branches: protect `main` (require a pull request and the GemReady check to pass)
- ⬜ Registrar: turn on **domain lock** and **auto-renew**; use an email you control with 2FA
- ⬜ Render: limit who has access; turn on Postgres backups (paid plans) and test restoring once
- ⬜ Keep secrets only in Render's dashboard. Never paste them in chat, email or code. If one leaks, rotate it right away (PriceCharting, PSA, VAPID, `ADMIN_TOKEN`)
- ⬜ App Store Connect: give helpers their own logins with the smallest role, never share yours
- ⬜ Trademark "GemReady" (also on the launch checklist). It is what stops a copycat from using the name

## Not preventable by any app

- Anyone can read the web app's code in their browser. The value is the server-side data (slab results, the trained model) and the brand, and those are protected above.
- A determined person can reset their sign-in to get past per-sign-in caps. Cert dedupe, App Attest and `--trusted-only` training keep fake results out of the model anyway.
