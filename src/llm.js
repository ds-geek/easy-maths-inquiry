// OpenRouter: cheap models with automatic fallback.
async function chat(env, models, messages, maxTokens) {
  const r = await fetch(`${env.OPENROUTER_URL || "https://openrouter.ai/api/v1"}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.OPENROUTER_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      models: models.split(","), messages, max_tokens: maxTokens, temperature: 0.2,
      response_format: { type: "json_object" }, reasoning: { enabled: false },
    }),
  });
  const d = await r.json();
  const text = d.choices?.[0]?.message?.content;
  if (!text) throw new Error("LLM error: " + JSON.stringify(d.error ?? d).slice(0, 200));
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}

// Binary: is this a coaching/business inquiry, or a personal message to the owner?
export async function classify(env, text, name) {
  const out = await chat(env, env.CLASSIFY_MODELS, [
    { role: "system", content:
      "You sort WhatsApp messages sent to the owner of a maths coaching class. " +
      "business = anything about classes, admission, fees, timings, demo, a child's studies, payments, joining. " +
      "personal = friends/family/personal chat, unrelated to the coaching business. " +
      'Reply JSON only: {"kind":"business"|"personal","confidence":0-1}' },
    { role: "user", content: `Sender: ${name || "unknown"}\nMessage: ${text}` },
  ], 40);
  return { kind: out.kind === "personal" ? "personal" : "business", confidence: +out.confidence || 0 };
}

// Agent: reply to a parent + extract sales fields.
export async function agentReply(env, { knowledge, contact, history, className }) {
  const sys =
    `You are the WhatsApp assistant for ${className}, a maths coaching class. Be warm, brief (1-4 short lines), ` +
    `reply in the same language the parent wrote in (English, Hindi or Hinglish). Use ONLY the facts below; if something is not covered ` +
    `(e.g. discounts, exact address, special requests), say the teacher will confirm shortly and set handoff=true. ` +
    `Goal: help the parent, collect child's name and class, offer a demo class only if FACTS mention one, and get a joining date. Never invent fees, timings, offers or addresses. Don't ask again for details the parent already gave.\n\n` +
    `FACTS:\n${knowledge}\n\nKNOWN ABOUT THIS LEAD: ${JSON.stringify({
      parent: contact.name, child_name: contact.child_name, class: contact.class, stage: contact.stage,
      joining_date: contact.joining_date, summary: contact.summary })}\n\n` +
    `Reply JSON only: {"reply": string, "child_name": string|null, "class": string|null, ` +
    `"stage": "new"|"interested"|"demo"|"joined"|"lost"|null, "joining_date": string|null, ` +
    `"handoff": boolean, "summary": "one line summary of the lead so far"}`;
  const msgs = [{ role: "system", content: sys },
    ...history.map((m) => ({ role: m.direction === "in" ? "user" : "assistant", content: m.body }))];
  return chat(env, env.AGENT_MODELS, msgs, 400);
}
