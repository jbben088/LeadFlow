# LeadFlow — Redhawk BD Intelligence Platform

Internal business development CRM for Redhawk Federal Solutions. Tracks sales pipeline, runs nightly AI prospect research, and exports leads to Pipedrive.

## Stack
- **Frontend:** Single-file React 18 app (CDN + Babel Standalone)
- **Backend:** Node.js HTTP server (`server.js`), port 3031
- **Database:** SQLite via `node:sqlite` (WAL mode), file `leadflow.db`
- **AI:** Anthropic Claude Haiku via API
- **Enrichment:** Apollo.io API

## Files
| File | Purpose |
|------|---------|
| `server.js` | Node.js backend — API routes, nightly jobs, auth, SSO |
| `leads.html` | Full frontend app served at `/` |
| `leadflow.db` | SQLite database (**not in repo** — stays on each server) |

## Local Development

```powershell
# Start the server
node server.js

# Access at
http://localhost:3031
```

## Production Deployment (Azure)

See [DEPLOY.md](DEPLOY.md) for full Azure setup and deployment instructions.

## Updating Production from Local Changes

```powershell
# 1. Commit and push changes locally
git add server.js leads.html
git commit -m "describe what changed"
git push origin main

# 2. On the Azure server, pull and restart
git pull origin main
pm2 restart leadflow   # or: node server.js
```

## Remote Access (Local Laptop)

```powershell
cloudflared tunnel --url http://localhost:3031
```

## Data & Backups

The database file `leadflow.db` is **not in version control** — it lives only on the server running LeadFlow. Back it up regularly by copying to Azure Blob Storage or another safe location.

## Security Notes
- All data stays on your own server — nothing sent to third parties except Anthropic API (research) and Apollo.io (enrichment)
- SSO restricted to `@redhawkdigital.ai` and `@agr-us.com` domains
- Sessions expire after 30 days

## Lead Owner
- Every Active Lead has an **Owner**: a team-member name from Settings → Team Members (Blair, David, JB, Greg). These are the same names Research and the Dashboard use, so the Dashboard's per-person tabs and Team Workload count by owner.
- **Active Leads** has an Owner column and an owner filter. The filter offers **My leads (name)**, each team member, and **Unassigned**, and remembers your last choice. You can set or change the owner in the lead form (Edit), and new leads default to you.
- **Which name is "me":** pick it in ⚙ Account & Users → My Signature → **Team Member**. If you don't pick one, LeadFlow uses your signature's first name, or your login name.
- **Card scans** are owned by the person who scanned them, from the server code in `scan-card.js`, which takes effect after a LeadFlow restart. Until the restart, `node card-review.js done <id>` fills in the owner from the scanner's login. **Blinq** and **TAAD** imports belong to Blair.
- `lead-owner.js` maps a login to a team member (used by `scan-card.js` and `card-review.js`).
- Records saved before this change were backfilled once: TAAD, Blinq and card-scan leads were set to Blair; the others were left Unassigned. The script is `scratchpad/backfill_lead_owner.js`.

## Daily Briefing link
- Under **Signed in as** in the left menu, each user sees **📰 Daily Briefing ↗**, a link to their own private Claude briefing page (an artifact built from their own Outlook). It opens in a new tab, and its check-offs live in the artifact itself.
- The link is stored in that user's own profile record (`users.signature` JSON → `briefingUrl`). LeadFlow only returns it to that user (`GET /api/signature`), so nobody sees anyone else's link. Only `https://claude.ai/` links are accepted.
- With no link set, the menu shows a muted "Daily Briefing: not set up yet".
- **Users can set their own:** ⚙ Account & Users → **Daily Briefing** → paste the link → Save Link. Leave it empty and save to remove it.
- **An admin can set it for someone else**, from the LeadFlow folder:
  ```
  node briefing-url.js list
  node briefing-url.js set <username> https://claude.ai/artifact/...
  node briefing-url.js clear <username>
  ```
  This takes effect the next time that user loads LeadFlow. No server restart is needed.
