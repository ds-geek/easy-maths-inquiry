# Easy Maths — Inquiry Assistant

Enter **child name, class, parent phone** → parent gets a welcome WhatsApp message.
Automatic follow-ups every few days ("Have you decided? When will they join?") until you mark **Joined** (sends a joining confirmation) or **No**.

Runs free on Cloudflare (Worker + D1 + daily cron). The UI is the **phone version** — open the URL on your phone → "Add to Home screen".

## Sending modes
- **Free (default):** each message shows a green *Send on WhatsApp* button (wa.me link) — one tap sends from your own WhatsApp.
- **Fully automatic:** set `WA_TOKEN` + `WA_PHONE_ID` (Meta WhatsApp Cloud API). Meta needs approved message templates and charges a small per-message fee in India.

## Setup
```bash
npm i
npx wrangler d1 create easy-maths-inquiry   # paste database_id into wrangler.toml
npm run db:init
npx wrangler secret put ADMIN_PIN
npm run deploy
```
Edit message wording in `src/index.js` (`T`), timing in `wrangler.toml` (`FOLLOWUP_DAYS`, `MAX_FOLLOWUPS`, cron).
