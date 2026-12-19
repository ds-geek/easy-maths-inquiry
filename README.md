# Easy Maths — Inquiry Assistant (no Meta API, free)

Enter **child name, class, parent phone**. The app writes the message for you; **you send it** whenever you want.

**Due now** tab: one message at a time → **Copy** (paste anywhere) or **Open WhatsApp** (opens your chat with the text pre-filled) → **Sent ✓ Next**.

- New inquiry → welcome message queued
- Every `FOLLOWUP_DAYS` (default 2) → "Have you decided / when joining?" follow-up queued, max `MAX_FOLLOWUPS` (3)
- **Follow up now** on any inquiry → queue one immediately
- **Joined** + date → joining confirmation queued, follow-ups stop. **No** → follow-ups stop.
- Optional daily phone reminder via free [ntfy](https://ntfy.sh) app: install it, subscribe to a long random topic name, set the same name as `NTFY_TOPIC`.

Runs free on Cloudflare (Worker + D1 + daily cron). UI is the **phone version** — open the URL on your phone → "Add to Home screen".

## Setup
```bash
npm i
npx wrangler d1 create easy-maths-inquiry   # paste database_id into wrangler.toml
npm run db:init
npx wrangler secret put ADMIN_PIN
npx wrangler secret put NTFY_TOPIC          # optional
npm run deploy
```
Message wording: `src/index.js` (`T`). Timing: `wrangler.toml`.
