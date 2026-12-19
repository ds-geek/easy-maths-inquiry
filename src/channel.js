// Outbound delivery.
// CHANNEL=auto (default): uses WhatsApp Cloud API once WA_TOKEN + WA_PHONE_ID secrets exist, else manual Outbox.
// Meta only allows free-form text within 24h of the parent's last message. Outside that window a follow-up
// is sent as your approved template (WA_FOLLOWUP_TEMPLATE); anything else falls back to the Outbox.
import { logEvent, within24h } from "./util.js";

export const channelOf = (env) =>
  env.CHANNEL === "manual" ? "manual" : env.WA_TOKEN && env.WA_PHONE_ID ? "whatsapp" : "manual";

export async function deliver(env, contact, body, author) {
  const { meta } = await env.DB.prepare(
    "INSERT INTO messages (contact_id, direction, author, body, status) VALUES (?,?,?,?,'queued')")
    .bind(contact.id, "out", author, body).run();
  const id = meta.last_row_id;
  if (channelOf(env) !== "whatsapp") return { id, status: "queued" };
  let payload;
  if (within24h(contact.last_in_at)) payload = { type: "text", text: { body } };
  else if (author === "auto" && env.WA_FOLLOWUP_TEMPLATE)
    payload = { type: "template", template: { name: env.WA_FOLLOWUP_TEMPLATE, language: { code: env.WA_TEMPLATE_LANG || "en" },
      components: [{ type: "body", parameters: [{ type: "text", text: contact.child_name || "your child" }] }] } };
  else { // Meta would reject it: leave it in the Outbox for you to send from your phone
    await logEvent(env, contact.id, "outside_24h_window", { message_id: id });
    return { id, status: "queued" };
  }
  const r = await fetch(`https://graph.facebook.com/v21.0/${env.WA_PHONE_ID}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.WA_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: contact.phone, ...payload }),
  });
  const d = await r.json().catch(() => ({}));
  const status = r.ok ? "sent" : "failed";
  await env.DB.prepare("UPDATE messages SET status=?, wa_id=? WHERE id=?").bind(status, d.messages?.[0]?.id ?? null, id).run();
  if (r.ok) await env.DB.prepare("UPDATE contacts SET last_out_at=datetime('now') WHERE id=?").bind(contact.id).run();
  else await logEvent(env, contact.id, "send_failed", { error: d.error?.message });
  return { id, status };
}

// Meta webhook: GET = verification handshake, POST = incoming messages → [{phone, name, text, wa_id}]
export async function parseWhatsAppWebhook(req, env) {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.verify_token") === env.WA_VERIFY_TOKEN;
    return { response: new Response(ok ? url.searchParams.get("hub.challenge") : "forbidden", { status: ok ? 200 : 403 }) };
  }
  // Locked until WhatsApp is connected: without the app secret we can't tell real Meta calls from fakes.
  if (!env.WA_APP_SECRET) return { response: new Response("whatsapp not configured", { status: 503 }) };
  const raw = await req.text();
  {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.WA_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (req.headers.get("x-hub-signature-256") !== `sha256=${sig}`) return { response: new Response("bad signature", { status: 401 }) };
  }
  const out = [];
  for (const e of JSON.parse(raw).entry ?? []) for (const c of e.changes ?? []) {
    const v = c.value ?? {};
    for (const m of v.messages ?? []) {
      const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type} message]`;
      const name = v.contacts?.find((x) => x.wa_id === m.from)?.profile?.name;
      out.push({ phone: m.from, name, text, wa_id: m.id });
    }
  }
  return { messages: out };
}
