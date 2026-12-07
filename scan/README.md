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

## Follow-up email drafts (stay in LeadFlow)
- **Draft a follow-up email** is ticked by default. When the contact has an email address, a personalized follow-up is saved on the lead as `followUpEmail` (built in `followup-email.js`). Nothing is sent and nothing goes to Outlook.
- With meeting notes, Claude Haiku works them into the email and is told never to repeat private judgments. Without notes, or if the API call fails, the approved template is used. It is signed Blair Bass / Redhawk Federal / bbass@redhawkfederal.com.
- The lead gets an activity, "Follow-up email drafted, ready to send", and today as its follow-up date if none was set, so it shows in the follow-up alerts.
- After saving, the phone shows the draft to edit (**Save changes**). On the laptop, open the lead → 📧 Scripts → Email. The saved draft loads there with an editable subject and **💾 Save Draft**. **Open in Email App** sends it when you're ready.
- `POST /api/lead/followup-draft {leadId, subject, body}` updates one lead's draft.
- Planned: attach the "About Redhawk" PowerPoint. A `mailto:` link can't carry attachments, so this needs a different send step once the deck is chosen.

## When the laptop is not reachable
Scans are queued on the phone in IndexedDB. They sync automatically when LeadFlow is reachable again (when you reopen the app, every minute, or with **Sync now**). A queued photo that was never read is read on the server at sync time, and its note asks you to check the details. Retries never create duplicates, because each scan has a fixed id.

## Cost
Each card read is one Haiku call, about $0.002–0.005. It is logged under `card_scan` in API usage and counts toward the monthly budget.

## Files
`scan-card.js` (server routes), `scan/scan.html` (the page), `scan/scan-sw.js`, `scan/scan.webmanifest`, `scan/scan-icon.svg`.
