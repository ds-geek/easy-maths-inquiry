// Message templates: the only thing WhatsApp lets us send more than 24 hours after a parent's last message.
// Meta checks every template first. The teacher writes them on /templates and picks the one used for follow-ups,
// saved in settings as followup_template. The access token is never returned or logged.
import { json, saveSetting, logEvent } from "./util.js";
import { GRAPH, followupTemplate } from "./channel.js";
import { connection } from "./connect.js";

const LANGUAGES = { en: "English", hi: "Hindi", bn: "Bengali", gu: "Gujarati", kn: "Kannada", ml: "Malayalam", mr: "Marathi", pa: "Punjabi", ta: "Tamil", te: "Telugu", ur: "Urdu" };
const CATEGORIES = ["MARKETING", "UTILITY"]; // Meta's third one, AUTHENTICATION, is only for one-time codes
const MAX_TEXT = 1024;                       // Meta's limit for the message text
const RECONNECT = "The WhatsApp connection has stopped working. Please reconnect your number.";
const bad = (error, status = 400) => json({ error }, status);

const REASONS = {
  ABUSIVE_CONTENT: "Meta thought the wording could be abusive or threatening.",
  CATEGORY_NOT_AVAILABLE: "Your account can't use this type of template.",
  INCORRECT_CATEGORY: "The wording doesn't fit the type you chose. Follow-ups and offers are Marketing.",
  INVALID_FORMAT: "Something in the layout is wrong, most often the {{1}} part.",
  PROMOTIONAL: "It reads like advertising, so it can't be Utility. Choose Marketing.",
  SCAM: "Meta thought it looked like a scam message. Say clearly who you are and why you are writing.",
  TAG_CONTENT_MISMATCH: "The wording doesn't fit the type or language you chose.",
};
const SUBCODES = {
  2388019: "Your WhatsApp account already has the most templates Meta allows. Delete an old one first.",
  2388024: "You already have a template with this name in this language. Choose another name.",
  2388040: "The message is longer than WhatsApp allows. Please shorten it.",
  2388072: "Meta could not accept the layout of the message. Remove empty lines, extra spaces and unusual symbols, then try again.",
  2388293: "The message is too short to have a {{1}} in it. Add a few more words.",
  2388299: "The message can't start or end with {{1}}. Add a few words before and after it.",
};
function plain(e, status, token) {
  const c = e.code;
  if (SUBCODES[e.error_subcode]) return SUBCODES[e.error_subcode];
  if (c === 190 || c === 0) return RECONNECT;
  if (c === 3 || c === 10 || (c >= 200 && c <= 299)) return "Meta says this app is not allowed to manage templates for this account yet (permission whatsapp_business_management).";
  if (c === 368 || c === 131031) return "Meta has restricted this WhatsApp account. Open WhatsApp Manager to see why.";
  if ([4, 80007, 130429].includes(c)) return "Too many tries in a short time. Please wait an hour and try again.";
  if (e.is_transient || c === 1 || c === 2 || status >= 500) return "Meta is having a problem right now. Please try again in a few minutes.";
  const said = String(e.error_user_msg || e.message || "no reason given").replaceAll(token, "…").slice(0, 300);
  return "Meta did not accept it: " + said;
}

async function meta(env, path, method = "GET", body) {
  let r, d;
  try {
    r = await fetch(`${GRAPH}/${path}`, { method, signal: AbortSignal.timeout(10000),
      headers: { authorization: `Bearer ${env.WA_TOKEN}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    d = await r.json();
  } catch { throw new Error("Meta did not answer. " + (method === "GET" ? "Please try again in a few minutes." : "Look at the list before you try again: it may have worked.")); }
  if (!r.ok || d.error) throw Object.assign(new Error(plain(d.error ?? {}, r.status, env.WA_TOKEN)), { code: d.error?.code });
  return d;
}

function tidy(t) {
  const parts = t.components ?? [], body = parts.find((c) => c.type === "BODY")?.text ?? "", rest = parts.filter((c) => c.type !== "BODY");
  const blanks = new Set(body.match(/\{\{.*?\}\}/g));
  // A follow-up only fills in the child's name, so a template that needs a picture, a code or more details can't be used.
  const fits = !!body && [...blanks].every((b) => b === "{{1}}") && !JSON.stringify(rest).includes("{{") && rest.every((c) =>
    c.type === "FOOTER" || (c.type === "HEADER" && c.format === "TEXT") ||
    (c.type === "BUTTONS" && c.buttons?.every((b) => ["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(b.type))));
  return { id: t.id, name: t.name, language: t.language, category: t.category, status: t.status, body, vars: blanks.size, fits,
    reason: t.status === "REJECTED" ? REASONS[t.rejected_reason] || "Meta did not give a reason." : null };
}

async function list(env, waba) {
  const all = [];
  let after = "";
  for (let page = 0; page < 10; page++) {
    const d = await meta(env, `${waba}/message_templates?fields=id,name,language,category,status,rejected_reason,components&limit=100${after && "&after=" + encodeURIComponent(after)}`);
    all.push(...(d.data ?? []));
    after = d.paging?.next ? d.paging.cursors?.after : ""; // not the "next" link itself: Meta puts the token in it
    if (!after) break;
  }
  return all.map(tidy);
}

function problem({ name, language, category, text, example }) {
  if (!/^[a-z0-9_]{1,512}$/.test(name)) return "The name can only have small letters, numbers and _ with no spaces, for example class_inquiry_followup.";
  if (!Object.hasOwn(LANGUAGES, language)) return "Choose a language from the list.";
  if (!CATEGORIES.includes(category)) return "Choose Marketing or Utility.";
  if (!text) return "Write the message first.";
  if (text.length > MAX_TEXT) return `The message has ${text.length} characters. WhatsApp allows ${MAX_TEXT}.`;
  const n = text.split("{{1}}").length - 1;
  if (n > 1) return "Use {{1}} only once.";
  if (/[{}]/.test(text.replace("{{1}}", ""))) return "The only blank you can use is {{1}}, typed exactly like that.";
  if (text.startsWith("{{1}}") || text.endsWith("{{1}}")) return SUBCODES[2388299];
  if (n && !example) return "Give an example for {{1}}, such as a child's name. Meta needs it to check the message.";
  if (n && (example.length > 60 || /[\n{}]/.test(example))) return "The example for {{1}} should be a short name, such as Aarav.";
}

async function create(env, waba, b) {
  const clean = (v) => String(v ?? "").replace(/\r\n?/g, "\n").trim();
  const t = { name: clean(b.name), language: clean(b.language), category: clean(b.category).toUpperCase(), text: clean(b.body), example: clean(b.example) };
  const wrong = problem(t);
  if (wrong) return bad(wrong);
  const d = await meta(env, `${waba}/message_templates`, "POST", { name: t.name, language: t.language, category: t.category,
    components: [{ type: "BODY", text: t.text, ...(t.text.includes("{{1}}") && { example: { body_text: [[t.example]] } }) }] });
  const category = d.category || t.category; // Meta may move a Utility template to Marketing by itself
  await logEvent(env, null, "template_created", { name: t.name, language: t.language, category, status: d.status });
  return json({ ok: true, id: d.id, status: d.status || "PENDING", category, category_changed: category !== t.category }, 201);
}

async function choose(env, waba, id) {
  if (!id) await saveSetting(env, "followup_template", "");
  else {
    const t = (await list(env, waba)).find((x) => x.id === String(id)); // asked again now: it may have been paused since the page was opened
    if (!t) return bad("That template no longer exists.", 404);
    if (t.status !== "APPROVED") return bad("Only a template that Meta has approved can be used.");
    if (!t.fits) return bad("This template needs more than the child's name, so follow-ups can't use it.");
    await saveSetting(env, "followup_template", JSON.stringify({ id: t.id, name: t.name, language: t.language, vars: t.vars, body: t.body }));
  }
  await logEvent(env, null, "template_chosen", { id: id || null });
  return json({ ok: true });
}

async function remove(env, waba, { id, name }) {
  if (!/^\d+$/.test(id) || !/^[a-z0-9_]+$/.test(name)) return bad("That template no longer exists.", 404);
  const used = await followupTemplate(env);
  await meta(env, `${waba}/message_templates?hsm_id=${id}&name=${name}`, "DELETE"); // with the id, other languages of the same name stay
  if (used?.id === String(id)) await saveSetting(env, "followup_template", "");
  await logEvent(env, null, "template_deleted", { name });
  return json({ ok: true });
}

export async function templatesApi(env, method, body) {
  const c = await connection(env);
  const waba = c?.waba_id || env.WA_WABA_ID; // WA_WABA_ID is only for Meta's test number, before the real number is connected
  if (!waba || !env.WA_TOKEN) {
    const message = c ? RECONNECT : "WhatsApp is not connected yet. Connect your number first, then you can make templates here.";
    return method === "GET" ? json({ connected: false, state: c ? "reconnect" : "not_connected", message }) : bad(message);
  }
  try {
    if (method === "POST") return await create(env, waba, body);
    if (method === "PUT") return await choose(env, waba, body.id);
    if (method === "DELETE") return await remove(env, waba, body);
    if (method !== "GET") return bad("not found", 404);
    const [templates, used] = await Promise.all([list(env, waba), followupTemplate(env)]);
    const now = used && templates.find((t) => t.name === used.name && t.language === used.language);
    return json({ connected: true, number: c?.display_phone || "Meta test number", languages: LANGUAGES, templates,
      // from_cloudflare: set with the WA_FOLLOWUP_TEMPLATE variable instead of on the page
      followup: used && { id: now?.id ?? null, name: used.name, ready: now?.status === "APPROVED", from_cloudflare: !used.id } });
  } catch (e) {
    if (method === "GET" && e.code === 190) return json({ connected: false, state: "reconnect", message: e.message });
    if (method !== "GET") await logEvent(env, null, "template_failed", { name: body.name, error: e.message });
    return bad(e.message, 502);
  }
}
