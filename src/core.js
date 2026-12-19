// Brain: inbound → classify → agent reply → log sales; plus automatic follow-ups.
import { classify, agentReply } from "./llm.js";
import { deliver } from "./channel.js";
import { settings, logEvent, normPhone, addDays } from "./util.js";

const STAGES = ["new", "interested", "demo", "joined", "lost"];

export async function upsertContact(env, phone, name) {
  phone = normPhone(phone);
  await env.DB.prepare("INSERT INTO contacts (phone, name) VALUES (?,?) ON CONFLICT(phone) DO UPDATE SET name=COALESCE(contacts.name, excluded.name)")
    .bind(phone, name ?? null).run();
  return env.DB.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first();
}

export async function handleInbound(env, msg) {
  try { return await inbound(env, msg); }
  catch (e) { // never lose a message: flag it for the owner instead
    const c = await upsertContact(env, msg.phone, msg.name);
    await env.DB.prepare("UPDATE contacts SET needs_attention=1 WHERE id=?").bind(c.id).run();
    await logEvent(env, c.id, "error", { error: String(e.message || e).slice(0, 300) });
    return { error: String(e.message || e) };
  }
}

async function inbound(env, { phone, name, text, wa_id }) {
  let c = await upsertContact(env, phone, name);
  if (wa_id && await env.DB.prepare("SELECT 1 FROM messages WHERE wa_id=?").bind(wa_id).first()) return { duplicate: true };
  await env.DB.prepare("INSERT INTO messages (contact_id, direction, author, body, status, wa_id) VALUES (?,'in','parent',?,'received',?)")
    .bind(c.id, text, wa_id ?? null).run();
  // A reply from the parent resets the follow-up clock.
  const s = await settings(env);
  await env.DB.prepare("UPDATE contacts SET last_in_at=datetime('now'), next_followup_at=? WHERE id=?")
    .bind(addDays(+s.followup_days || 2), c.id).run();
  c.last_in_at = new Date().toISOString().slice(0, 19).replace("T", " ");

  if (c.kind === "unknown") {
    const r = await classify(env, text, c.name);
    await env.DB.prepare("UPDATE contacts SET kind=? WHERE id=?").bind(r.kind, c.id).run();
    await logEvent(env, c.id, "classified", r);
    c.kind = r.kind;
  }
  if (c.kind === "personal") {
    await env.DB.prepare("UPDATE contacts SET needs_attention=1 WHERE id=?").bind(c.id).run();
    return { kind: "personal", replied: false };
  }

  if (s.bot_enabled !== "1" || c.bot_paused) {
    await env.DB.prepare("UPDATE contacts SET needs_attention=1 WHERE id=?").bind(c.id).run();
    return { kind: "business", replied: false, reason: s.bot_enabled !== "1" ? "bot disabled" : "chat paused" };
  }
  return { kind: "business", ...(await respond(env, c, s)) };
}

export async function respond(env, c, s) {
  const { results: history } = await env.DB.prepare(
    "SELECT direction, body FROM (SELECT * FROM messages WHERE contact_id=? ORDER BY id DESC LIMIT 20) ORDER BY id").bind(c.id).all();
  const a = await agentReply(env, { knowledge: s.knowledge, contact: c, history, className: env.CLASS_NAME });

  const upd = {};
  for (const k of ["child_name", "class", "joining_date"]) if (a[k] && a[k] !== c[k]) upd[k] = String(a[k]);
  if (a.stage && STAGES.includes(a.stage) && a.stage !== c.stage) {
    upd.stage = a.stage;
    await logEvent(env, c.id, "stage", { from: c.stage, to: a.stage, by: "agent" });
  }
  if (a.summary) upd.summary = a.summary;
  if (a.handoff) { upd.bot_paused = 1; upd.needs_attention = 1; await logEvent(env, c.id, "handoff", { reason: a.summary }); }
  if (Object.keys(upd).length)
    await env.DB.prepare(`UPDATE contacts SET ${Object.keys(upd).map((k) => `${k}=?`).join(",")} WHERE id=?`)
      .bind(...Object.values(upd), c.id).run();

  const sent = a.reply ? await deliver(env, c, a.reply, "agent") : null;
  return { replied: !!sent, reply: a.reply, handoff: !!a.handoff, updates: upd };
}

const FOLLOWUP = (c, text) => text
  .replaceAll("{name}", c.name ? " " + c.name : "")
  .replaceAll("{child}", c.child_name ? ` about ${c.child_name}'s admission` : "");

// Cron: follow up business leads that went quiet.
export async function runFollowups(env) {
  const s = await settings(env);
  if (s.bot_enabled !== "1" || s.auto_followups !== "1") return 0;
  const { results } = await env.DB.prepare(
    `SELECT * FROM contacts WHERE kind='business' AND stage IN ('new','interested','demo') AND bot_paused=0
     AND next_followup_at <= datetime('now') AND followups_sent < ?`).bind(+s.max_followups).all();
  for (const c of results) {
    await deliver(env, c, FOLLOWUP(c, s.followup_text), "auto");
    await env.DB.prepare("UPDATE contacts SET followups_sent=followups_sent+1, next_followup_at=? WHERE id=?")
      .bind(addDays(+s.followup_days), c.id).run();
    await logEvent(env, c.id, "followup", { n: c.followups_sent + 1 });
  }
  return results.length;
}
