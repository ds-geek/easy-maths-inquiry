// Easy Maths inquiry assistant — Cloudflare Worker + D1 (free tier). No Meta API:
// messages are queued; you send them yourself (copy, or open WhatsApp pre-filled), whenever you want.
const T = {
  welcome: (i, c) =>
    `Namaste! Thank you for your inquiry at ${c} for ${i.child_name} (Class ${i.class}). ` +
    `We'd love to have ${i.child_name} with us. Reply here for timings, fees or a free demo class.`,
  followup: (i, c) =>
    `Hello! Following up from ${c} about ${i.child_name}'s admission (Class ${i.class}). ` +
    `Have you decided? Please share when ${i.child_name} would like to join, or reply with any questions.`,
  joining: (i, c) =>
    `Welcome to ${c}! ${i.child_name}'s joining date is confirmed for ${i.joining_date}. See you in class!`,
};

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
const normPhone = (p) => { const d = String(p).replace(/\D/g, ""); return d.length === 10 ? "91" + d : d; };
const waLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
const addDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 19).replace("T", " ");

const queue = (env, inq, kind) =>
  env.DB.prepare("INSERT INTO messages (inquiry_id, kind, body) VALUES (?,?,?)").bind(inq.id, kind, T[kind](inq, env.CLASS_NAME)).run();

// Queue a follow-up for every inquiry that is due and has no unsent follow-up waiting.
async function queueDue(env) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM inquiries i WHERE status IN ('new','followup') AND next_followup_at <= datetime('now')
     AND followups_sent < ? AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.inquiry_id=i.id AND m.sent=0 AND m.kind='followup')`)
    .bind(+env.MAX_FOLLOWUPS).all();
  for (const inq of results) await queue(env, inq, "followup");
  return results.length;
}

async function getQueue(env) {
  await queueDue(env);
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.kind, m.body, i.child_name, i.class, i.phone FROM messages m JOIN inquiries i ON i.id=m.inquiry_id
     WHERE m.sent=0 AND i.status != 'not_interested' ORDER BY m.id`).all();
  return results.map((r) => ({ ...r, wa_link: waLink(r.phone, r.body) }));
}

async function api(req, env, url) {
  if (env.ADMIN_PIN && req.headers.get("x-pin") !== env.ADMIN_PIN) return json({ error: "bad pin" }, 401);
  const p = url.pathname;
  let m;

  if (p === "/api/queue" && req.method === "GET") return json(await getQueue(env));

  // Mark a queued message as sent (done) or skip it.
  if ((m = p.match(/^\/api\/messages\/(\d+)\/(done|skip)$/)) && req.method === "POST") {
    const msg = await env.DB.prepare("SELECT * FROM messages WHERE id=?").bind(m[1]).first();
    if (!msg) return json({ error: "not found" }, 404);
    if (m[2] === "skip") await env.DB.prepare("DELETE FROM messages WHERE id=?").bind(msg.id).run();
    else await env.DB.prepare("UPDATE messages SET sent=1 WHERE id=?").bind(msg.id).run();
    if (msg.kind === "followup") // count it either way so the next one is scheduled later
      await env.DB.prepare(
        `UPDATE inquiries SET status=CASE WHEN status='new' THEN 'followup' ELSE status END,
         followups_sent=followups_sent+?, next_followup_at=? WHERE id=?`)
        .bind(m[2] === "done" ? 1 : 0, addDays(+env.FOLLOWUP_DAYS), msg.inquiry_id).run();
    return json({ ok: true });
  }

  if (p === "/api/inquiries" && req.method === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM inquiries ORDER BY id DESC LIMIT 200").all();
    return json(results);
  }
  if (p === "/api/inquiries" && req.method === "POST") {
    const b = await req.json();
    if (!b.child_name || !b.class || !b.phone) return json({ error: "child_name, class, phone required" }, 400);
    const inq = await env.DB.prepare(
      "INSERT INTO inquiries (child_name, class, phone, next_followup_at) VALUES (?,?,?,?) RETURNING *")
      .bind(b.child_name.trim(), String(b.class).trim(), normPhone(b.phone), addDays(+env.FOLLOWUP_DAYS)).first();
    await queue(env, inq, "welcome");
    return json(inq, 201);
  }
  if ((m = p.match(/^\/api\/inquiries\/(\d+)$/)) && req.method === "PATCH") {
    const b = await req.json();
    const inq = await env.DB.prepare(
      `UPDATE inquiries SET status=COALESCE(?,status), joining_date=COALESCE(?,joining_date), notes=COALESCE(?,notes),
       next_followup_at=CASE WHEN ? IN ('joined','not_interested') THEN NULL ELSE next_followup_at END
       WHERE id=? RETURNING *`).bind(b.status ?? null, b.joining_date ?? null, b.notes ?? null, b.status ?? null, m[1]).first();
    if (!inq) return json({ error: "not found" }, 404);
    if (b.status === "joined" || b.status === "not_interested") // drop pending follow-ups
      await env.DB.prepare("DELETE FROM messages WHERE inquiry_id=? AND sent=0 AND kind='followup'").bind(inq.id).run();
    if (b.status === "joined" && inq.joining_date) await queue(env, inq, "joining");
    return json(inq);
  }
  if ((m = p.match(/^\/api\/inquiries\/(\d+)\/followup$/)) && req.method === "POST") { // trigger one any time
    const inq = await env.DB.prepare("SELECT * FROM inquiries WHERE id=?").bind(m[1]).first();
    if (!inq) return json({ error: "not found" }, 404);
    await queue(env, inq, "followup");
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}

// Daily: queue due follow-ups and ping your phone (free ntfy.sh push) if anything is waiting.
async function daily(env) {
  const n = (await getQueue(env)).length;
  if (n && env.NTFY_TOPIC)
    await fetch(`https://ntfy.sh/${env.NTFY_TOPIC}`, {
      method: "POST",
      headers: { title: `${env.CLASS_NAME}: ${n} message(s) to send`, ...(env.APP_URL && { click: env.APP_URL }) },
      body: "Open the app → Due now → tap through.",
    });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return api(req, env, url);
    return env.ASSETS.fetch(req);
  },
  async scheduled(_e, env, ctx) { ctx.waitUntil(daily(env)); },
};
