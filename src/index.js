// Easy Maths WhatsApp assistant — Cloudflare Worker + D1 + OpenRouter.
import { adminApi } from "./admin.js";
import { handleInbound, runFollowups } from "./core.js";
import { parseWhatsAppWebhook } from "./channel.js";
import { json } from "./util.js";

export default {
  async fetch(req, env, ctx) {
    const { pathname } = new URL(req.url);
    if (pathname === "/webhook/whatsapp") {
      const r = await parseWhatsAppWebhook(req, env);
      if (r.response) return r.response;
      // Ack Meta fast; process in background.
      ctx.waitUntil(Promise.all(r.messages.map((m) => handleInbound(env, m).catch((e) => console.error(e)))));
      return json({ ok: true });
    }
    if (pathname.startsWith("/api/")) {
      try { return await adminApi(req, env, pathname); }
      catch (e) { return json({ error: String(e.message || e) }, 500); }
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(_e, env, ctx) { ctx.waitUntil(runFollowups(env)); },
};
