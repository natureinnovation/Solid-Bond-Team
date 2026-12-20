// =============================================================
// ตัวกลางสำหรับเรียก API กรมอุตุนิยมวิทยา (Cloudflare Worker)
//
// ทำหน้าที่:
//   - รับคำขอจากเว็บ Nature Innovation แล้วส่งต่อไปที่ data.tmd.go.th
//   - แนบ access token ให้เอง (token เก็บเป็น Secret ชื่อ TMD_TOKEN ใน Cloudflare)
//   - ใส่ header CORS ให้เบราว์เซอร์ยอมรับคำตอบ
//   - เก็บคำตอบไว้ 20 นาที ลดจำนวนครั้งที่เรียกกรมอุตุฯ
//
// เส้นทางที่รองรับ:
//   /hourly?lat=..&lon=..&date=..&hour=..&duration=..&fields=..
//   /daily?lat=..&lon=..&date=..&duration=..&fields=..
//
// ตั้งค่าเพิ่มเติม (ไม่บังคับ):
//   ALLOWED_ORIGIN = ลิงก์เว็บของคุณ เช่น https://nature-innovation.example.com
//   ถ้าตั้งไว้ จะอนุญาตเฉพาะเว็บนั้น คนอื่นจะเอาตัวกลางนี้ไปใช้ไม่ได้
// =============================================================

const TMD_BASE = "https://data.tmd.go.th/nwpapi/v1/forecast/location";
const PASS_PARAMS = ["lat", "lon", "date", "hour", "duration", "fields"];
const CACHE_SECONDS = 20 * 60;

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "*";
    const cors = {
      "Access-Control-Allow-Origin": allowed === "*" ? "*" : allowed,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "accept",
      "Vary": "Origin"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return json({ error: "method not allowed" }, 405, cors);
    }
    if (allowed !== "*" && origin && origin !== allowed) {
      return json({ error: "origin not allowed" }, 403, cors);
    }
    if (!env.TMD_TOKEN) {
      return json({ error: "TMD_TOKEN secret is not set" }, 500, cors);
    }

    const url = new URL(request.url);
    const kind = url.pathname.replace(/^\/+|\/+$/g, "");
    if (kind !== "hourly" && kind !== "daily") {
      return json({ error: "use /hourly or /daily" }, 404, cors);
    }

    const target = new URL(`${TMD_BASE}/${kind}/at`);
    for (const key of PASS_PARAMS) {
      const value = url.searchParams.get(key);
      if (value !== null) target.searchParams.set(key, value);
    }
    if (!target.searchParams.get("lat") || !target.searchParams.get("lon")) {
      return json({ error: "lat and lon are required" }, 422, cors);
    }

    // ใช้แคชของ Cloudflare ก่อน
    const cache = caches.default;
    const cacheKey = new Request(target.toString(), { method: "GET" });
    let upstream = await cache.match(cacheKey);

    if (!upstream) {
      const res = await fetch(target.toString(), {
        headers: {
          accept: "application/json",
          authorization: "Bearer " + env.TMD_TOKEN
        }
      });
      upstream = new Response(res.body, res);
      upstream.headers.set("Cache-Control", `public, max-age=${CACHE_SECONDS}`);
      if (res.ok) ctx.waitUntil(cache.put(cacheKey, upstream.clone()));
    }

    const out = new Response(upstream.body, upstream);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  }
};

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "content-type": "application/json; charset=utf-8" }
  });
}
