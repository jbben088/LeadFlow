# Card Scan: mobile business-card scanner

A phone page served by LeadFlow at **`/scan`**. You photograph a business card, Claude Haiku (vision) reads it, you review and edit it, add **Where met** and notes, and it saves as a new lead in **Active Leads**.

## Opening it on your phone
- **Tailscale:** `http://100.80.239.78:3031/scan`
- **Cloudflare tunnel:** `https://<current-tunnel>.trycloudflare.com/scan`

Use your browser's *Add to Home Screen* to get an app icon. Over the Cloudflare (HTTPS) link the page also opens with no connection, because a service worker caches it. Over plain-HTTP Tailscale it can still queue scans, but the page must already be open.

Sign in once with Microsoft/Google SSO (`@redhawkfederal.com`, `@redhawkdigital.ai` or `@agr-us.com`) or with a LeadFlow username and password. The phone stays signed in for 30 days.

## What gets saved
- One lead per card: stage `Target`. Source comes from the dropdown (default `Conference / Event`), and the label is `src-card-scan`.
- `whereMet` is exactly what you typed. It shows as **Where Met** in the lead panel, can be edited in the lead form, and opens the Outreach email ("It was great meeting you at …").
- Notes hold your notes, plus the mobile number, address and website from the card.
- The card photo is saved in `card-scans/`, which is git-ignored because it holds personal data. Open it from **Business Card → View photo** in the lead panel.
- If the email address, or the name plus company, already matches a lead, the page warns you first.

## When the laptop is not reachable
Scans are queued on the phone in IndexedDB. They sync automatically when LeadFlow is reachable again (when you reopen the app, every minute, or with **Sync now**). A queued photo that was never read is read on the server at sync time, and its note asks you to check the details. Retries never create duplicates, because each scan has a fixed id.

## Cost
Each card read is one Haiku call, about $0.002–0.005. It is logged under `card_scan` in API usage and counts toward the monthly budget.

## Files
`scan-card.js` (server routes), `scan/scan.html` (the page), `scan/scan-sw.js`, `scan/scan.webmanifest`, `scan/scan-icon.svg`.
