// Brain: inbound → classify → agent reply → log sales; plus automatic follow-ups.
import { classify, agentReply } from "./llm.js";
import { deliver } from "./channel.js";
import { settings, logEvent, normPhone, addDays, isIgnored, followupDays, maxFollowups } from "./util.js";

export const STAGES = ["new", "interested", "demo", "joined", "lost"];
export const PRIVATE = "[personal message: text not saved]";
const GREETING = /^[^\p{L}\p{N}]*(hi+|hey+|hello+|namaste|good (morning|afternoon|evening)|ok(ay)?|thanks?|thank you)[^\p{L}\p{N}]*$/iu;
const BUSINESS = /\b(fees?|charges?|class(es)?|maths?|batch(es)?|timings?|admissions?|regist(er|ration)|demo|tuitions?|tution|coaching|join(ing)?|enrol+|syllabus|cbse|icse|seats?|waitlist)\b|फीस|क्लास|गणित|कक्षा|एडमिशन|ट्यूशन/i;
export const WELCOME = "Namaste! This is Easy Maths by Sonia Vij. Are you asking about maths classes? If yes, please share your child's name and class.";
const BURST_MS = 4000; // people send several short messages in a row: wait, then answer them together
const STOP = /^[^\p{L}\p{N}]*(please |कृपया )?(stop|unsubscribe|(stop|no more|(do not|don['’]?t)( send)?( me)?( any)?( more)?) (messages?|messaging|msgs?)( me)?|बंद करो|बंद करें)[^\p{L}\p{N}]*$/iu;
const MAX_PER_PERSON = 30, MAX_PER_DAY = 300; // messages the AI reads in 24 hours, so nobody can run up the bill

const kindSetByAdmin = (env, id) =>
  env.DB.prepare("SELECT 1 FROM events WHERE contact_id=? AND type='edit' AND data LIKE '%\"kind\"%'").bind(id).first();
const flag = (env, id) => env.DB.prepare("UPDATE contacts SET needs_attention=1 WHERE id=?").bind(id).run();
const contactById = (env, id) => env.DB.prepare("SELECT * FROM contacts WHERE id=?").bind(id).first();
// A new draft or your own reply replaces older unsent bot drafts, so nobody gets two answers.
export const dropDrafts = (env, id) =>
  env.DB.prepare("DELETE FROM messages WHERE contact_id=? AND direction='out' AND author IN ('agent','auto') AND status='queued'").bind(id).run();
// Personal chat: remove everything that says what it was about, on both sides and in the history.
export const forgetTexts = (env, id) => env.DB.batch([
  env.DB.prepare("DELETE FROM messages WHERE contact_id=? AND direction='out' AND author IN ('agent','auto') AND status!='sent'").bind(id),
  env.DB.prepare("UPDATE messages SET body=? WHERE contact_id=? AND status IN ('received','sent')").bind(PRIVATE, id),
  env.DB.prepare(`DELETE FROM events WHERE contact_id=? AND (type IN ('handoff','error') OR (type='edit' AND data NOT LIKE '%"kind"%'))`).bind(id),
  env.DB.prepare("UPDATE contacts SET summary=NULL, child_name=NULL, class=NULL, joining_date=NULL WHERE id=?").bind(id)]);
// Amounts, percentages, clock times, long numbers and links must come from "What the bot knows"; anything else waits for you.
const digits = (t) => t.replace(/[०-९]/g, (d) => "०१२३४५६७८९".indexOf(d)).replace(/(\d),(?=\d)/g, "$1");
export const unsure = (reply, facts) => {
  const known = new Set(digits(facts).match(/\d+/g)), r = digits(reply), year = new Date().getFullYear();
  const money = [...r.matchAll(/(?:₹|\brs\.?|\binr)\s*(\d+)|(\d+)\s*(?:₹|\/-|%|rs\b|rupees|percent|रु)/gi)].map((m) => m[1] ?? m[2]);
  const numbers = (r.match(/\d{3,}|\d{1,2}(?=(:\d\d)?\s*(am|pm|baje|बजे))/gi) ?? []).filter((n) => +n !== year && +n !== year + 1);
  const links = reply.match(/https?:\/\/\S+|www\.\S+|\bwa\.me\S*|[\w.-]+@[\w.-]+/gi) || [];
  return [...money, ...numbers].some((n) => !known.has(n)) || links.some((l) => !facts.includes(l.replace(/[.,)]+$/, "")));
};

export async function upsertContact(env, phone, name) {
  phone = normPhone(phone);
  await env.DB.prepare("INSERT INTO contacts (phone, name) VALUES (?,?) ON CONFLICT(phone) DO UPDATE SET name=COALESCE(contacts.name, excluded.name)")
    .bind(phone, name || null).run();
  return env.DB.prepare("SELECT * FROM contacts WHERE phone=?").bind(phone).first();
}

export async function handleInbound(env, msg) {
  try { return await inbound(env, msg); }
  catch (e) { // never lose a message: flag it for the owner instead
    const c = await env.DB.prepare("SELECT id, kind FROM contacts WHERE phone=?").bind(normPhone(msg.phone)).first(); // never re-create someone you just deleted
    if (c) await flag(env, c.id);
    if (c?.kind === "personal") await forgetTexts(env, c.id);
    await logEvent(env, c?.id ?? null, "error", { error: String(e.message || e).slice(0, 300) });
    return { error: String(e.message || e) };
  }
}

// test = true (Test tab): replies always wait in the Outbox, even when automatic sending is on.
// media = true: a voice note, photo or file without words. The bot can't understand those.
// at = when they sent it (seconds). Meta sometimes delivers late.
async function inbound(env, { phone, name, text, wa_id, media, test, knowledge, at }) {
  const s = await settings(env);
  if (test) { s.bot_enabled = "1"; if (knowledge?.trim()) s.knowledge = knowledge; } // try new facts before saving them
  if (isIgnored(s, phone)) return { kind: "ignored", replied: false, reason: "on your never-read list: nothing saved, nothing sent to AI" };
  let c = await upsertContact(env, phone, name);

  const looksBusiness = !media && BUSINESS.test(text);
  const yours = c.kind !== "business" && !!c.bot_paused; // you wrote to this person first: the bot stays out
  const recheck = c.kind === "personal" && looksBusiness && !(await kindSetByAdmin(env, c.id));
  const keepPrivate = yours || (c.kind === "personal" && !recheck);
  const { meta } = await env.DB.prepare("INSERT INTO messages (contact_id, direction, author, body, status, wa_id) VALUES (?,'in','parent',?,'received',?) ON CONFLICT(wa_id) DO NOTHING")
    .bind(c.id, keepPrivate ? PRIVATE : text, wa_id ?? null).run();
  if (!meta.changes) return { duplicate: true }; // Meta sometimes delivers the same message twice
  const msgId = meta.last_row_id;
  // A reply from the parent resets the follow-up clock.
  await env.DB.prepare("UPDATE contacts SET last_in_at=MAX(COALESCE(last_in_at,''), datetime(?,'unixepoch')), next_followup_at=? WHERE id=?")
    .bind(at || Math.floor(Date.now() / 1000), addDays(followupDays(s)), c.id).run();

  if (yours) return { kind: "unknown", replied: false, reason: "you are handling this chat" };
  if (keepPrivate) return { kind: "personal", replied: false, reason: "personal chat: left alone" };
  if (at && Date.now() / 1000 - at > 1800) { await flag(env, c.id); return { kind: c.kind, replied: false, reason: "arrived more than 30 minutes late: please check it yourself" }; }
  if (media) { await flag(env, c.id); return { kind: c.kind, replied: false, reason: "voice note, photo or file: please check it on your phone" }; }

  if (!test) {
    await new Promise((r) => setTimeout(r, BURST_MS));
    const newer = await env.DB.prepare("SELECT 1 FROM messages WHERE contact_id=? AND direction='in' AND id>? AND body NOT LIKE '[% message]' AND body<>?").bind(c.id, msgId, PRIVATE).first();
    if (newer) return { kind: c.kind, replied: false, reason: "answered together with their next message" };
    c = await contactById(env, c.id); // you may have replied or paused the bot meanwhile
    if (!c) return { replied: false, reason: "deleted" };
    const pending = (await env.DB.prepare(
      `SELECT body FROM messages WHERE contact_id=?1 AND direction='in' AND body<>?2 AND body NOT LIKE '[% message]' AND created_at>=datetime('now','-10 minutes')
       AND id>COALESCE((SELECT MAX(id) FROM messages WHERE contact_id=?1 AND direction='out' AND status='sent'),0) ORDER BY id`).bind(c.id, PRIVATE).all()).results;
    if (pending.length) text = pending.map((m) => m.body).join("\n");
    if (c.kind === "personal" && !recheck) { await forgetTexts(env, c.id); return { kind: "personal", replied: false, reason: "personal chat: left alone" }; }
    if (c.kind === "unknown" && c.bot_paused) return { kind: "unknown", replied: false, reason: "you are handling this chat" };
    const used = await env.DB.prepare(`SELECT COALESCE(SUM(contact_id=?1),0) mine, COUNT(*) total FROM messages
      WHERE created_at>=datetime('now','-1 day') AND direction='in' AND body<>?2`).bind(c.id, PRIVATE).first();
    if (used.mine > MAX_PER_PERSON || used.total > MAX_PER_DAY) {
      await flag(env, c.id);
      if (used.mine === MAX_PER_PERSON + 1 || used.total === MAX_PER_DAY + 1) await logEvent(env, c.id, "daily_limit", { who: used.total > MAX_PER_DAY ? "everyone" : "this person" });
      return { kind: c.kind, replied: false, reason: "daily limit reached: please answer this one yourself" };
    }
  }
  if (STOP.test(text)) { // promised on the privacy page: no more follow-ups
    await env.DB.prepare("UPDATE contacts SET bot_paused=1, needs_attention=1 WHERE id=?").bind(c.id).run();
    await dropDrafts(env, c.id);
    await logEvent(env, c.id, "asked_to_stop");
    return { kind: c.kind, replied: false, reason: "they asked for no more messages" };
  }

  if (c.kind === "unknown" && GREETING.test(text)) { // could be a friend: draft only, no AI used
    await flag(env, c.id);
    const already = await env.DB.prepare("SELECT 1 FROM messages WHERE contact_id=? AND direction='out' AND status!='discarded'").bind(c.id).first();
    if (s.bot_enabled === "1" && !already) await deliver(env, c, WELCOME, "agent", true);
    return { kind: "unknown", replied: false, reason: "This is only a greeting, so the bot writes a short welcome and waits for your OK.", ...(test ? { reply: WELCOME, would_wait: true } : {}) };
  }

  let hold = false;
  if (c.kind === "unknown" || recheck) {
    const asked = !!(await env.DB.prepare("SELECT 1 FROM messages WHERE contact_id=? AND direction='out' AND status='sent' AND body=?").bind(c.id, WELCOME).first());
    const r = await classify(env, text, c.name, asked);
    await logEvent(env, c.id, "classified", r);
    if (r.kind === "personal" && r.confidence < 0.8 && !recheck) { // don't guess either way
      await flag(env, c.id);
      return { kind: "unknown", replied: false, reason: "The bot is not sure whether this is a parent, so it asks you to check." };
    }
    if (r.kind === "personal") {
      await env.DB.prepare("UPDATE contacts SET kind='personal' WHERE id=?").bind(c.id).run();
      await forgetTexts(env, c.id);
      if (!recheck) await flag(env, c.id); // once, so you can correct it if it was a parent
      return { kind: "personal", replied: false, reason: "This looks personal, so the bot stays silent." };
    }
    // Unsure, or someone already known as personal: you approve the reply first.
    if (recheck || r.confidence < 0.8 || !(asked || BUSINESS.test(text))) { hold = true; await flag(env, c.id); }
    else { await env.DB.prepare("UPDATE contacts SET kind='business' WHERE id=?").bind(c.id).run(); c.kind = "business"; }
  }

  if (s.bot_enabled !== "1" || c.bot_paused) {
    await flag(env, c.id);
    return { kind: "business", replied: false, reason: s.bot_enabled !== "1" ? "bot disabled" : "chat paused" };
  }
  const r = await respond(env, c, s, { hold: hold || !!test, test });
  return { kind: "business", ...r, ...(test ? { would_wait: hold || !!(r.reply && unsure(r.reply, s.knowledge)) } : { held_for_approval: hold }) };
}

// You typed something on the phone app: the bot steps back from that chat until you tap Resume.
export async function handleEcho(env, { phone, text, wa_id }) {
  const s = await settings(env);
  if (isIgnored(s, phone)) return;
  if (wa_id && await env.DB.prepare("SELECT 1 FROM messages WHERE wa_id=?").bind(wa_id).first()) return;
  const c = await upsertContact(env, phone);
  const draft = await env.DB.prepare(
    "SELECT id, author, body FROM messages WHERE contact_id=? AND direction='out' AND status IN ('queued','failed') AND trim(body)=trim(?) ORDER BY id DESC LIMIT 1").bind(c.id, text).first();
  await env.DB.prepare("UPDATE contacts SET last_out_at=datetime('now'), needs_attention=0 WHERE id=?").bind(c.id).run();
  if (draft) { // you sent the bot's own draft from the Outbox: mark it sent, bot carries on
    await env.DB.prepare("UPDATE messages SET status='sent', wa_id=? WHERE id=?").bind(wa_id ?? null, draft.id).run();
    if (draft.author === "agent" && draft.body !== WELCOME && c.kind !== "business") await env.DB.prepare("UPDATE contacts SET kind='business' WHERE id=?").bind(c.id).run();
    return;
  }
  await dropDrafts(env, c.id);
  if (c.kind === "business")
    await env.DB.prepare("INSERT INTO messages (contact_id, direction, author, body, status, wa_id) VALUES (?,'out','admin',?,'sent',?) ON CONFLICT(wa_id) DO NOTHING").bind(c.id, text, wa_id ?? null).run();
  if (!c.bot_paused) {
    await env.DB.prepare("UPDATE contacts SET bot_paused=1 WHERE id=?").bind(c.id).run();
    await logEvent(env, c.id, "paused", { by: "you replied from your phone" });
  }
}

const field = (v) => {
  const t = typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, 200) : "";
  return /^(null|none|unknown|n\/a|not (given|provided|known))?$/i.test(t) ? null : t;
};

// byAdmin = you tapped "Let bot reply", so it may answer even in a paused chat.
export async function respond(env, c, s, { hold = false, byAdmin = false, test = false } = {}) {
  // Only what the parent really saw counts as history: unsent drafts are left out.
  const { results: history } = await env.DB.prepare(
    "SELECT id, direction, body, created_at >= datetime('now','-12 hours') AS recent FROM (SELECT * FROM messages WHERE contact_id=? AND body<>? AND status IN ('received','sent') ORDER BY id DESC LIMIT 20) ORDER BY id").bind(c.id, PRIVATE).all();
  if (!history.some((m) => m.direction === "in")) return { replied: false, error: "There is no message from them that the bot can answer." };
  if (!byAdmin && history.at(-1).direction === "out") { await flag(env, c.id); return { replied: false, reason: "already answered together with an earlier message" }; }
  if (!byAdmin && !hold) { // two bots answering each other would never stop
    const { n } = await env.DB.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND author='agent' AND status='sent' AND created_at>=datetime('now','-1 hour')").bind(c.id).first();
    if (n >= 12) {
      await env.DB.prepare("UPDATE contacts SET bot_paused=1, needs_attention=1 WHERE id=?").bind(c.id).run();
      return { replied: false, reason: "12 automatic replies in an hour: please take over" };
    }
  }
  const a = await agentReply(env, { knowledge: s.knowledge, contact: c, history, className: env.CLASS_NAME });
  let stage = c.stage;

  if (!byAdmin && !test) { // the AI takes a few seconds: check that nothing changed meanwhile
    const [now, cur, later] = await Promise.all([contactById(env, c.id), settings(env), env.DB.prepare(
      `SELECT 1 FROM messages WHERE contact_id=?1 AND id>?2 AND body<>?3 AND ((direction='in' AND body NOT LIKE '[% message]')
       OR (author='admin' AND status!='discarded') OR (direction='out' AND status IN ('sent','sending')))`).bind(c.id, history.at(-1).id, PRIVATE).first()]);
    if (!now || now.bot_paused || isIgnored(cur, "+" + c.phone) || (now.kind === "personal" && c.kind !== "personal")) return { replied: false, reason: "you took over this chat" };
    if (later) return { replied: false, reason: "answered together with their next message, or by you" };
    if (cur.bot_enabled !== "1") { await flag(env, c.id); return { replied: false, reason: "bot disabled" }; }
    if (cur.auto_send !== "1") hold = true; // you turned automatic sending off a moment ago
    stage = now.stage; // you may have moved the lead meanwhile
  }
  if (a.stage === "joined") { a.stage = null; a.handoff = true; } // only you can confirm that someone has joined
  const upd = {};
  for (const k of ["child_name", "class", "joining_date"]) { const v = field(a[k]); if (v && v !== c[k]) upd[k] = v; }
  // The bot only moves a lead forward or to "lost", so it can't undo a stage you chose. Someone lost may come back; only you can move someone out of "joined".
  if (["interested", "demo", "lost"].includes(a.stage) && a.stage !== stage && stage !== "joined" && (stage === "lost" || STAGES.indexOf(a.stage) > STAGES.indexOf(stage))) {
    upd.stage = a.stage;
    await logEvent(env, c.id, "stage", { from: stage, to: a.stage, by: "agent" });
  }
  if (field(a.summary)) upd.summary = String(a.summary).slice(0, 500);
  if (a.handoff === true || a.handoff === "true") {
    if (c.kind === "business" || (!hold && !byAdmin)) upd.bot_paused = 1; // pausing someone unknown would hide their next messages
    upd.needs_attention = 1;
    await logEvent(env, c.id, "handoff", { reason: upd.summary });
  }
  if (Object.keys(upd).length)
    await env.DB.prepare(`UPDATE contacts SET ${Object.keys(upd).map((k) => `${k}=?`).join(",")} WHERE id=?`)
      .bind(...Object.values(upd), c.id).run();

  const reply = typeof a.reply === "string" ? a.reply.trim().slice(0, 4000) : "";
  if (!reply) { await flag(env, c.id); return { replied: false, reason: "the AI gave no answer", updates: upd }; }
  await dropDrafts(env, c.id);
  if (!byAdmin && !hold && unsure(reply, s.knowledge)) { hold = true; await flag(env, c.id); }
  const sent = await deliver(env, c, reply, "agent", hold);
  return { replied: true, status: sent.status, reply, handoff: !!upd.bot_paused, updates: upd };
}

const FOLLOWUP = (c, text) => text
  .replaceAll("{name}", c.name ? " " + c.name : "")
  .replaceAll("{child}", c.child_name ? ` about ${c.child_name}'s admission` : "");

// Cron: follow up business leads that went quiet. Skipped while a draft is still waiting for you,
// or while the parent's last message has no answer yet.
export async function runFollowups(env) {
  const s = await settings(env);
  if (s.bot_enabled !== "1" || s.auto_followups !== "1" || !s.followup_text?.trim()) return 0;
  const { results } = await env.DB.prepare(
    `SELECT * FROM contacts c WHERE kind='business' AND stage IN ('new','interested','demo') AND bot_paused=0
     AND next_followup_at <= datetime('now') AND followups_sent < ?
     AND NOT EXISTS (SELECT 1 FROM messages WHERE contact_id=c.id AND direction='out' AND status IN ('queued','failed','sending'))
     AND COALESCE((SELECT direction FROM messages WHERE contact_id=c.id AND status IN ('received','sent') ORDER BY id DESC LIMIT 1),'out')='out'
     ORDER BY next_followup_at LIMIT 8`).bind(maxFollowups(s)).all();
  let n = 0;
  for (const c of results) {
    if (isIgnored(s, "+" + c.phone)) continue;
    try { // counted first, so a hiccup can never send the same nudge every hour
      await env.DB.prepare("UPDATE contacts SET followups_sent=followups_sent+1, next_followup_at=? WHERE id=?").bind(addDays(followupDays(s)), c.id).run();
      await deliver(env, c, FOLLOWUP(c, s.followup_text), "auto");
      await logEvent(env, c.id, "followup", { n: c.followups_sent + 1 });
      n++;
    } catch (e) { console.error(e); }
  }
  return n;
}
