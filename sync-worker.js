// Cloudflare Worker: وسيط مزامنة مشفّرة بالرمز (بلا حسابات).
// المطلوب في إعدادات الـ Worker:
//   1) ربط KV Namespace باسم المتغير: SYNC
//   2) متغير نصي ALLOWED_ORIGINS = عنوان موقعك، مثل: https://username.github.io
// الخادم لا يرى إلا معرّفًا مجهولًا ونصًا مشفّرًا، ولا يستطيع قراءة بياناتك.
const MAX = 1500000;
const J = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = { "Access-Control-Allow-Origin": ok ? origin : allowed[0] || "null", "Vary": "Origin" };
    const out = (o, status) => new Response(JSON.stringify(o), { status, headers: { ...J, ...cors } });

    if (req.method === "OPTIONS") {
      return new Response(null, {
        headers: { ...cors, "Access-Control-Allow-Methods": "GET, PUT", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" },
      });
    }
    if (!allowed.length || !ok) return out({ error: "origin not allowed" }, 403);
    if (!env.SYNC) return out({ error: "KV binding SYNC is missing" }, 500);

    const id = new URL(req.url).searchParams.get("id") || "";
    if (!/^[0-9a-f]{64}$/.test(id)) return out({ error: "bad id" }, 400);

    if (req.method === "GET") {
      const v = await env.SYNC.get(id);
      return v === null ? out({ error: "not found" }, 404) : out({ blob: v }, 200);
    }

    if (req.method === "PUT") {
      const t = await req.text();
      if (t.length > MAX + 100) return out({ error: "too large" }, 413);
      let j;
      try { j = JSON.parse(t); } catch (e) { return out({ error: "bad json" }, 400); }
      if (j && typeof j.blob === "string" && j.blob.length > MAX) return out({ error: "too large" }, 413);
      if (!j || typeof j.blob !== "string" || !/^[A-Za-z0-9+\/=]+\.[A-Za-z0-9+\/=]+$/.test(j.blob)) {
        return out({ error: "bad payload" }, 400);
      }
      await env.SYNC.put(id, j.blob, { expirationTtl: 31536000 });
      return out({ ok: true }, 200);
    }
    return out({ error: "method not allowed" }, 405);
  },
};
