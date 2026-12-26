// Connects the owner's own WhatsApp Business app number to Meta's Cloud API (Embedded Signup, no provider).
// The access token is encrypted with a key derived from WA_APP_SECRET before it is stored, and is never returned by any API.
import { json, logEvent, saveSetting, settings } from "./util.js";
import { GRAPH } from "./channel.js";

const appId = (env) => env.WA_APP_ID || "1195266996424063"; // public identifier, not a secret
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const aesKey = async (env) => crypto.subtle.importKey("raw",
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode("wa-token:" + env.WA_APP_SECRET)), "AES-GCM", false, ["encrypt", "decrypt"]);
async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), new TextEncoder().encode(text));
  return b64(iv) + "." + b64(new Uint8Array(ct));
}
async function open(env, sealed) {
  const [iv, ct] = sealed.split(".").map(unb64);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await aesKey(env), ct));
}

export const connection = (env) => env.DB.prepare("SELECT * FROM wa_connection WHERE id=1").first();

// WA_TOKEN holds the key for Meta's test number, which stops after a few hours. Every newly saved key is swapped once
// for one that lasts about 60 days. That one is stored encrypted, like the connected number's token, and is never returned by any API.
async function longKey(env) {
  const src = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.WA_TOKEN)))); // tells a new key from an old one
  const k = await env.DB.prepare("SELECT *, tried_at > datetime('now','-10 minutes') AS recent FROM wa_long_key WHERE id=1").first();
  if (k?.src === src && k.token_enc) return { token: await open(env, k.token_enc), until: k.expires_at };
  if (k?.src === src && (k.error !== "no answer" || k.recent)) return null; // Meta refused this key: only a new one helps
  const ask = (path, token) => fetch(`${GRAPH}/${path}`, { signal: AbortSignal.timeout(6000), headers: token ? { authorization: `Bearer ${token}` } : {} }).then((r) => r.json());
  let token = null, until = null, error = null;
  try {
    const t = await ask(`oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: appId(env), client_secret: env.WA_APP_SECRET, fb_exchange_token: env.WA_TOKEN })}`);
    const seen = t.access_token && await ask(`${env.WA_PHONE_ID}?fields=id`, t.access_token); // use it only if it really works
    if (seen?.id) { token = t.access_token; until = t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString().slice(0, 10) : null; }
    else error = String((seen || t).error?.message || "Meta refused it").replaceAll(env.WA_TOKEN, "…").slice(0, 200);
  } catch { error = "no answer"; }
  await env.DB.prepare("INSERT OR REPLACE INTO wa_long_key (id, src, token_enc, expires_at, error) VALUES (1,?,?,?,?)")
    .bind(src, token && await seal(env, token), until, error).run();
  if (error !== "no answer") await logEvent(env, null, "whatsapp_key", token ? { swapped: true, until } : { swapped: false, error });
  return token && { token, until };
}

// env plus the connected number, its token and the "Automatic sending" switch.
export async function withWa(env) {
  const [c, a] = await Promise.all([connection(env), env.DB.prepare("SELECT value FROM settings WHERE key='auto_send'").first()]);
  const out = { ...env, AUTO_SEND: a?.value ?? "0" };
  if (c) {
    out.WA_PHONE_ID = c.phone_id;
    out.WA_TOKEN = env.WA_APP_SECRET ? await open(env, c.token_enc).catch(() => undefined) : undefined;
  } else if (env.WA_TOKEN && env.WA_PHONE_ID && env.WA_APP_SECRET) {
    const k = await longKey(env).catch((e) => console.error(e)); // if the swap fails, the saved key is used as it is
    if (k) { out.WA_TOKEN = k.token; out.WA_KEY_UNTIL = k.until; }
  }
  return out;
}

async function graph(path, token, body) {
  const r = await fetch(`${GRAPH}/${path}`, { method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error?.message || "Meta error " + r.status);
  return d;
}

export async function connectApi(env, M, body) {
  if (M === "GET") {
    const c = await connection(env), s = await settings(env);
    return json({ app_id: appId(env), config_id: s.wa_config_id || "", has_secret: !!env.WA_APP_SECRET, auto_send: s.auto_send === "1",
      connected: c && { number: c.display_phone, since: c.connected_at, expires_at: c.expires_at, token_ok: !!env.WA_TOKEN } });
  }
  if (M === "DELETE") {
    const c = await connection(env); // stop Meta from sending new messages here
    if (c && env.WA_TOKEN) await fetch(`${GRAPH}/${c.waba_id}/subscribed_apps`, { method: "DELETE", signal: AbortSignal.timeout(8000), headers: { authorization: `Bearer ${env.WA_TOKEN}` } }).catch(() => {});
    await env.DB.prepare("DELETE FROM wa_connection").run();
    await saveSetting(env, "auto_send", "0");
    await logEvent(env, null, "whatsapp_disconnected");
    return json({ ok: true });
  }
  if (M !== "POST") return json({ error: "not found" }, 404);
  if (!env.WA_APP_SECRET) return json({ error: "WA_APP_SECRET is not saved in Cloudflare yet." }, 400);
  if (!body.code || !/^\d+$/.test(body.waba_id || "")) return json({ error: "Meta did not return the connection details. Please try again." }, 400);
  let step = "getting access";
  try {
    const r = await fetch(`${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: appId(env), client_secret: env.WA_APP_SECRET, code: body.code })}`);
    const t = await r.json().catch(() => ({}));
    if (!t.access_token) throw new Error(t.error?.message || "Meta error " + r.status);
    step = "finding your number";
    const nums = (await graph(`${body.waba_id}/phone_numbers?fields=id,display_phone_number,is_on_biz_app,platform_type`, t.access_token)).data ?? [];
    const n = nums.find((p) => p.id === body.phone_number_id) || nums.find((p) => p.is_on_biz_app) || (nums.length === 1 ? nums[0] : null);
    if (!n) throw new Error("no WhatsApp Business app number was found in that account");
    step = "turning on incoming messages";
    await graph(`${body.waba_id}/subscribed_apps`, t.access_token, {});
    step = "saving";
    const exp = t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString().slice(0, 10) : null;
    await env.DB.prepare("INSERT OR REPLACE INTO wa_connection (id, phone_id, waba_id, display_phone, token_enc, expires_at) VALUES (1,?,?,?,?,?)")
      .bind(n.id, body.waba_id, n.display_phone_number, await seal(env, t.access_token), exp).run();
    await saveSetting(env, "auto_send", "0"); // stays off until the owner has tested it
    await logEvent(env, null, "whatsapp_connected", { number: n.display_phone_number });
    // Meta asks for both syncs within 24h of connecting. What it sends back is ignored by the webhook.
    const sync = {};
    for (const type of ["smb_app_state_sync", "history"])
      sync[type] = await graph(`${n.id}/smb_app_data`, t.access_token, { messaging_product: "whatsapp", sync_type: type }).then(() => "ok", (e) => e.message);
    await logEvent(env, null, "whatsapp_sync", sync);
    return json({ ok: true, number: n.display_phone_number, shared_with_phone: !!n.is_on_biz_app, expires_at: exp, sync });
  } catch (e) {
    await logEvent(env, null, "whatsapp_connect_failed", { step, error: String(e.message).slice(0, 300) });
    return json({ error: `Stopped while ${step}: ${e.message}` }, 502);
  }
}
