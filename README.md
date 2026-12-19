# Easy Maths — WhatsApp Assistant + Admin

Parents message on WhatsApp → each new number is **classified** (business / personal) → for business chats an **AI agent** answers from your fee/batch info, collects the child's name and class, offers a demo and pushes for a joining date → every chat is logged as a **sales lead**.

Free stack: Cloudflare Worker + D1 + cron, with OpenRouter for the AI. Cheap models: `qwen/qwen3.7-flash` classifies and `deepseek/deepseek-v4-flash` replies, each with a fallback model. That works out to roughly ₹0.01–0.05 per reply.

## What it does
| | |
|---|---|
| **Classify** | First message from a new number → business or personal (personal = never auto-answered, flagged for you) |
| **Agent** | Replies in the parent's language (English / Hindi / Hinglish), uses only your Settings facts; unknown/discount/special requests → hands off to you and pauses itself for that chat |
| **Sales log** | Stage `new → interested → demo → joined / lost`, child, class, joining date, fee ₹; every change, payment, pause and handoff in the activity log |
| **Auto follow-ups** | Quiet business leads get a nudge every N days (max M); stops on reply, join, lost or pause |
| **Admin (phone-friendly)** | Dashboard (pipeline, revenue, need-you count), global **Pause all / Enable**, pause follow-ups, per-chat **Take over / Resume**, send as yourself, edit lead, Outbox, Settings (bot knowledge), Test (simulate incoming messages) |

## Channels
- `CHANNEL = "manual"` (default): replies wait in **Outbox** → Copy / Open WhatsApp → Sent ✓. Use **Test** tab to simulate incoming messages.
- `CHANNEL = "whatsapp"`: Meta Cloud API. Webhook is `/webhook/whatsapp` (verify token + signature check). Set secrets `WA_TOKEN`, `WA_PHONE_ID`, `WA_VERIFY_TOKEN`, `WA_APP_SECRET`. *(Last step — not connected yet.)*

## Setup
```bash
npm i
npx wrangler d1 create easy-maths-inquiry   # paste database_id into wrangler.toml
npm run db:init
npx wrangler secret put ADMIN_PIN
npx wrangler secret put OPENROUTER_KEY      # your $20-limited key
npm run deploy
```
Local dev: `.dev.vars` with `ADMIN_PIN`, `OPENROUTER_KEY` → `npm run db:init:local && npm run dev`.

## Code
`src/index.js` router · `src/core.js` inbound → classify → agent, follow-ups · `src/llm.js` OpenRouter prompts · `src/channel.js` send + WhatsApp webhook · `src/admin.js` admin API · `public/index.html` admin UI · `schema.sql`
