// Outbound delivery.
// Sends through WhatsApp Cloud API only when connected AND "Automatic sending" is on; otherwise everything waits in the Outbox.
// Meta only allows free-form text within 24h of the parent's last message. Outside that window a follow-up
// is sent as your approved template (chosen on /templates); anything else falls back to the Outbox.
import { logEvent, within24h, settings } from "./util.js";

export const GRAPH = "https://graph.facebook.com/v27.0";
export const channelOf = (env) =>
  env.CHANNEL !== "manual" && env.WA_TOKEN && env.WA_PHONE_ID && env.AUTO_SEND === "1" ? "whatsapp" : "manual";

// The approved template for follow-ups after 24 hours: the one chosen on /templates, else the WA_FOLLOWUP_TEMPLATE variable.
export async function followupTemplate(env) {
  const saved = (await settings(env)).followup_template;
  if (saved) return JSON.parse(saved);
  return env.WA_FOLLOWUP_TEMPLATE ? { name: env.WA_FOLLOWUP_TEMPLATE, language: env.WA_TEMPLATE_LANG || "en", vars: 1 } : null;
}

// hold = true: keep it in the Outbox for the owner's approval even when automatic sending is on.
export async function deliver(env, contact, body, author, hold = false) {
  const { meta } = await env.DB.prepare(
    "INSERT INTO messages (contact_id, direction, author, body, status) VALUES (?,?,?,?,'queued')")
    .bind(contact.id, "out", author, body).run();
  const id = meta.last_row_id;
  if (hold || channelOf(env) !== "whatsapp") return { id, status: "queued" };
  return push(env, contact, id, body, author);
}

export async function push(env, contact, id, body, author) {
  // Claim it first: tapping Send twice must not send it twice.
  const claim = await env.DB.prepare("UPDATE messages SET status='sending' WHERE id=? AND status IN ('queued','failed')").bind(id).run();
  if (!claim.meta.changes) return { id, status: "already handled" };
  const done = (status, wa_id = null) => env.DB.prepare("UPDATE messages SET status=?, wa_id=COALESCE(?,wa_id) WHERE id=?").bind(status, wa_id, id).run();
  const last = (await env.DB.prepare("SELECT last_in_at FROM contacts WHERE id=?").bind(contact.id).first())?.last_in_at;
  const child = (contact.child_name || "your child").replace(/\s+/g, " "); // always one line inside a template
  let payload, tpl;
  if (within24h(last)) payload = { type: "text", text: { body } };
  else if (author === "auto" && (tpl = await followupTemplate(env)))
    payload = { type: "template", template: { name: tpl.name, language: { code: tpl.language },
      ...(tpl.vars && { components: [{ type: "body", parameters: [{ type: "text", text: child }] }] }) } };
  else { // Meta would reject it: leave it in the Outbox for you to send from your phone
    await done("queued");
    await logEvent(env, contact.id, "outside_24h_window", { message_id: id });
    return { id, status: "queued", reason: "Their last message is over 24 hours old, so WhatsApp only lets you send this from your phone. It is waiting in the Outbox." };
  }
  let ok = false, d = {};
  try {
    const r = await fetch(`${GRAPH}/${env.WA_PHONE_ID}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.WA_TOKEN}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(Math.max(1000, Math.min(10000, (env.DEADLINE ?? Infinity) - 1500 - Date.now()))),
      body: JSON.stringify({ messaging_product: "whatsapp", to: contact.phone, ...payload }),
    });
    d = await r.json().catch(() => ({})); ok = r.ok;
    if (r.status === 401) d = { error: { message: "the key from Meta has ended, so a new one is needed" } }; // Meta only says "Authentication Error"
  } catch (e) { d = { error: { message: e.name === "TimeoutError" ? "no answer in time, so it may have been delivered: check the chat on your phone before sending it again" : String(e.message || e) } }; }
  await done(ok ? "sent" : "failed", d.messages?.[0]?.id ?? null);
  if (ok && tpl?.body) // the chat must show what the parent really received, not the Settings text
    await env.DB.prepare("UPDATE messages SET body=? WHERE id=?").bind(tpl.body.replaceAll("{{1}}", () => child), id).run();
  if (ok) await env.DB.prepare("UPDATE contacts SET last_out_at=datetime('now') WHERE id=?").bind(contact.id).run();
  else {
    await env.DB.prepare("UPDATE contacts SET needs_attention=1 WHERE id=?").bind(contact.id).run();
    await logEvent(env, contact.id, "send_failed", { error: d.error?.message });
  }
  return ok ? { id, status: "sent" } : { id, status: "failed", reason: "WhatsApp did not accept it: " + (d.error?.message || "unknown reason") + ". It is waiting in the Outbox." };
}

const wordsOf = (m) => m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? m[m.type]?.caption;
const parts = (m) => { const w = wordsOf(m); return w?.trim() ? { text: w } : { text: `[${m.type} message]`, media: true }; };

// Meta webhook: GET = verification handshake, POST = events.
// messages = from parents/friends, echoes = what the owner typed on the phone app.
// Old chat history and phone contacts that Meta may share after connecting are ignored on purpose: never stored.
export async function parseWhatsAppWebhook(req, env) {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const ok = !!env.WA_VERIFY_TOKEN && url.searchParams.get("hub.verify_token") === env.WA_VERIFY_TOKEN;
    return { response: new Response(ok ? url.searchParams.get("hub.challenge") : "forbidden", { status: ok ? 200 : 403 }) };
  }
  // Locked until WhatsApp is connected: without the app secret we can't tell real Meta calls from fakes.
  if (!env.WA_APP_SECRET) return { response: new Response("whatsapp not configured", { status: 503 }) };
  const raw = await req.arrayBuffer();
  const sig = (req.headers.get("x-hub-signature-256") || "").match(/^sha256=([0-9a-f]{64})$/)?.[1];
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.WA_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  if (!sig || !(await crypto.subtle.verify("HMAC", key, Uint8Array.from(sig.match(/../g), (h) => parseInt(h, 16)), raw)))
    return { response: new Response("bad signature", { status: 401 }) };
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { return { response: new Response("bad json", { status: 400 }) }; }

  const out = { messages: [], echoes: [], failed: [], notes: [] };
  for (const e of payload.entry ?? []) for (const c of e.changes ?? []) {
    const v = c.value ?? {}, num = v.metadata?.phone_number_id;
    if (num && num !== env.WA_PHONE_ID) continue; // another number on the same Meta app
    if (c.field === "messages") {
      for (const m of v.messages ?? []) {
        if (["reaction", "system"].includes(m.type)) continue;
        // Someone who hides their number can't be checked against the never-read list: not read, not saved, only a notice for you.
        if (!m.from) { out.notes.push({ type: "sender_without_number" }); continue; }
        const name = v.contacts?.find((p) => p.wa_id === m.from)?.profile?.name;
        out.messages.push({ phone: "+" + m.from, name, ...parts(m), wa_id: m.id, at: +m.timestamp || 0 });
      }
      for (const s of v.statuses ?? []) if (s.status === "failed") out.failed.push({ wa_id: s.id, error: s.errors?.[0]?.title });
    } else if (c.field === "smb_message_echoes") {
      for (const m of v.message_echoes ?? [])
        if (m.to && !["reaction", "revoke", "edit"].includes(m.type)) out.echoes.push({ phone: "+" + m.to, text: parts(m).text, wa_id: m.id });
    } else if (c.field === "account_update") out.notes.push({ type: "whatsapp_account", event: v.event });
  }
  return out;
}
