export const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
// 10 digits = Indian number. Start with + (or 00) for any other country.
export const normPhone = (p) => {
  const t = String(p ?? "").trim(); let d = t.replace(/\D/g, "");
  if (t.startsWith("+")) return d;
  if (d.startsWith("00")) return d.slice(2);
  if (d.length === 11 && d[0] === "0") d = d.slice(1);
  return d.length === 10 ? "91" + d : d;
};
// Indian numbers must be complete; other countries must start with + or 00, so a mistyped number can't reach a stranger.
export const validPhone = (p) => {
  const abroad = /^\s*(\+|00)/.test(String(p ?? "")), d = normPhone(p);
  return d.startsWith("91") ? d.length === 12 : abroad && /^[1-9]\d{7,14}$/.test(d);
};
export const waLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
export const within24h = (ts) => !!ts && Date.now() - Date.parse(ts.replace(" ", "T") + "Z") < 864e5;
export const addDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 19).replace("T", " ");
export const todayIST = () => new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" });
// Settings are stored as text: a blank or odd value must never become "every hour".
export const intIn = (v, min, max, dflt) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt; };
export const followupDays = (s) => intIn(s.followup_days, 1, 30, 2);
export const maxFollowups = (s) => intIn(s.max_followups, 0, 10, 3);
// Numbers the owner never wants saved or read (Settings → Never read these numbers).
// A line may also hold a name, such as "Asha 98765 43210".
const ignoreLines = (t) => String(t || "").split(/[\n,;\/]+/).filter((l) => /\d/.test(l)).map((l) => (l.match(/(\+|00)?\d[\d\s().-]{6,}\d/) || [l.trim()])[0]);
export const badIgnoreLine = (t) => ignoreLines(t).find((x) => !validPhone(x));
export const isIgnored = (s, phone) => ignoreLines(s.ignore_numbers).some((l) => normPhone(l) === normPhone(phone));

export async function settings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}
export const saveSetting = (env, k, v) =>
  env.DB.prepare("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(k, String(v)).run();
export const logEvent = (env, contactId, type, data) =>
  env.DB.prepare("INSERT INTO events (contact_id, type, data) VALUES (?,?,?)").bind(contactId, type, data ? JSON.stringify(data) : null).run();
