# Progress log

For anyone picking this project up. Newest entry first. Updated after every round of changes.

**Never put these in this repo:** the admin PIN, API keys, tokens, parents' names, numbers or messages, or the owner's personal details. Secrets live in Cloudflare; everything else private lives in the D1 database.

## Where things stand

| Part | State |
|---|---|
| Admin app, database, AI replies | Live on Cloudflare. Last published 25 December 2026; this repo matches it |
| Bot | On. It writes a reply for every parent |
| Sending | **By hand.** Replies wait in the Outbox until you send them from the phone |
| WhatsApp connection (`/connect`) | Not connected. See "Waiting for Meta" |
| Installing on a phone | Open the app in Chrome, then menu, Add to Home screen, Install |

## Waiting for Meta

1. **Business verification** was sent again on 25 December 2026 and is in review. The first try was refused without a reason. Don't change the business name, address or phone number in Meta until it is decided.
2. **Meta support answered on 25 December 2026, but not clearly.** The question was: may a business connect its own WhatsApp Business app number through its own app? They wrote that their documentation lists no explicit ban, that the business must be a Solution Partner or Tech Provider, and that other setup steps may be missing. They did not deal with error 3441128. Meta's pages still suggest it may be refused:
   - only registered partners can connect a number that stays in the phone app ([coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users));
   - a WhatsApp account in the same business portfolio as the app can't be connected to it, error 3441128 ([errors](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors)).

**Don't register as a "Tech Provider" before error 3441128 is cleared up with Meta.** Other developers report that registering can't be undone.

If Meta says no, the choices are a separate number for the bot (no app review needed) or a WhatsApp partner that supports coexistence (may cost money). Details: [app-review.md](app-review.md).

## Next steps

1. Ask Meta directly about error 3441128, then choose the road.
2. Connect the number, then test with one known phone before turning on **Automatic sending**.
3. Make a follow-up template in Settings > Message templates and wait for Meta's approval.
4. Fill in "Never read these numbers" with friends and family before connecting.
5. Check whether the WhatsApp Business greeting and away messages reach the app as messages "typed on the phone". If they do, the bot would pause for every new parent, so turn them off first.

## Decisions so far

- Keep the existing class number if Meta allows it. No paid provider and no spare SIM, if possible.
- Personal chats must not be affected: their text is not kept, and numbers on the never-read list are not saved or sent to AI at all.
- Replies should go out by themselves once connected. The bot still waits for an OK when it is unsure, or when it mentions a price, percentage or link that isn't in its facts.
- An installable web app is used instead of an APK.
- AWS is not needed.

## How to publish a change

With Node installed: `npm i`, then `npm run deploy` (needs a Cloudflare login for the account). Run `npm run db:init` first if `schema.sql` changed; it only adds what is missing. The secrets already in Cloudflare are kept.

After publishing, check that `/`, `/about`, `/privacy`, `/connect` and `/templates` open, and that `/api/stats` answers 401 without a login.

## Log

### 25 December 2026
- **Published and checked:** 343 automatic checks passed; the live files were read back and match; real AI answers were tried in English and Hindi, and a family message was left alone. Not tested yet: real WhatsApp sending, because no number is connected.
- **Phone app:** typing is kept until it is saved; double taps can't send twice; marking a chat Personal asks first; the Outbox shows the question, lets you change the reply and asks "Did you send it?"; new "Not answered yet" filter; clearer wording and error messages; mistyped phone numbers are refused.
- **Bot:** no double answers when a parent writes again quickly; stops at once if you step in, pause it or mark a chat Personal; Hindi questions after a "Hi" are answered; late messages are not answered as if new; at most 12 automatic replies an hour per person; failed messages show the reason; work is finished inside Cloudflare's 30 seconds; prices, times, percentages and links that aren't in the facts wait for approval; "stop" makes the bot go quiet; only the owner can mark someone as joined; daily limits on AI use; AI companies are asked not to store or train on messages.
- **Privacy and security:** people who hide their number are not read or saved; the never-read list refuses lines it can't use; Disconnect also tells Meta to stop sending messages; marking a chat Personal now removes everything saved about it; stronger limits on PIN guesses; old versions of the app no longer reachable on their own addresses; page lock (Content-Security-Policy); errors are logged in Cloudflare.
- **New:** message templates page (`/templates`), public business page (`/about`), app review notes (`app-review.md`).

### 23 December 2026
- Login with a PIN and a 90-day pass, installable phone app, WhatsApp connection page, privacy page, never-read list, duplicate-message protection.
