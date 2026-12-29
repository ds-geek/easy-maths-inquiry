// Easy Maths WhatsApp assistant — Cloudflare Worker + D1 + OpenRouter.
import { adminApi } from "./admin.js";
import { handleInbound, handleEcho, runFollowups } from "./core.js";
import { parseWhatsAppWebhook } from "./channel.js";
import { withWa } from "./connect.js";
import { json, logEvent, settings } from "./util.js";
import { FAVICON_ICO, FAVICON_SVG, ICON_192, ICON_512, SHARE_1200 } from "./icons.js";
import page from "../public/index.html";
import privacy from "../public/privacy.html";
import connect from "../public/connect.html";
import about from "../public/about.html";
import templates from "../public/templates.html";

// Makes the admin page installable as an app on the phone.
const MANIFEST = { id: "/", name: "Easy Maths Admin", short_name: "Easy Maths", start_url: "/", scope: "/", display: "standalone", orientation: "portrait",
  background_color: "#f5f7fb", theme_color: "#1d4ed8",
  icons: ["192", "512"].flatMap((s) => ["any", "maskable"].map((purpose) => ({ src: `/icon-${s}.png?v=2`, sizes: `${s}x${s}`, type: "image/png", purpose }))) };
const PAGES = { "/": page, "/index.html": page, "/privacy": privacy, "/connect": connect, "/about": about, "/templates": templates };
const ICONS = { "/icon-192.png": ICON_192, "/icon-512.png": ICON_512, "/favicon.ico": FAVICON_ICO, "/share.png": SHARE_1200 };
// Second lock: even if something slipped into a page, it could not load or send anything elsewhere.
// Not on /connect, which needs Facebook's own scripts.
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const SAFE = { "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "strict-origin-when-cross-origin" };

// The class's own web address, for search engines: the first one in PUBLIC_HOST.
const siteOf = (env, origin) => { const h = String(env.PUBLIC_HOST || "").split(",")[0].trim(); return h ? `https://${h}` : origin; };
// On the class's own web address (PUBLIC_HOST in wrangler.toml) only the public pages open: "/" is the business page, not the admin login.
const publicPath = (p) => (p === "/" || p === "/index.html" ? "/about" : p);
const isPublicHost = (env, host) => String(env.PUBLIC_HOST || "").toLowerCase().split(",").some((h) => h.trim() && h.trim() === host.toLowerCase());

// The contact details on the public pages come from the database, not from the code: settings contact_phone, contact_email and,
// for Meta's business verification, legal_name and business_address (exactly as on the registration certificate). Empty ones are not shown.
const esc = (s) => String(s ?? "").trim().replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
async function withContact(env, html, origin, home) {
  const s = await settings(env), phone = esc(s.contact_phone), legal = esc(s.legal_name), address = esc(s.business_address);
  const row = (name, v) => (v ? `<div><dt>${name}</dt><dd>${v}</dd></div>` : "");
  const fill = {
    PHONE_DIGITS: String(s.contact_phone || "").replace(/\D/g, ""), PHONE: phone, EMAIL: esc(s.contact_email), ORIGIN: origin, SITE: siteOf(env, origin), HOME: home,
    LEGAL_ROWS: row("Registered business name", legal) + row("Address", address),
    LEGAL_LINE: legal || address ? `<span>${[legal, address].filter(Boolean).join(", ")}</span>` : "",
  };
  return html.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (Object.hasOwn(fill, k) ? fill[k] : m));
}

const GOOGLE_FILE = "/google92ff94c32b1372cd.html"; // proves to Google Search Console that the site is ours; keep it
const text = (body, type) => new Response(body, { headers: { ...SAFE, "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=86400" } });

async function handleEvents(env, r) {
  for (const n of r.notes) await logEvent(env, null, n.type, n.event ? { event: n.event } : null);
  const failed = async (f) => {
    const mark = () => env.DB.prepare("UPDATE messages SET status='failed' WHERE wa_id=? RETURNING contact_id").bind(f.wa_id).first();
    let m = await mark();
    if (!m) { await new Promise((ok) => setTimeout(ok, 3000)); m = await mark(); } // it can arrive before the id is saved
    if (!m) return;
    await env.DB.prepare("UPDATE contacts SET needs_attention=1 WHERE id=?").bind(m.contact_id).run();
    await logEvent(env, m.contact_id, "send_failed", { error: f.error });
  };
  for (const e of r.echoes) await handleEcho(env, e).catch((x) => console.error(x));
  await Promise.all([...r.failed.map((f) => failed(f).catch((e) => console.error(e))), ...r.messages.map((m) => handleInbound(env, m).catch((e) => console.error(e)))]);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), publicOnly = isPublicHost(env, url.hostname), pathname = publicOnly ? publicPath(url.pathname) : url.pathname;
    if (+(req.headers.get("content-length") || 0) > 4e6) return new Response("too large", { status: 413 }); // Meta sends at most 3 MB
    if (publicOnly) {
      const site = siteOf(env, url.origin), main = new URL(site).host;
      if (url.protocol === "http:" || url.host !== main) return Response.redirect(site + url.pathname + url.search, 301); // one secure address, without www
      if (pathname === GOOGLE_FILE) return text(`google-site-verification: ${GOOGLE_FILE.slice(1)}`, "text/html");
      if (pathname === "/robots.txt") return text(`User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`, "text/plain");
      if (pathname === "/sitemap.xml") return text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${site}/</loc></url><url><loc>${site}/privacy</loc></url></urlset>\n`, "application/xml");
    }
    if (pathname === "/favicon.svg") return text(FAVICON_SVG, "image/svg+xml");
    if (publicOnly && !["/about", "/privacy"].includes(pathname) && !Object.hasOwn(ICONS, pathname)) return new Response("not found", { status: 404 });
    if (Object.hasOwn(PAGES, pathname))
      return new Response(["/about", "/privacy"].includes(pathname) ? await withContact(env, PAGES[pathname], url.origin, publicOnly ? "/" : "/about") : PAGES[pathname], { headers: { ...SAFE, ...(pathname === "/connect" ? {} : { "content-security-policy": CSP }), "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
    if (Object.hasOwn(ICONS, pathname))
      return new Response(Uint8Array.from(atob(ICONS[pathname]), (c) => c.charCodeAt(0)), { headers: { "content-type": pathname.endsWith(".ico") ? "image/x-icon" : "image/png", "cache-control": "public, max-age=604800" } });
    if (pathname === "/manifest.json")
      return new Response(JSON.stringify(MANIFEST), { headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" } });
    if (pathname === "/webhook/whatsapp") {
      const wa = await withWa(env), r = await parseWhatsAppWebhook(req, wa);
      if (r.response) return r.response;
      wa.DEADLINE = Date.now() + 28000; // Cloudflare stops the work 30 s after the answer
      ctx.waitUntil(handleEvents(wa, r)); // Ack Meta fast; process in background.
      return json({ ok: true });
    }
    if (pathname.startsWith("/api/")) {
      try { return await adminApi(req, await withWa(env), pathname); }
      catch (e) { console.error(e); return json({ error: String(e.message || e) }, 500); }
    }
    return new Response("not found", { status: 404 });
  },
  async scheduled(_e, env, ctx) {
    ctx.waitUntil(withWa(env).then(runFollowups));
    ctx.waitUntil(env.DB.prepare("DELETE FROM login_tries WHERE at<datetime('now','-1 day')").run());
  },
};
