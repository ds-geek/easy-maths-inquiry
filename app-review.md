# Meta App Review pack for Easy Maths

Checked against Meta's own pages on 25 December 2026. Meta changes these screens often: if a button has another name, trust the screen.

- **[Confirmed]** = written in Meta's current documentation, link given.
- **[Unconfirmed]** = reported by other developers, or our own reading. Nobody at Meta has said it.

Fill in everything in `<ANGLE BRACKETS>` yourself, on Meta's page only. Do not save phone numbers, addresses, the registration number, PINs or tokens in this file.

---

## 1. Read this first: is App Review the right road?

There are three ways to get the app sending messages.

| Road | Keeps the present number in the phone app? | App Review? | What we know |
|---|---|---|---|
| **A. A separate number for the app** | Yes, the present number stays on the phone as it is. Parents write to the new number to reach the bot. | No | The simplest road that Meta documents. A business using the API only for itself needs neither Advanced access nor App Review. **[Confirmed]** [App Review page](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review), [Get started](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started) |
| **B. An existing WhatsApp partner that supports “coexistence”** | Yes, phone app and API share the number. | No, the partner already has it | Meta names this as the way to keep a number that is already in the phone app. **[Confirmed]** [Moving an existing number](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/migrate-existing-whatsapp-number-to-a-business-account). The partner may charge a fee, and this app would need changes to work with it. **[Unconfirmed: depends on the partner]** |
| **C. Become a Tech Provider ourselves** | Yes, if Meta accepts it. | Yes | This pack. Meta may still refuse at the end: see section 9. |

**Two reasons to think twice about road C**

1. Tech Provider is meant for companies that serve *other* businesses. For an app that no other business will use, Meta points to the ordinary Cloud API guide. **[Confirmed]** [Overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview)
2. Meta has an error (3441128) for a WhatsApp account that sits in the same business portfolio as the app: it can't be connected there. **[Confirmed]** [Errors](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors). Meta also says the app's portfolio must be separate from the client's portfolio. **[Confirmed]** [Facebook Login for Business](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business). So connecting *our own* number through *our own* app may be refused even after approval. **[Unconfirmed: our reading]**

**Suggestion:** ask Meta the question in section 9 before spending time on road C. Road A can be started while you wait, and it uses the same Meta setup page as the test number for the recordings. The app can already work with such a number: its two IDs and token go into Cloudflare as in section 4 (tried with a pretend Meta only).

---

## 2. What can't be undone

| Step | Can it be undone? |
|---|---|
| Becoming a Tech Provider | Meta's guide does not say. Developers report that the dashboard shows an “irreversible action” warning. **[Unconfirmed]** [Thread](https://developers.facebook.com/community/threads/1403894925145722/). Read the warning on the screen before you press the button. If in doubt, do it in a new, separate Meta app and not in the present one. |
| Deleting the number from the phone app to use it only with the API | No. The chat history is lost. **[Confirmed]** [Moving an existing number](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/migrate-existing-whatsapp-number-to-a-business-account). **Never do this for the class number.** |
| Connecting by coexistence | Yes: on the phone, Settings → Account → Business Platform → Disconnect Account. While connected, broadcast lists become read-only, and disappearing messages, view-once and live location are off in one-to-one chats. Linked computers are logged out and must be linked again. **[Confirmed]** [Coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users) |
| Deleting an approved template | No, and its name is blocked for 30 days. **[Confirmed]** [Template management](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management) |
| Switching the Meta app to Live too early | Can be switched back, but only approved permissions work in Live mode, so the app may stop working even for you. Go Live *after* approval. **[Confirmed]** [Submission guide](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide) |

---

## 3. Before you start

- [ ] Business verification shows **Verified**. App Review can't be started before that. **[Confirmed]** [Tech Provider steps](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [ ] The older “Access Verification” step is gone since 9 October 2026. Ignore guides that mention it. **[Confirmed]** [Meta's announcement](https://developers.facebook.com/blog/post/2026/10/09/retiring-access-verification-for-tech-provider-apps/)
- [ ] App settings → Basic: icon 1024 × 1024, category, privacy policy `<APP ADDRESS>/privacy`, contact email.
- [ ] The templates page (`/templates`) is live in the app.
- [ ] **A separate review copy of the app**, with its own empty database, its own PIN and only made-up parents. Reviewers may log in, and the real app holds real parents' messages. Never give them the real app or its PIN.
- [ ] **Meta's free test number** is set up in that copy (section 4). No real number is needed: Meta accepts recordings made with a test recipient. **[Confirmed]** [Tech Provider steps](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [ ] Each permission has been used at least once in the 30 days before you submit. The button can stay grey for up to 2 days after the first use. **[Confirmed]** [Submission guide](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide). Recording the two videos does this.

---

## 4. Set up the review copy with Meta's test number

1. Meta App Dashboard → WhatsApp → **API Setup**. Meta gives a test number, a *phone number ID*, a *WhatsApp Business account ID* and a temporary token.
2. Under **To**, add your own phone as a test recipient and type in the code WhatsApp sends you.
3. In Cloudflare, on the **review copy only**, add:
   - secret `WA_TOKEN` = the token. The temporary one stops working after a short time; for the reviewers use a System User token. [Access tokens](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens)
   - `WA_PHONE_ID` = the phone number ID
   - `WA_WABA_ID` = the WhatsApp Business account ID
   - secrets `WA_APP_SECRET` and `WA_VERIFY_TOKEN`, plus the usual `OPENROUTER_KEY` and a **different** `ADMIN_PIN`
4. WhatsApp → Configuration → Webhook: address `<REVIEW COPY ADDRESS>/webhook/whatsapp`, the same verify token, and subscribe to **messages**. A Meta app has one main webhook address, so note the old one: it must go back to the real app afterwards (section 10).
5. In the review copy, Home → **Automatic sending** should show “Connected: Meta test number”. Turn it on.
6. From your phone, send “Hello, what are the Class 9 timings?” to the test number. It should appear under Chats. If it shows on Meta's test page but not in the app, link the test account to the app once: `POST /<WhatsApp Business account ID>/subscribed_apps` with the token.

This was tested with a pretend Meta, not yet with the real test number.

---

## 5. Become a Tech Provider

From [Meta's steps](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers) **[Confirmed]**:

1. App Dashboard → **Use cases** → the pencil (Customize) next to WhatsApp → **Tech Provider onboarding**.
2. Choose to onboard **without a partner**.
3. Read every warning. If it says the step can't be undone, stop and decide first.
4. Accept the Tech Provider terms, if they are shown. Developers report that being “verified” is not enough and that these terms must be accepted too. **[Unconfirmed]** [Report](https://github.com/chatwoot/chatwoot/issues/14859)
5. Step 1, business verification: should already be green.
6. Step 2, App Review: press **Begin App Review** and use sections 6 and 7.

Ask for **only these two** permissions, at Advanced access:

- `whatsapp_business_messaging`
- `whatsapp_business_management`

If the form also lists `public_profile`, keep it: Facebook Login needs it at Advanced access. Don't add `whatsapp_business_manage_events` or anything else. Unneeded permissions are a reason for refusal.

---

## 6. Text to paste

Each permission needs its own text and its own video. **[Confirmed]** [App Review page](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)

The text below is true today. Don't write that the app has customers it doesn't have.

### whatsapp_business_messaging

> Easy Maths is a web app that helps a maths coaching class answer parents who ask about classes on WhatsApp. The business connects its WhatsApp Business account through Embedded Signup. At present it is used by one business.
>
> We use whatsapp_business_messaging to receive messages that parents send to the business and to send the replies. A parent writes first. The app shows the message to the teacher, and a reply about fees, timings or admission is sent either by the teacher or by an automatic assistant that only answers questions about the class. The teacher can read every message, turn the assistant off for one chat or for all chats, and answer personally.
>
> If a parent has not replied for more than 24 hours, the app only sends a message template that Meta has approved. If a parent says they are not interested, the inquiry is marked as lost, by the assistant or by the teacher, and follow-ups stop.
>
> Without this permission the app cannot receive or send any WhatsApp message for the business, which is its main purpose. The video shows a message written in the app, sent, and received in WhatsApp on a phone.

### whatsapp_business_management

> Easy Maths uses whatsapp_business_management to look after the message templates of the WhatsApp Business account that the business has connected to the app.
>
> On the “Message templates” page the teacher sees the account's templates with their language, type and review status, writes a new template and sends it to Meta for approval, reads the reason if one is rejected, chooses which approved template is used for follow-ups, and deletes templates that are no longer needed. We also use the permission to read the connected phone number and to subscribe our app to the account's webhooks, so that new messages reach the app.
>
> We only access the account that the business itself has chosen to connect. We do not use the account's data for advertising and we do not sell it.
>
> Without this permission the business would have to leave the app to create templates, and the app could not tell which templates are approved. The video shows a template being created in the app and appearing in the list.

### Other questions in the form

- **Who is the app for?** Choose what is true. The Tech Provider road expects “Clients”; today the only user is our own business. If the form forces a choice, explain this in the notes.
- **Data handling:** say that messages, names, phone numbers, child's name and class are stored in Cloudflare, and that message text goes to an AI service through OpenRouter to write replies. This must match the privacy policy at `/privacy`.
- **Company details:** `<BUSINESS NAME AS VERIFIED>`, `<CONTACT EMAIL>`, `<BUSINESS ADDRESS>`.

---

## 7. The two recordings

**For both** ([Meta's recording guide](https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings), [submission guide](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide)) **[Confirmed]**

- One video per permission. English screens. 1080p or better, browser window no wider than 1440. Mouse with a large pointer. No sound; add short captions.
- Start logged out, so the login is seen.
- Use the review copy with made-up parents. Hide bookmarks, other tabs, notifications and tokens.
- Move slowly and stay 2–3 seconds on every result.

### Video 1: `whatsapp_business_messaging` (about 90 seconds)

Put the computer screen and the phone side by side (WhatsApp Web of the test recipient also works).

| Shot | On screen | Caption |
|---|---|---|
| 1 | Open `<REVIEW COPY ADDRESS>`. The Welcome screen. Type the PIN, press **Log in**. | The teacher logs in to Easy Maths |
| 2 | Home. Point at “Automatic sending – Connected: Meta test number”. | The app is connected to a WhatsApp Business account |
| 3 | On the phone, send “Hello, what are the Class 9 timings?” to the test number. | A parent writes to the business on WhatsApp |
| 4 | In the app open **Chats**, then the new chat. The message is there. | The message arrives in the app |
| 5 | In “Type your reply” write “Namaste! Class 9 is on Monday and Thursday at 5 pm.” Press **Send**. | The teacher writes a reply in the app and sends it |
| 6 | The message shows “sent”. | Sent through the WhatsApp Business Platform |
| 7 | The phone: the same words arrive in WhatsApp. Keep both in view for 3 seconds. | The parent receives it in WhatsApp |

Before recording, press **I'll handle this chat myself** in that chat, or pause the bot, so that an automatic reply doesn't arrive in the middle.

### Video 2: `whatsapp_business_management` (about 90 seconds)

| Shot | On screen | Caption |
|---|---|---|
| 1 | Log in again from the Welcome screen. | The teacher logs in to Easy Maths |
| 2 | **Settings** → **Message templates**. Let the list load. | The app lists the templates of the connected account |
| 3 | Scroll to “Make a new template”. Show the ready-made text and the preview. | The teacher writes a message template |
| 4 | Change a few words. Set Type, Language and Name (a new name, such as `class_inquiry_review`). | Type, language and name |
| 5 | Press **Send to Meta for approval**. The message “Sent to Meta” appears. | The app creates the template in the WhatsApp Business account |
| 6 | The template is in the list as “Being checked”. | Its review status is read from Meta |
| 7 | Open WhatsApp Manager → Message templates: the same name is there. Hide any private details. | The same template in WhatsApp Manager |

**If the app isn't ready:** Meta also accepts a recording of a test message sent from API Setup, and one of a template being made in WhatsApp Manager. **[Confirmed]** [Tech Provider steps](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers). Showing our own app is better evidence.

### Embedded Signup

Where Facebook login is used, the recording guide wants the login and the permission screen shown. If `/connect` still ends with Meta's refusal, say so in the notes, as in section 8's text. Meta says you don't have to finish Embedded Signup before App Review. **[Confirmed]** [Tech Provider steps](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)

---

## 8. Instructions for the reviewer (paste)

If reviewers can't get in, the whole submission is refused. **[Confirmed]** [App Review](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review). Test these steps yourself in a private window on the day you submit. Step 4 only works if the review copy's address is among the allowed domains of the Meta app; otherwise leave it out.

> Easy Maths is a web app. No installation is needed. This is a review copy with made-up data, connected to a WhatsApp test number.
>
> 1. Open <REVIEW COPY ADDRESS> and log in with this PIN: <REVIEW PIN>. No Facebook account is needed for this step.
> 2. whatsapp_business_messaging: open “Chats”, choose the chat “Test Parent”, write a reply and press “Send”. The test number can only send to registered test recipients, and WhatsApp only allows free text within 24 hours of the parent's last message. If the app says the message is waiting in the Outbox, that 24-hour window has closed; the video shows the complete flow.
> 3. whatsapp_business_management: open “Settings”, then “Message templates”. The page lists the templates of the connected account. Under “Make a new template” keep the ready-made text, change the name, and press “Send to Meta for approval”. The new template appears in the list with its status.
> 4. “Settings”, then “WhatsApp connection” starts Embedded Signup. At the moment it stops with the message that the app can't onboard customers, because the app does not have Advanced access yet.
>
> Privacy policy: <APP ADDRESS>/privacy

While the review is running: keep the review copy online, don't change its PIN, keep the token valid, and send a new message from the test phone every day so that a chat is open. Afterwards change the PIN, delete the token and remove the copy.

Never give reviewers your own Facebook login.

---

## 9. What could still block it

1. **Our own number may be refused.** See section 1. We found no page where Meta says a business may connect its own Business-app number through its own app, and the documented error 3441128 points the other way. A developer asked exactly this and has no answer. **[Unconfirmed]** [Thread](https://developers.facebook.com/community/threads/1403894925145722/). If this error appears, the class's WhatsApp account would have to be in a different business portfolio from the app, and we can't promise that works.
2. **The present error may stay after approval.** “Can't onboard customers right now” is not in Meta's list of errors. In a thread from this month, several developers with a verified business, approved permissions and a Live app still get it. **[Unconfirmed]** [Thread](https://developers.facebook.com/community/threads/1699005674895013/). For others it went away after verification, Advanced access and accepting the Tech Provider terms. **[Unconfirmed]** [Report](https://github.com/chatwoot/chatwoot/issues/14859)
3. **The reviewer may say we don't need it**, because one business using the API for itself is a direct developer. That answer would be fair, and it leads to road A or B.
4. **The number may not be eligible yet.** Coexistence needs WhatsApp Business app 2.24.17 or newer and enough recent use of the app (errors 3441045 and 3441077). **[Confirmed]** [Coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), [Errors](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors)
5. **Country.** There is an error for places where coexistence isn't offered, but the current page has no list of countries. We could not confirm India in Meta's documentation. **[Unconfirmed]**
6. **Identity check.** Meta may ask for a government ID and a live selfie. **[Confirmed]** [App Review](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review). Only you can do that.
7. **Common reasons for refusal:** reviewer can't log in, one video for both permissions, copied text, screenshots in place of video, unneeded permissions. **[Confirmed]** [App Review page](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)
8. **Costs after connecting.** Template messages are always charged. Since 1 October 2026 ordinary replies are charged too, after the first 1,000 a month per number. Without a payment method, chargeable messages are not delivered. Messages typed in the phone app stay free. **[Confirmed]** [Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)
9. **Time.** One Meta page says about 24 hours on average, another says within a week. Allow for at least one refusal and a second try.

### The question to ask Meta support first (paste)

> We are a single small business. We want to connect our own existing WhatsApp Business app number to the Cloud API with coexistence (Embedded Signup, featureType whatsapp_business_app_onboarding), using our own Meta app, and keep using the phone app.
>
> 1. Is a business allowed to onboard its own number through its own app if the app and the WhatsApp account are in the same business portfolio, or will this fail with error 3441128?
> 2. If it is not allowed, what is the supported way for a single business to keep its phone-app number and use the Cloud API without a third-party provider?
> 3. Embedded Signup now says the app can't onboard customers right now. Is Advanced access for whatsapp_business_messaging and whatsapp_business_management the only thing missing?

---

## 10. After approval

1. Check that both permissions show **Advanced access**.
2. Point the webhook back to the real app, with the fields listed in README.md, and switch the Meta app to **Live**.
3. In the real app open Settings → WhatsApp connection and connect the class number.
4. If it is refused, write down the exact words and the error number, and compare them with [Meta's error list](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors) before trying again.
5. Add a payment method in WhatsApp Manager.
6. Open Settings → Message templates, send the ready-made follow-up to Meta, and choose it when it is approved.
