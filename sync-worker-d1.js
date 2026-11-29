// Cloudflare Worker (نسخة D1): وسيط مزامنة مشفّرة بالرمز، بلا حسابات.
// المطلوب في إعدادات الـ Worker:
//   1) ربط قاعدة بيانات D1 باسم المتغير: DB   (يُنشأ الجدول تلقائيًا عند أول طلب)
//   2) متغير نصي ALLOWED_ORIGINS = عنوان موقعك، مثل: https://username.github.io
// الخادم لا يرى إلا معرّفًا مجهولًا ونصًا مشفّرًا، ولا يستطيع قراءة بياناتك.
const MAX = 1500000;
const YEAR = 31536000000;
const J = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
let ready = null;

function init(db) {
  if (!ready) {
    ready = db
      .prepare("CREATE TABLE IF NOT EXISTS sync (id TEXT PRIMARY KEY, blob TEXT NOT NULL, ts INTEGER NOT NULL)")
      .run()
      .catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export default {
  async fetch(req, env, ctx) {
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
    if (!env.DB) return out({ error: "D1 binding DB is missing" }, 500);

    const u = new URL(req.url);
    const id = u.searchParams.get("id") || "";
    if (!/^[0-9a-f]{64}$/.test(id)) return out({ error: "bad id" }, 400);

    try {
      await init(env.DB);

      if (req.method === "GET") {
        const row = await env.DB.prepare("SELECT blob, ts FROM sync WHERE id = ?1").bind(id).first();
        if (!row) return out({ error: "not found" }, 404);
        if (u.searchParams.get("meta") === "1") return out({ size: row.blob.length, ts: row.ts }, 200);
        return out({ blob: row.blob, ts: row.ts }, 200);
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
        const now = Date.now();
        await env.DB.prepare(
          "INSERT INTO sync (id, blob, ts) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET blob = excluded.blob, ts = excluded.ts"
        ).bind(id, j.blob, now).run();
        // تنظيف عرضي للنسخ المهجورة منذ أكثر من سنة (مرة كل نحو 50 كتابة)
        if (Math.random() < 0.02) {
          const task = env.DB.prepare("DELETE FROM sync WHERE ts < ?1").bind(now - YEAR).run().catch(() => {});
          if (ctx && ctx.waitUntil) ctx.waitUntil(task);
        }
        return out({ ok: true, ts: now }, 200);
      }
      return out({ error: "method not allowed" }, 405);
    } catch (e) {
      return out({ error: "database error" }, 500);
    }
  },
};
