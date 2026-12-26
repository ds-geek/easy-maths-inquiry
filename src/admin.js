// Admin API: monitor, pause/enable, take over chats, track sales.
import { json, settings, saveSetting, logEvent, waLink, addDays, validPhone, isIgnored, followupDays, badIgnoreLine } from "./util.js";
import { handleInbound, upsertContact, respond, forgetTexts, dropDrafts, STAGES, WELCOME, PRIVATE } from "./core.js";
import { deliver, push, channelOf } from "./channel.js";
import { connectApi, connection } from "./connect.js";
import { login, loggedIn } from "./auth.js";
import { templatesApi } from "./templates.js";

const EDITABLE = ["name", "kind", "stage", "child_name", "class", "joining_date", "fee_amount", "bot_paused", "needs_attention"];
const KINDS = ["unknown", "business", "personal"];
const SETTINGS = ["bot_enabled", "auto_followups", "followup_days", "max_followups", "knowledge", "followup_text", "auto_send", "ignore_numbers", "wa_config_id"];
const QUIET = ["knowledge", "followup_text", "ignore_numbers"]; // not copied into the activity log
const BAD_PHONE = "That phone number doesn't look right. Use 10 digits for India, or start with + and the country code.";
const bad = (error, status = 400) => json({ error }, status);
const whole = (v, min, max) => /^\d+$/.test(String(v).trim()) && +v >= min && +v <= max;

function badSetting(b) {
  if ("knowledge" in b && !String(b.knowledge).trim()) return "“What the bot knows” can't be empty: the bot would have no facts to answer from.";
  if ("followup_text" in b && !String(b.followup_text).trim()) return "The follow-up message can't be empty. To stop follow-ups, pause them on the Home page.";
  if ("followup_days" in b && !whole(b.followup_days, 1, 30)) return "Follow-up days must be a number from 1 to 30.";
  if ("max_followups" in b && !whole(b.max_followups, 0, 10)) return "Max follow-ups must be a number from 0 to 10.";
  for (const k of ["bot_enabled", "auto_followups", "auto_send"]) if (k in b && !["0", "1"].includes(String(b[k]))) return "Unknown value for " + k;
  if ("ignore_numbers" in b && badIgnoreLine(b.ignore_numbers)) return `Please check “${badIgnoreLine(b.ignore_numbers)}” in the Never read list: one number per line, 10 digits, or + and the country code.`;
  if ("wa_config_id" in b && !/^\d+$/.test(b.wa_config_id)) return "The configuration ID is numbers only.";
}

const eraseContact = (env, id) => env.DB.batch(["DELETE FROM messages WHERE contact_id=?", "DELETE FROM events WHERE contact_id=?", "DELETE FROM contacts WHERE id=?"]
  .map((sql) => env.DB.prepare(sql).bind(id)));
const TEST_PHONE = "+0000000000"; // "Try the bot": can never be a real number

export async function adminApi(req, env, path) {
  const M = req.method;
  if (path === "/api/login" && M === "POST") return login(req, env);
  if (!(await loggedIn(req, env))) return bad("Please log in", 401);
  const body = M === "GET" ? null : (await req.json().catch(() => null)) ?? {};
  let m;

  if (path === "/api/connect") return connectApi(env, M, body);
  if (path === "/api/templates") return templatesApi(env, M, body);
  if (path === "/api/stats" && M === "GET") {
    const q = (sql) => env.DB.prepare(sql).first();
    const stages = (await env.DB.prepare("SELECT stage, COUNT(*) n FROM contacts WHERE kind='business' GROUP BY stage").all()).results;
    const wa = await connection(env);
    return json({
      settings: await settings(env), channel: channelOf(env), stages,
      wa: !env.WA_TOKEN ? null : wa ? wa.display_phone : env.WA_PHONE_ID ? "Meta test number" : null, wa_until: wa?.expires_at ?? env.WA_KEY_UNTIL ?? null, wa_test: !wa,
      wa_broken: !!wa && !env.WA_TOKEN,
      wa_days_left: wa?.expires_at ? Math.floor((Date.parse(wa.expires_at) - Date.now()) / 864e5) : null,
      attention: (await q("SELECT COUNT(*) n FROM contacts WHERE needs_attention=1")).n,
      outbox: (await q("SELECT COUNT(*) n FROM messages WHERE status IN ('queued','failed')")).n,
      // "today" starts at midnight in India
      today: await q(`SELECT COALESCE(SUM(direction='in'),0) inbound, COALESCE(SUM(direction='out' AND status='sent'),0) outbound FROM messages
        WHERE created_at >= datetime(date('now','+330 minutes'),'-330 minutes')`),
      problems: (await env.DB.prepare(`SELECT e.type, e.data, e.created_at, e.contact_id, c.name, c.phone FROM events e LEFT JOIN contacts c ON c.id=e.contact_id
        WHERE e.type IN ('error','send_failed','whatsapp_connect_failed','daily_limit','sender_without_number','whatsapp_account') AND e.created_at >= datetime('now','-1 day')
        AND (c.id IS NULL OR e.created_at >= COALESCE(c.last_out_at,'')) ORDER BY e.id DESC LIMIT 3`).all()).results, // solved once you or the bot replied
      revenue: (await q("SELECT COALESCE(SUM(fee_amount),0) n FROM contacts WHERE stage='joined'")).n,
      joined_30d: (await q(`SELECT COUNT(DISTINCT contact_id) n FROM events WHERE type='stage' AND data LIKE '%"to":"joined"%' AND created_at >= date('now','-30 days')`)).n,
    });
  }
  if (path === "/api/settings" && M === "PUT") {
    const problem = badSetting(body);
    if (problem) return bad(problem);
    const kb = body.knowledge ?? (await settings(env)).knowledge;
    if (String(body.bot_enabled) === "1" && kb.includes("[FILL IN"))
      return bad("Fill in the [FILL IN] parts in Settings first, so the bot doesn't guess fees or timings.");
    if (String(body.auto_send) === "1" && !(env.WA_TOKEN && env.WA_PHONE_ID)) return bad("Connect WhatsApp first.");
    for (const [k, v] of Object.entries(body)) if (SETTINGS.includes(k)) {
      await saveSetting(env, k, v);
      if (!QUIET.includes(k)) await logEvent(env, null, "setting", { [k]: v });
    }
    return json(await settings(env));
  }
  if (path === "/api/contacts" && M === "GET") {
    const f = new URL(req.url).searchParams.get("filter");
    const where = { business: "kind='business'", personal: "kind='personal'", attention: "needs_attention=1", unknown: "kind='unknown'",
      unanswered: `(kind='business' OR (kind='unknown' AND bot_paused=0)) AND (SELECT direction FROM messages WHERE contact_id=c.id AND status IN ('received','sent') ORDER BY id DESC LIMIT 1)='in'` }[f] || "1=1";
    const { results } = await env.DB.prepare(
      `SELECT c.*, (SELECT body FROM messages WHERE contact_id=c.id AND status!='discarded' ORDER BY id DESC LIMIT 1) last_msg
       FROM contacts c WHERE ${where} ORDER BY MAX(COALESCE(last_in_at,created_at), COALESCE(last_out_at,created_at)) DESC LIMIT ${f === "business" ? 1000 : 300}`).all();
    return json(results);
  }
  if (path === "/api/contacts" && M === "POST") { // manual inquiry entry (walk-in / phone call)
    if (!validPhone(body.phone)) return bad(BAD_PHONE);
    const s = await settings(env);
    if (isIgnored(s, body.phone)) return bad("This number is on your “Never read” list. Remove it in Settings first.");
    const c = await upsertContact(env, body.phone, body.name?.trim());
    await env.DB.prepare("UPDATE contacts SET kind='business', child_name=COALESCE(?,child_name), class=COALESCE(?,class), next_followup_at=? WHERE id=?")
      .bind(body.child_name?.trim() || null, body.class?.trim() || null, addDays(followupDays(s)), c.id).run();
    await logEvent(env, c.id, "lead_added", { by: "admin" });
    if (body.welcome?.trim()) await deliver(env, c, body.welcome.trim().slice(0, 4000), "admin");
    return json({ id: c.id }, 201);
  }
  if ((m = path.match(/^\/api\/contacts\/(\d+)$/))) {
    const id = +m[1];
    if (M === "GET") {
      const contact = await env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(id).first();
      if (!contact) return bad("This chat no longer exists.", 404);
      const messages = (await env.DB.prepare("SELECT * FROM (SELECT * FROM messages WHERE contact_id=? AND status!='discarded' ORDER BY id DESC LIMIT 200) ORDER BY id").bind(id).all()).results;
      const events = (await env.DB.prepare("SELECT * FROM events WHERE contact_id=? ORDER BY id DESC LIMIT 100").bind(id).all()).results;
      await env.DB.prepare("UPDATE contacts SET needs_attention=0 WHERE id=?").bind(id).run();
      return json({ contact, messages, events });
    }
    if (M === "PATCH") {
      const old = await env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(id).first();
      const keys = Object.keys(body).filter((k) => EDITABLE.includes(k));
      if (!old || !keys.length) return bad("nothing to update");
      if ("kind" in body && !KINDS.includes(body.kind)) return bad("Unknown type");
      if ("stage" in body && !STAGES.includes(body.stage)) return bad("Unknown stage");
      if (body.fee_amount != null && !whole(body.fee_amount, 0, 1e7)) return bad("The fee must be a whole number in rupees.");
      for (const k of keys) if (typeof body[k] === "string") body[k] = body[k].trim().slice(0, 200) || null;
      for (const k of ["bot_paused", "needs_attention"]) if (k in body) body[k] = +body[k] ? 1 : 0;
      await env.DB.prepare(`UPDATE contacts SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`).bind(...keys.map((k) => body[k] ?? null), id).run();
      if (body.kind === "personal" && old.kind !== "personal") await forgetTexts(env, id); // personal texts are not kept
      const over = (s) => ["joined", "lost"].includes(s);
      if ((body.bot_paused === 0 && old.bot_paused) || (body.stage && over(old.stage) && !over(body.stage))) // don't nudge someone the moment you hand the chat back or reopen the lead
        await env.DB.prepare("UPDATE contacts SET next_followup_at=? WHERE id=?").bind(addDays(followupDays(await settings(env))), id).run();
      for (const k of keys) if (String(old[k] ?? "") !== String(body[k] ?? ""))
        await logEvent(env, id, k === "stage" ? "stage" : k === "fee_amount" ? "payment" : k === "bot_paused" ? (body[k] ? "paused" : "resumed") : "edit",
          k === "stage" ? { from: old.stage, to: body.stage, by: "admin" } : { [k]: body[k] });
      return json({ ok: true });
    }
    if (M === "DELETE") { // erase everything saved about this person; ignore = also never read them again
      const c = await env.DB.prepare("SELECT phone FROM contacts WHERE id=?").bind(id).first();
      if (!c) return bad("This chat no longer exists.", 404);
      if (body.ignore) await saveSetting(env, "ignore_numbers", `${(await settings(env)).ignore_numbers || ""}\n+${c.phone}`.trim());
      await eraseContact(env, id);
      return json({ ok: true });
    }
  }
  if ((m = path.match(/^\/api\/contacts\/(\d+)\/(send|agent)$/)) && M === "POST") {
    const c = await env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(+m[1]).first();
    if (!c) return bad("This chat no longer exists.", 404);
    if (m[2] === "agent") return json(await respond(env, c, await settings(env), { byAdmin: true })); // ask agent to reply now
    const text = String(body.text ?? "").trim();                                                      // you type the reply
    if (!text) return bad("Type a message first.");
    if (text.length > 4000) return bad("That message is too long for WhatsApp.");
    await dropDrafts(env, c.id); // your own answer replaces the bot's unsent one
    return json(await deliver(env, c, text, "admin"));
  }
  if (path === "/api/outbox" && M === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT m.*, c.phone, c.name, c.child_name, c.last_in_at,
       (SELECT body FROM messages WHERE contact_id=c.id AND direction='in' AND body<>? ORDER BY id DESC LIMIT 1) asked
       FROM messages m JOIN contacts c ON c.id=m.contact_id
       WHERE m.status IN ('queued','failed') OR (m.status='sending' AND m.created_at<datetime('now','-10 minutes')) ORDER BY m.id`).bind(PRIVATE).all();
    return json(results.map((r) => ({ ...r, wa_link: waLink(r.phone, r.body) })));
  }
  if ((m = path.match(/^\/api\/outbox\/(\d+)\/edit$/)) && M === "POST") { // change a waiting draft before it goes out
    const text = String(body.text ?? "").trim();
    if (!text || text.length > 4000) return bad(text ? "That message is too long for WhatsApp." : "The message can't be empty. To drop it, tap Don't send.");
    const r = await env.DB.prepare("UPDATE messages SET body=? WHERE id=? AND direction='out' AND status IN ('queued','failed')").bind(text, +m[1]).run();
    return r.meta.changes ? json({ ok: true }) : bad("This message was already handled.", 404);
  }
  if ((m = path.match(/^\/api\/outbox\/(\d+)\/(sent|discard|send)$/)) && M === "POST") {
    const msg = await env.DB.prepare("SELECT * FROM messages WHERE id=? AND direction='out' AND status IN ('queued','failed','sending')").bind(+m[1]).first();
    if (!msg) return bad("This message was already handled.", 404);
    if (m[2] === "discard") {
      await env.DB.prepare("DELETE FROM messages WHERE id=?").bind(msg.id).run();
      return json({ ok: true });
    }
    const c = await env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(msg.contact_id).first();
    if (m[2] === "send") { // approve a waiting draft: send it through WhatsApp now
      if (channelOf(env) !== "whatsapp") return bad("Automatic sending is off.");
      const r = await push(env, c, msg.id, msg.body, msg.author);
      if (r.status !== "sent") return json({ ...r, error: r.reason || "This message was already handled." });
    } else {
      await env.DB.prepare("UPDATE messages SET status='sent' WHERE id=?").bind(msg.id).run();
      await env.DB.prepare("UPDATE contacts SET last_out_at=datetime('now') WHERE id=?").bind(c.id).run();
    }
    // You approved the bot's answer about classes, so this is a parent (the welcome text only asks).
    if (msg.author === "agent" && msg.body !== WELCOME && c.kind !== "business") {
      await env.DB.prepare("UPDATE contacts SET kind='business' WHERE id=?").bind(c.id).run();
      await logEvent(env, c.id, "edit", { kind: "business", why: "you approved the bot's reply" });
    }
    return json({ ok: true });
  }
  if (path === "/api/simulate" && M === "POST") { // test without WhatsApp: pretend a message arrived
    if (!body.text?.trim()) return bad("Type a message first.");
    const c = await upsertContact(env, TEST_PHONE); // start clean, answer, then remove every trace
    await eraseContact(env, c.id);
    const r = await handleInbound(env, { phone: TEST_PHONE, text: body.text.trim(), test: true, knowledge: body.knowledge });
    await eraseContact(env, (await upsertContact(env, TEST_PHONE)).id);
    return json(r);
  }
  return bad("not found", 404);
}
