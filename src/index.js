// Easy Maths inquiry assistant — Cloudflare Worker + D1 (free tier).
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

// Sends via WhatsApp Cloud API when WA_TOKEN/WA_PHONE_ID are set; otherwise queues for one-tap send.
// NOTE: Meta requires an approved *template* for business-initiated messages; adapt the payload once approved.
async function send(env, inq, kind) {
  const body = T[kind](inq, env.CLASS_NAME);
  let sent = 0;
  if (env.WA_TOKEN && env.WA_PHONE_ID) {
    const r = await fetch(`https://graph.facebook.com/v21.0/${env.WA_PHONE_ID}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.WA_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: inq.phone, type: "text", text: { body } }),
    });
    sent = r.ok ? 1 : 0;
  }
  await env.DB.prepare("INSERT INTO messages (inquiry_id, kind, body, sent) VALUES (?,?,?,?)").bind(inq.id, kind, body, sent).run();
  return { kind, body, sent: !!sent, wa_link: waLink(inq.phone, body) };
}

async function api(req, env, url) {
  if (env.ADMIN_PIN && req.headers.get("x-pin") !== env.ADMIN_PIN) return json({ error: "bad pin" }, 401);
  const m = url.pathname.match(/^\/api\/inquiries(?:\/(\d+))?$/);
  if (!m) return json({ error: "not found" }, 404);
  const id = m[1];

  if (req.method === "GET" && !id) {
    const { results } = await env.DB.prepare(
      `SELECT i.*, (SELECT body FROM messages WHERE inquiry_id=i.id AND sent=0 ORDER BY id DESC LIMIT 1) AS pending
       FROM inquiries i ORDER BY i.id DESC LIMIT 200`).all();
    return json(results.map((r) => ({ ...r, wa_link: r.pending ? waLink(r.phone, r.pending) : null })));
  }
  if (req.method === "POST" && !id) {
    const b = await req.json();
    if (!b.child_name || !b.class || !b.phone) return json({ error: "child_name, class, phone required" }, 400);
    const inq = await env.DB.prepare(
      "INSERT INTO inquiries (child_name, class, phone, next_followup_at) VALUES (?,?,?,?) RETURNING *")
      .bind(b.child_name.trim(), String(b.class).trim(), normPhone(b.phone), addDays(+env.FOLLOWUP_DAYS)).first();
    return json({ inquiry: inq, message: await send(env, inq, "welcome") }, 201);
  }
  if (req.method === "PATCH" && id) {
    const b = await req.json();
    const inq = await env.DB.prepare(
      `UPDATE inquiries SET status=COALESCE(?,status), joining_date=COALESCE(?,joining_date), notes=COALESCE(?,notes),
       next_followup_at=CASE WHEN ? IN ('joined','not_interested') THEN NULL ELSE next_followup_at END
       WHERE id=? RETURNING *`).bind(b.status ?? null, b.joining_date ?? null, b.notes ?? null, b.status ?? null, id).first();
    if (!inq) return json({ error: "not found" }, 404);
    const message = b.status === "joined" && inq.joining_date ? await send(env, inq, "joining") : null;
    return json({ inquiry: inq, message });
  }
  if (req.method === "POST" && id) { // manual follow-up now
    const inq = await env.DB.prepare("SELECT * FROM inquiries WHERE id=?").bind(id).first();
    return inq ? json({ message: await send(env, inq, "followup") }) : json({ error: "not found" }, 404);
  }
  return json({ error: "method not allowed" }, 405);
}

async function runFollowups(env) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM inquiries WHERE status IN ('new','followup') AND next_followup_at <= datetime('now')
     AND followups_sent < ?`).bind(+env.MAX_FOLLOWUPS).all();
  for (const inq of results) {
    await send(env, inq, "followup");
    await env.DB.prepare("UPDATE inquiries SET status='followup', followups_sent=followups_sent+1, next_followup_at=? WHERE id=?")
      .bind(addDays(+env.FOLLOWUP_DAYS + 1), inq.id).run();
  }
  return results.length;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return api(req, env, url);
    return env.ASSETS.fetch(req);
  },
  async scheduled(_e, env, ctx) { ctx.waitUntil(runFollowups(env)); },
};
