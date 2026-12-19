// Admin API: monitor, pause/enable, take over chats, track sales.
import { json, settings, logEvent, waLink, addDays } from "./util.js";
import { handleInbound, upsertContact, respond } from "./core.js";
import { deliver, channelOf } from "./channel.js";

const EDITABLE = ["name", "kind", "stage", "child_name", "class", "joining_date", "fee_amount", "bot_paused", "needs_attention"];

export async function adminApi(req, env, path) {
  if (!env.ADMIN_PIN || req.headers.get("x-pin") !== env.ADMIN_PIN) return json({ error: "bad pin" }, 401);
  const M = req.method, body = M === "GET" ? null : await req.json().catch(() => ({}));
  let m;

  if (path === "/api/stats" && M === "GET") {
    const q = (sql) => env.DB.prepare(sql).first();
    const stages = (await env.DB.prepare("SELECT stage, COUNT(*) n FROM contacts WHERE kind='business' GROUP BY stage").all()).results;
    return json({
      settings: await settings(env), channel: channelOf(env), stages,
      kinds: (await env.DB.prepare("SELECT kind, COUNT(*) n FROM contacts GROUP BY kind").all()).results,
      attention: (await q("SELECT COUNT(*) n FROM contacts WHERE needs_attention=1")).n,
      outbox: (await q("SELECT COUNT(*) n FROM messages WHERE status='queued'")).n,
      today: await q(`SELECT SUM(direction='in') inbound, SUM(direction='out') outbound FROM messages WHERE created_at >= date('now')`),
      revenue: (await q("SELECT COALESCE(SUM(fee_amount),0) n FROM contacts WHERE stage='joined'")).n,
      joined_30d: (await q(`SELECT COUNT(DISTINCT contact_id) n FROM events WHERE type='stage' AND data LIKE '%"to":"joined"%' AND created_at >= date('now','-30 days')`)).n,
    });
  }
  if (path === "/api/settings" && M === "PUT") {
    const kb = body.knowledge ?? (await settings(env)).knowledge;
    if (String(body.bot_enabled) === "1" && kb.includes("[FILL IN"))
      return json({ error: "Fill in the [FILL IN] parts in Settings first, so the bot doesn't guess fees or timings." }, 400);
    for (const [k, v] of Object.entries(body))
      if (["bot_enabled", "auto_followups", "followup_days", "max_followups", "knowledge", "followup_text"].includes(k)) {
        await env.DB.prepare("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(k, String(v)).run();
        if (!["knowledge", "followup_text"].includes(k)) await logEvent(env, null, "setting", { [k]: v });
      }
    return json(await settings(env));
  }
  if (path === "/api/contacts" && M === "GET") {
    const f = new URL(req.url).searchParams.get("filter");
    const where = { business: "kind='business'", personal: "kind='personal'", attention: "needs_attention=1", joined: "stage='joined'" }[f] || "1=1";
    const { results } = await env.DB.prepare(
      `SELECT c.*, (SELECT body FROM messages WHERE contact_id=c.id ORDER BY id DESC LIMIT 1) last_msg
       FROM contacts c WHERE ${where} ORDER BY COALESCE(last_in_at, created_at) DESC LIMIT 300`).all();
    return json(results);
  }
  if (path === "/api/contacts" && M === "POST") { // manual inquiry entry (walk-in / phone call)
    if (!body.phone) return json({ error: "phone required" }, 400);
    const c = await upsertContact(env, body.phone, body.name);
    await env.DB.prepare("UPDATE contacts SET kind='business', child_name=COALESCE(?,child_name), class=COALESCE(?,class), next_followup_at=? WHERE id=?")
      .bind(body.child_name || null, body.class || null, addDays(2), c.id).run();
    await logEvent(env, c.id, "lead_added", { by: "admin" });
    if (body.welcome) await deliver(env, c, body.welcome, "admin");
    return json({ id: c.id }, 201);
  }
  if ((m = path.match(/^\/api\/contacts\/(\d+)$/))) {
    const id = +m[1];
    if (M === "GET") {
      const contact = await env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(id).first();
      if (!contact) return json({ error: "not found" }, 404);
      const messages = (await env.DB.prepare("SELECT * FROM messages WHERE contact_id=? ORDER BY id").bind(id).all()).results;
      const events = (await env.DB.prepare("SELECT * FROM events WHERE contact_id=? ORDER BY id DESC").bind(id).all()).results;
      await env.DB.prepare("UPDATE contacts SET needs_attention=0 WHERE id=?").bind(id).run();
      return json({ contact, messages, events });
    }
    if (M === "PATCH") {
      const old = await env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(id).first();
      const keys = Object.keys(body).filter((k) => EDITABLE.includes(k));
      if (!old || !keys.length) return json({ error: "nothing to update" }, 400);
      await env.DB.prepare(`UPDATE contacts SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`).bind(...keys.map((k) => body[k]), id).run();
      for (const k of keys) if (String(old[k]) !== String(body[k]))
        await logEvent(env, id, k === "stage" ? "stage" : k === "fee_amount" ? "payment" : k === "bot_paused" ? (body[k] ? "paused" : "resumed") : "edit",
          k === "stage" ? { from: old.stage, to: body.stage, by: "admin" } : { [k]: body[k] });
      return json({ ok: true });
    }
  }
  if ((m = path.match(/^\/api\/contacts\/(\d+)\/(send|agent)$/)) && M === "POST") {
    const c = await env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(m[1]).first();
    if (!c) return json({ error: "not found" }, 404);
    if (m[2] === "send") return json(await deliver(env, c, body.text, "admin"));  // you type the reply
    return json(await respond(env, c, await settings(env)));                      // ask agent to reply now
  }
  if (path === "/api/outbox" && M === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT m.*, c.phone, c.name, c.child_name FROM messages m JOIN contacts c ON c.id=m.contact_id WHERE m.status IN ('queued','failed') ORDER BY m.id").all();
    return json(results.map((r) => ({ ...r, wa_link: waLink(r.phone, r.body) })));
  }
  if ((m = path.match(/^\/api\/outbox\/(\d+)\/(sent|discard)$/)) && M === "POST") {
    if (m[2] === "sent") await env.DB.prepare("UPDATE messages SET status='sent' WHERE id=?").bind(m[1]).run();
    else await env.DB.prepare("DELETE FROM messages WHERE id=? AND status!='sent'").bind(m[1]).run();
    return json({ ok: true });
  }
  if (path === "/api/simulate" && M === "POST") // test without WhatsApp: pretend a message arrived
    return json(await handleInbound(env, { phone: body.phone, name: body.name, text: body.text }));
  return json({ error: "not found" }, 404);
}
