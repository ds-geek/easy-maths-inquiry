export const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
export const normPhone = (p) => { const d = String(p).replace(/\D/g, ""); return d.length === 10 ? "91" + d : d; };
export const waLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
export const within24h = (ts) => !!ts && Date.now() - Date.parse(ts.replace(" ", "T") + "Z") < 864e5;
export const addDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 19).replace("T", " ");

export async function settings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}
export const logEvent = (env, contactId, type, data) =>
  env.DB.prepare("INSERT INTO events (contact_id, type, data) VALUES (?,?,?)").bind(contactId, type, data ? JSON.stringify(data) : null).run();
