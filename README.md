# Easy Maths — WhatsApp Assistant + Admin

**Picking this up? Read [PROGRESS.md](PROGRESS.md) first:** what is live, what is waiting and what comes next.

Parents message on WhatsApp → each new number is **classified** (business / personal) → for business chats an **AI agent** answers from your fee/batch info, collects the child's name and class, offers a demo and pushes for a joining date → every chat is logged as a **sales lead**.

Free stack: Cloudflare Worker + D1 + cron, with OpenRouter for the AI. Cheap models: `qwen/qwen3.7-flash` classifies and `deepseek/deepseek-v4-flash` replies, each with a fallback model. That works out to roughly ₹0.01–0.05 per reply.

## What it does
| | |
|---|---|
| **Classify** | First message from a new number → business or personal (personal = never auto-answered, flagged for you) |
| **Agent** | Replies in the parent's language (English / Hindi / Hinglish), uses only your Settings facts; unknown/discount/special requests → hands off to you and pauses itself for that chat |
| **Sales log** | Stage `new → interested → demo → joined / lost`, child, class, joining date, fee ₹; every change, payment, pause and handoff in the activity log |
| **Auto follow-ups** | Quiet business leads get a nudge every N days (max M); stops on reply, join, lost or pause |
| **Admin (phone-friendly)** | Installs on the phone from Chrome (Add to Home screen). Home (pipeline, revenue, need-you count), **Leads** (all stages side by side on a computer, one at a time on a phone; move someone with one tap or by dragging, with Undo), global **Pause / Turn on**, pause follow-ups, per-chat **Take over / Resume**, send as yourself, edit lead, Outbox, Settings (bot knowledge, Try the bot) |

## Safety defaults
- Bot starts **OFF**. It can't be enabled until every `[FILL IN]` in **Settings** has your real fees, timings and address, so it never guesses.
- Auto follow-ups only go out 10:00–19:00 IST.
- `/webhook/whatsapp` refuses all posts until `WA_APP_SECRET` is set, and then checks Meta's signature on every call.
- The AI spend is capped by the $20 limit on `OPENROUTER_KEY`.

## Channels (`CHANNEL = "auto"`)
- Not connected, or **Automatic sending** off: replies wait in the **Outbox** (Copy / Open WhatsApp, then Sent).
- Connected and **Automatic sending** on: replies go out through Meta's Cloud API. Drafts the bot is unsure about still wait in the Outbox for approval.
- **Settings > Try the bot** never sends or saves anything. It uses the text in the box, even before you save it.
- Held back for your OK even when automatic sending is on: replies the bot is unsure about, and replies with an amount, percentage or link that isn't in **What the bot knows**.
- The AI reads at most 30 messages a day from one person and 300 in total. After that you are asked to answer yourself.
- If someone writes "stop", the bot goes quiet for that chat.
- Meta only allows normal messages within 24h of the parent's last message. Follow-ups after that need a template approved by Meta: make and choose one in **Settings > Message templates** (`/templates`; the optional variable `WA_WABA_ID` is only for Meta's test number). Without a template, those messages go to the Outbox.

## Personal chats
- A new number gets an automatic reply only if the message mentions classes, fees or similar **and** the classifier is confident. A bare "Hi" gets a draft for approval and uses no AI.
- The text of messages identified as personal is not kept.
- **Settings > Never read these numbers**: messages from these numbers are not saved and not sent to AI.
- When you type a reply on your phone, the bot pauses for that chat until you tap Resume.
- Someone who hides their number on WhatsApp can't be checked against that list, so their messages are not read or saved. You get a notice to look at your phone.
- Messages that Meta delivers more than 30 minutes late are not answered automatically; you are asked to check them.

## Connect your own number (no provider)
`/connect` runs Meta's Embedded Signup for a number that stays on the WhatsApp Business app. It needs `WA_APP_SECRET` in Cloudflare and a Facebook Login for Business configuration ID. Subscribe the webhook to `messages`, `smb_message_echoes`, `smb_app_state_sync`, `history` and `account_update`. The access token is stored encrypted in D1 (`wa_connection`). Without a connected number, `WA_TOKEN` (Meta's test number) is swapped for a 60-day token (`wa_long_key`). Phone contacts and old chats that Meta shares after connecting are ignored.

`/about` is the public business page (the website given to Meta, also at https://easymathsbysonia.com through `PUBLIC_HOST` and `routes` in `wrangler.toml`) and `/privacy` is the public privacy policy that Meta asks for. Their phone number and email are not in the code: they come from the `settings` table, keys `contact_phone` and `contact_email`. The optional keys `legal_name` and `business_address` add the registered name and address. The timetable, fees and dates on `/about` are written in `public/about.html`: change them there when "What the bot knows" changes.

## Login
`ADMIN_PIN` (Cloudflare secret) is the password. Wrong tries are limited to 8 an hour and 20 a day from one network, and 30 an hour and 100 a day in total. To clear a block, run `DELETE FROM login_tries` in the D1 console. A phone stays logged in for 90 days; changing `ADMIN_PIN` logs every phone out.

## Setup
```bash
npm i
npx wrangler d1 create easy-maths-inquiry   # paste database_id into wrangler.toml
npm run db:init
npx wrangler secret put ADMIN_PIN
npx wrangler secret put OPENROUTER_KEY      # $20-limited key
npm run deploy
```
WhatsApp secrets: `WA_VERIFY_TOKEN` (webhook URL `https://<worker>/webhook/whatsapp`) and `WA_APP_SECRET`, then open `/connect`. Existing databases: run `npm run db:init` again to add the new table.

Local dev: `.dev.vars` with `ADMIN_PIN`, `OPENROUTER_KEY` → `npm run db:init:local && npm run dev`.

## Code
`src/index.js` router (also serves the bundled admin page) · `src/core.js` inbound → classify → agent, follow-ups · `src/llm.js` OpenRouter prompts · `src/channel.js` send + WhatsApp webhook · `src/connect.js` WhatsApp connection · `src/templates.js` message templates · `src/auth.js` login · `src/icons.js` app icons · `src/admin.js` admin API · `public/` admin, connect and privacy pages · `schema.sql`
