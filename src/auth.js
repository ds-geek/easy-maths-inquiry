// Login. A short PIN is fine because guessing is limited, and a phone that has logged in keeps a 90-day pass.
// Changing ADMIN_PIN logs every phone out.
import { json } from "./util.js";

const PASS_DAYS = 90;
const enc = new TextEncoder();
const passKey = (env) => crypto.subtle.importKey("raw", enc.encode(`admin-pass|${env.ADMIN_PIN}|${env.WA_APP_SECRET || env.OPENROUTER_KEY || ""}`),
  { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const network = (req) => { const ip = req.headers.get("cf-connecting-ip") || "unknown"; return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip; };

export async function login(req, env) {
  const { pin } = await req.json().catch(() => ({}));
  if (!env.ADMIN_PIN) return json({ error: "ADMIN_PIN is not set in Cloudflare." }, 500);
  const ip = network(req);
  // Counted before checking, so many tries at the same moment can't slip through. Blocked tries are not
  // counted, so one stranger can't keep everybody locked out. The daily limits stop slow guessing.
  const t = await env.DB.prepare(`INSERT INTO login_tries (ip) SELECT ?1 WHERE
    (SELECT COUNT(*) FROM login_tries WHERE ip=?1 AND at>=datetime('now','-1 hour')) < 8
    AND (SELECT COUNT(*) FROM login_tries WHERE ip=?1 AND at>=datetime('now','-1 day')) < 20
    AND (SELECT COUNT(*) FROM login_tries WHERE at>=datetime('now','-1 hour')) < 30
    AND (SELECT COUNT(*) FROM login_tries WHERE at>=datetime('now','-1 day')) < 100`).bind(ip).run();
  if (!t.meta.changes) return json({ error: "Too many wrong tries. Please wait an hour and try again." }, 429);
  if (String(pin ?? "").trim() !== env.ADMIN_PIN.trim()) return json({ error: "Wrong PIN" }, 401);
  await env.DB.prepare("DELETE FROM login_tries WHERE ip=? OR at<datetime('now','-1 day')").bind(ip).run();
  const exp = String(Date.now() + PASS_DAYS * 864e5);
  return json({ pass: `${exp}.${hex(await crypto.subtle.sign("HMAC", await passKey(env), enc.encode(exp)))}` });
}

export async function loggedIn(req, env) {
  const [exp, sig] = (req.headers.get("x-pass") || "").split(".");
  if (!env.ADMIN_PIN || !/^\d+$/.test(exp) || !/^[0-9a-f]{64}$/.test(sig || "") || +exp < Date.now()) return false;
  return crypto.subtle.verify("HMAC", await passKey(env), unhex(sig), enc.encode(exp));
}
