# Progress log

For anyone picking this project up. Newest entry first. Updated after every round of changes.

**Never put these in this repo:** the admin PIN, API keys, tokens, parents' names, numbers or messages, or the owner's personal details. Secrets live in Cloudflare; everything else private lives in the D1 database.

## Where things stand

| Part | State |
|---|---|
| Admin app, database, AI replies | Live on Cloudflare. Last published 26 December 2026; this repo matches it |
| Bot | On. It writes a reply for every parent |
| Sending | **Automatic, but only through Meta's free test number.** It can write only to phones approved in Meta. The class number is not connected, so parents still get no automatic replies |
| WhatsApp connection (`/connect`) | The class number is not connected. See "Waiting for Meta" |
| Public website | https://easymathsbysonia.com shows the business page. This is the website to give Meta |
| Installing on a phone | Open the app in Chrome, then menu, Add to Home screen, Install |

## Waiting for Meta

1. **Business verification** shows **Rejected** in Meta (seen on 29 December 2026), without a reason. A new try has been started there but not sent: it still needs the registration number, the registered address and the certificate. At that time the business details in Meta had a placeholder website, only the country as address and no phone number. Before sending again: correct those details so that they match the registration certificate, and give the class's own website. Any later change to them means verifying again.
   A scheduled task in the Claude app on the owner's computer ("Easy Maths: daily Meta status email") reads the status in Chrome every morning and emails it. It only reads Meta, uses emails written in advance, and works only while that computer, the Claude app and Chrome are on and signed in. It also covers App Review once that has been sent.
2. **Meta support answered on 25 December 2026** (written by Meta's AI agent, after it checked the account; it agrees with Meta's [error page](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors)):
   - Error 3441128 will block the connection as things are, because the app and the class number's WhatsApp account belong to the same business portfolio. Becoming a Tech Provider doesn't change that.
   - The number can still be connected and stay in the phone app if its WhatsApp account goes into a **different business portfolio** during signup on `/connect`. That second portfolio needs no verification.
   - If the signup window doesn't let you choose another portfolio, first unlink Facebook and Instagram in the WhatsApp Business app (Settings > Business tools > Facebook & Instagram).
   - The app also needs business verification, Tech Provider registration, App Review and advanced access for `whatsapp_business_messaging`.
   - Tech Provider status can't simply be removed later.

**Never add the class number through "API Setup" / "Production setup" in the Meta app dashboard, and never call `/register` for it.** That takes the number off the phone app.

If this road fails, the other choices are a separate number for the bot (no app review needed) or a WhatsApp partner that supports coexistence (may cost money). Details: [app-review.md](app-review.md).

## Test number

- Cloudflare holds `WA_TOKEN` and `WA_PHONE_ID` for Meta's test number. To renew the token, press "Generate token" in Meta (WhatsApp > Step 1. Try it out) and replace `WA_TOKEN` in Cloudflare.
- Meta's token lasts only a few hours, so the app swaps each newly saved `WA_TOKEN` for one that lasts about 60 days (`longKey` in `src/connect.js`). That one is stored encrypted in D1 (`wa_long_key`) and used until it ends or a new `WA_TOKEN` is saved. The Home page shows its end date. If Meta refuses the swap, the reason is in `wa_long_key.error`.
- The current 60-day token was made on 26 December 2026 and lasts until 23 February 2027.
- The test account must be linked to our app once with `POST /<WhatsApp account ID>/subscribed_apps`. Without it, messages show on Meta's test page but never reach the app. This is done. `/connect` does it by itself for a real number.

## Next steps

1. The owner decides whether to become a Tech Provider. If yes: wait for the verification, register, send the App Review (texts are in [app-review.md](app-review.md)), then connect the number into a second business portfolio.
2. Connect the number (`/connect` turns **Automatic sending** off by itself), then test with one known phone before turning it on again.
3. Make a follow-up template in Settings > Message templates and wait for Meta's approval.
4. Fill in "Never read these numbers" with friends and family before connecting.
5. Check whether the WhatsApp Business greeting and away messages reach the app as messages "typed on the phone". If they do, the bot would pause for every new parent, so turn them off first.
6. When the 2027-28 course fees or start date are known, change them in Settings ("What the bot knows") **and** in `public/about.html`. The public page doesn't change by itself. A short introduction and a photo of the teacher would make it better.

## Decisions so far

- Keep the existing class number if Meta allows it. No paid provider and no spare SIM, if possible.
- Personal chats must not be affected: their text is not kept, and numbers on the never-read list are not saved or sent to AI at all.
- Replies should go out by themselves once connected. The bot still waits for an OK when it is unsure, or when it mentions a price, percentage or link that isn't in its facts.
- An installable web app is used instead of an APK.
- AWS is not needed.

## How to publish a change

Push to `main`: Cloudflare publishes it by itself. Run `npm run db:init` by hand first if `schema.sql` changed.

To publish from a computer instead, with Node installed: `npm i`, then `npm run deploy` (needs a Cloudflare login for the account). Run `npm run db:init` first if `schema.sql` changed; it only adds what is missing. The secrets already in Cloudflare are kept.

After publishing, check that `/`, `/about`, `/privacy`, `/connect` and `/templates` open, and that `/api/stats` answers 401 without a login.

## Log

### 29 December 2026
- **Names, logo and search engines:** page titles now read "Page | Easy Maths". The logo is a yellow + and a white = on blue (`src/icons.js`), also for the installed admin app. The public page has a description, one official address (`canonical`), business details for search engines (JSON-LD), a picture for shared links (`/share.png`), `/robots.txt` and `/sitemap.xml`. The www and http addresses forward to https://easymathsbysonia.com. The site is in Google Search Console (owner's Google account); `GOOGLE_FILE` in `src/index.js` keeps it verified.
- **Board and place on the public pages:** CBSE only; run from Pune, India; students across India, and abroad on request. The bot's own facts ("What the bot knows") don't say this yet.
- **Meta's business details corrected:** address, phone number and website are filled in.
- **The class's own web address: easymathsbysonia.com** (bought at GoDaddy; DNS moved to Cloudflare, free plan). It opens the business page at `/` and otherwise only `/about` and `/privacy`. The admin, `/connect` and Meta's webhook stay on the workers.dev address, so nothing changes in Meta's app settings. Two routes in `wrangler.toml` send the address to this Worker; they need the domain's proxied DNS records in Cloudflare, so don't delete those, even though they still name GoDaddy's servers.
- **The domain is verified in the Meta business portfolio** (Settings > Domains). Meta checks the `facebook-domain-verification` tag in `public/about.html`; keep that tag.
- **Publishing from GitHub:** the Worker is connected to this repo. A push to `main` publishes by itself (Cloudflare > Workers > easy-maths-inquiry > Deployments shows the result). Preview builds are off.
- **Registered name and address on the public pages:** they show once `legal_name` and `business_address` are saved in the `settings` table, exactly as on the certificate. Empty ones are not shown.

### 26 December 2026
- **New public page (`/about`):** it now shows who teaches, the batch size, the 2027-28 timetable, this year's fees, how to join and WhatsApp buttons with a ready-made message. Everything comes from "What the bot knows"; what the teacher still has to confirm (demo class, online or in person, joining midway, other classes) is listed as "please ask us". "India time" on the timetable is an assumption. The page loads nothing from other sites. Checked at 340, 375, 768 and 1280 pixels wide.
- **The bot checks which child is meant:** when a parent whose child is already saved writes "my son", "my daughter" or "my child" without a name (English, Hinglish or Hindi), the bot asks once if it is for that child or another one (`whichChild` in `src/llm.js`). It doesn't ask if that child was named in the last 12 hours. The saved child isn't changed until the parent answers. A lead holds one child, so a second child replaces the first in the name and class boxes; the AI is told to name both in the summary.
- **Hindi letters get Hindi letters back:** a message in Devanagari is now answered in Devanagari. Tried with 45 real AI answers in English, Hinglish, Hindi and Marathi. 29 new checks for these changes; 454 automatic checks passed in total, and the same three old checks fail (see below).
- **Test number stopped replying:** Meta's temporary token had ended, so every reply failed with "Authentication Error" and waited in the Outbox. The app now makes a 60-day token by itself from the next one that is saved (see "Test number"), and says in plain words when a token has ended. The first real swap worked the same day. 21 new checks for this; 425 automatic checks passed in total. Three old checks fail because they test rules that were changed on purpose.

### 25 December 2026
- **First real WhatsApp test passed:** a test phone asked Meta's test number for the Class 9 fees and timings, and the bot answered by itself about 12 seconds later with the right facts. A question about discounts was answered with "the teacher will confirm" about 11 seconds later, and the bot then paused that chat and marked it for the owner, as intended. A dinner invitation from two phones the bot didn't know got no reply: both chats were marked personal and the text was deleted. The old test chats were removed. When one of those phones then asked about Class 10 timings, the reply waited in the Outbox, went out after the owner tapped Send, and the chat became a parent's chat. The bot also asked for the child's class although the message already named it; fixed the same day (next line).
- **New Leads page:** the old app had no page for leads; parents were mixed into Chats and the stage box was at the bottom of each chat. Leads now shows every parent by stage: five columns on a computer (drag, or use the buttons), one stage at a time on a phone. One tap moves someone to the next stage, with Undo. Search by name, class or number. The stage and "Who is this?" are now at the top of each chat, and Chats has a "Not sure yet" filter. "+ Lead" moved into this page.
- **The bot can't undo your stage:** it could move someone from Demo back to Interested. Now it only moves a lead forward or to Lost, a lost parent who writes again can come back, and only the owner can change Joined. Reopening a lost or joined lead no longer sends a reminder straight away.
- **No more asking for a class the parent already named:** the app now picks out the class itself (`askedClass` in `src/llm.js`: "Class 10", "10th class", "std 9", Hindi too), saves it on the lead and tells the AI to ask only for the child's name. If no class or several are named, the bot still asks. An instruction to the AI alone was tried first and wasn't reliable. Checked with real AI answers: 25 of 25 with a known class didn't ask for it again.
- **Meta:** the first support question was closed by Meta's AI agent and can't be reopened, so a sharper one was sent as a new question. The answer is under "Waiting for Meta".
- **Published and checked:** 343 automatic checks passed; the live files were read back and match; real AI answers were tried in English and Hindi, and a family message was left alone. Real WhatsApp sending was tested later that day (see above).
- **Phone app:** typing is kept until it is saved; double taps can't send twice; marking a chat Personal asks first; the Outbox shows the question, lets you change the reply and asks "Did you send it?"; new "Not answered yet" filter; clearer wording and error messages; mistyped phone numbers are refused.
- **Bot:** no double answers when a parent writes again quickly; stops at once if you step in, pause it or mark a chat Personal; Hindi questions after a "Hi" are answered; late messages are not answered as if new; at most 12 automatic replies an hour per person; failed messages show the reason; work is finished inside Cloudflare's 30 seconds; prices, times, percentages and links that aren't in the facts wait for approval; "stop" makes the bot go quiet; only the owner can mark someone as joined; daily limits on AI use; AI companies are asked not to store or train on messages.
- **Privacy and security:** people who hide their number are not read or saved; the never-read list refuses lines it can't use; Disconnect also tells Meta to stop sending messages; marking a chat Personal now removes everything saved about it; stronger limits on PIN guesses; old versions of the app no longer reachable on their own addresses; page lock (Content-Security-Policy); errors are logged in Cloudflare.
- **New:** message templates page (`/templates`), public business page (`/about`), app review notes (`app-review.md`).

### 23 December 2026
- Login with a PIN and a 90-day pass, installable phone app, WhatsApp connection page, privacy page, never-read list, duplicate-message protection.
