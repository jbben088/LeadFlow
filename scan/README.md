# Card Scan: mobile business-card scanner

A phone page served by LeadFlow at **`/scan`**. You photograph a business card and the phone reads it with **on-device OCR** (Tesseract.js). You check the fields, add **Where we met** and notes, and it saves as a new lead in **Active Leads**. Each morning a Claude Code session on the laptop checks the card against the photo and writes the personalized follow-up email (see *Morning card review* below).

**No Claude API calls and no API credits are used.** OCR runs in the phone's browser, and the clean-up runs under the Claude Code licence.

## Opening it on your phone
- **Tailscale:** `http://100.80.239.78:3031/scan`
- **Cloudflare tunnel:** `https://<current-tunnel>.trycloudflare.com/scan`

Use your browser's *Add to Home Screen* to get an app icon. Over the Cloudflare (HTTPS) link a service worker caches the page and the card reader, so you can scan and read cards with no connection. Over plain-HTTP Tailscale it can still queue scans, but the page must already be open.

Sign in once with Microsoft/Google SSO (`@redhawkfederal.com`, `@redhawkdigital.ai` or `@agr-us.com`) or with a LeadFlow username and password. The phone stays signed in for 30 days.

## Reading the card (on the phone)
- The OCR engine and English data (about 7 MB) are served by LeadFlow from `node_modules` (`/scan/ocr/...`; no CDN). They load on the first scan and are cached after that. A read takes 1–3 seconds.
- `scan/card-parse.js` turns the OCR text into fields. Email, phone, mobile, website, LinkedIn and address are found by pattern. Name, title and company are best guesses that use the email and domain as hints.
- Filled-in fields are highlighted. Fix anything obvious. Small errors (e.g. "Pana" for "Dana") are caught in the morning review.
- If nothing can be read, you can still save the photo. The lead is named "Card not read: review" and is filled in from the photo in the morning.

## What gets saved
- Owner: the team member of whoever scanned it (see "Lead Owner" in the main README).
- One lead per card: stage `Target`. Source comes from the dropdown (default `Conference / Event`), and the labels are `src-card-scan` and `card-review` (removed after the review).
- `whereMet` is exactly what you typed. It shows as **Where Met** in the lead panel, can be edited in the lead form, and opens the Outreach email ("It was great meeting you at …").
- Notes hold your notes, plus the mobile number, address and website from the card.
- The card photo is saved in `card-scans/`, which is git-ignored because it holds personal data. Open it from **Business Card → View photo** in the lead panel.
- For the review, the lead also keeps `cardReviewPending`, `cardScanNotes`, `ocrText` (raw OCR) and `cardParsed` (what the phone first guessed).
- If the email address, or the name plus company, already matches a lead, the page warns you first.

## Follow-up email drafts (stay in LeadFlow)
- **Draft a follow-up email** is ticked by default. When the contact has an email address, the approved template is saved on the lead as `followUpEmail` (`followup-email.js`). It is a placeholder until the morning review replaces it with a personalized version that works in your notes.
- Nothing is sent and nothing goes to Outlook. The lead gets an activity, "Follow-up email drafted, ready to send", and today as its follow-up date if none was set.
- After saving, the phone shows the draft to edit (**Save changes**). If you edit it there, the morning review keeps your version.
- On the laptop, open the lead → 📧 Scripts → Email. The saved draft loads with an editable subject and **💾 Save Draft**. **Open in Email App** sends it when you're ready.
- `POST /api/lead/followup-draft {leadId, subject, body}` updates one lead's draft.
- Planned: attach the "About Redhawk" PowerPoint. A `mailto:` link can't carry attachments, so this needs a different send step once the deck is chosen.

## Morning card review (Claude Code on the laptop)
`card-review.js` at the repo root is a CLI for the morning clean-up. It runs with `node` from the LeadFlow folder. It reads and writes `leadflow.db` directly, so the server doesn't need restarting.

```
node card-review.js backup                      # consistent copy → backups/leadflow-pre-card-review-<ts>.db
node card-review.js list                        # JSON: every lead with cardReviewPending
node card-review.js show <leadId>               # one lead, same shape
node card-review.js template <leadId>           # the template draft for that lead (starting point)
node card-review.js update <leadId> '<json>'    # or: ... update <leadId> -   (JSON on stdin)
node card-review.js done <leadId>               # clear the review flag
```

Each `list` entry has `id`, `photo` (absolute path to the card image; open it to read the card), `fields`, `whereMet`, `notes` (Blair's scan notes), `ocrText`, `ocrParsed` and `followUpEmail`.

The `update` JSON keys are all optional:
- `name`, `title`, `company`, `email`, `phone`, `mobile`, `address`, `website`, `linkedIn`, `whereMet`: corrected fields.
- `followUpEmail: {subject, body}`: the personalized draft. Keep the Redhawk sentence and the signature (Blair Bass / Redhawk Federal / bbass@redhawkfederal.com). Never put private judgments from the notes in the email. If Blair already edited the draft, it is refused unless `overwriteUserEdit: true` is set.
- `note`: text appended as a new note on the lead.
- `done: true`: also clears the flag.

The review routine for each pending lead:
1. Look at the photo.
2. Correct the fields.
3. Write the follow-up email from the template plus Blair's notes.
4. Run `update` with `"done": true`.

Take a `backup` first. Each write touches one lead row. Nothing is ever deleted.

**Refresh any open LeadFlow tabs after a review.** A tab holds its own copy of the leads, and saving from a stale tab can put the old values back.

Env: `LEADFLOW_DB_PATH` and `LEADFLOW_SCAN_DIR` override the DB and photo folder (used for testing on a copy).

## When the laptop is not reachable
Scans are queued on the phone in IndexedDB, with the OCR fields already filled in. They sync automatically when LeadFlow is reachable again (when you reopen the app, every minute, or with **Sync now**). Retries never create duplicates, because each scan has a fixed id.

## Files
- `scan-card.js`: server routes and the allowlisted OCR files.
- `card-review.js`: morning review CLI.
- `followup-email.js`: template and draft storage.
- `scan/scan.html`: the page.
- `scan/card-parse.js`: the OCR text parser.
- `scan/scan-sw.js`, `scan/scan.webmanifest`, `scan/scan-icon.svg`.
- Dependencies: `tesseract.js`, `@tesseract.js-data/eng`.
