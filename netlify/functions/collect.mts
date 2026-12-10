import type { Config, Context } from "@netlify/functions"
import { getStore } from "@netlify/blobs"

// Receives one snapshot of a visit from the page's tracker and stores it.
// One blob per visit: `s/<YYYY-MM-DD>/<sid>`. The page re-sends the whole
// visit each time (seq goes up), so the newest snapshot simply replaces the
// older one. No cookies, no IP stored: visitors are counted with a hash of
// IP + browser + a salt that changes every day, so nobody can be followed
// from one day to the next.

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|whatsapp|telegram|discord|embedly|curl|wget|python|axios|node-fetch|go-http|java\/|httpclient|phantom|selenium|puppeteer|playwright/i

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "")
const num = (v: unknown, max = 1e9) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : 0
}

function parseUA(ua: string) {
  let browser = "Otro"
  if (/Edg\//.test(ua)) browser = "Edge"
  else if (/OPR\/|Opera/.test(ua)) browser = "Opera"
  else if (/SamsungBrowser/.test(ua)) browser = "Samsung"
  else if (/Firefox\/|FxiOS/.test(ua)) browser = "Firefox"
  else if (/Chrome\/|CriOS/.test(ua)) browser = "Chrome"
  else if (/Safari\//.test(ua)) browser = "Safari"
  if (/LinkedInApp/i.test(ua)) browser = "LinkedIn app"
  else if (/Instagram/i.test(ua)) browser = "Instagram app"
  else if (/FBAN|FBAV/i.test(ua)) browser = "Facebook app"

  let os = "Otro"
  if (/iPhone|iPad|iPod/.test(ua)) os = "iOS"
  else if (/Android/.test(ua)) os = "Android"
  else if (/Windows/.test(ua)) os = "Windows"
  else if (/Mac OS X|Macintosh/.test(ua)) os = "macOS"
  else if (/CrOS/.test(ua)) os = "ChromeOS"
  else if (/Linux/.test(ua)) os = "Linux"
  return { browser, os }
}

async function sha(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf).slice(0, 10), (b) => b.toString(16).padStart(2, "0")).join("")
}

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 })

  let body: any
  try {
    const text = await req.text()
    if (text.length > 16000) return new Response(null, { status: 413 })
    body = JSON.parse(text)
  } catch {
    return new Response(null, { status: 400 })
  }

  const sid = str(body.sid, 32)
  if (!/^[a-z0-9]{8,32}$/.test(sid)) return new Response(null, { status: 400 })
  const seq = num(body.seq, 100000)

  const now = Date.now()
  // The visit's day comes from when it started, kept within a day of the server clock.
  let start = num(body.start, 1e14)
  if (!start || Math.abs(start - now) > 86400000) start = now
  const day = new Date(start).toISOString().slice(0, 10)

  const ua = req.headers.get("user-agent") || ""
  const { browser, os } = parseUA(ua)
  const salt = Netlify.env.get("STATS_SALT") || Netlify.env.get("STATS_KEY") || context.site?.id || "ra"
  const vid = await sha(`${day}|${salt}|${context.ip}|${ua}`)

  // Sections: { name: { f: ms after start when first reached, t: ms spent } }
  const secs: Record<string, { f: number; t: number }> = {}
  if (body.secs && typeof body.secs === "object") {
    for (const [k, v] of Object.entries(body.secs).slice(0, 20)) {
      const name = str(k, 40)
      if (name && v && typeof v === "object") secs[name] = { f: num((v as any).f, 864e5), t: num((v as any).t, 864e5) }
    }
  }
  const order = Array.isArray(body.order) ? body.order.slice(0, 40).map((s: unknown) => str(s, 40)).filter(Boolean) : []
  const clicks = Array.isArray(body.clicks)
    ? body.clicks.slice(0, 60).map((c: any) => ({ k: str(c?.k, 120), t: num(c?.t, 864e5) })).filter((c: any) => c.k)
    : []
  const utm: Record<string, string> = {}
  if (body.utm && typeof body.utm === "object") {
    for (const k of ["source", "medium", "campaign", "content", "term"]) {
      const v = str(body.utm[k], 100)
      if (v) utm[k] = v
    }
  }

  const visit = {
    sid,
    seq,
    vid,
    day,
    start,
    last: now,
    dur: num(body.dur, 864e5), // time the tab was visible, ms
    ref: str(body.ref, 300),
    utm,
    lang: str(body.lang, 5),
    langInit: str(body.langInit, 5),
    navLang: str(body.navLang, 20),
    vw: num(body.vw, 10000),
    vh: num(body.vh, 10000),
    touch: !!body.touch,
    device: num(body.vw, 10000) < 760 ? "Móvil" : num(body.vw, 10000) < 1100 ? "Tablet" : "Escritorio",
    browser,
    os,
    bot: BOT.test(ua) || !!body.wd,
    country: context.geo?.country?.name || "",
    cc: context.geo?.country?.code || "",
    region: context.geo?.subdivision?.name || "",
    city: context.geo?.city || "",
    tz: context.geo?.timezone || "",
    scroll: num(body.scroll, 100),
    secs,
    order,
    exit: str(body.exit, 40),
    clicks,
  }

  const store = getStore({ name: "analytics", consistency: "strong" })
  const key = `s/${day}/${sid}`
  context.waitUntil(
    (async () => {
      // Beacons can arrive out of order: keep only the newest snapshot.
      const meta = await store.getMetadata(key)
      if (meta && Number((meta.metadata as any)?.seq) >= seq) return
      await store.setJSON(key, visit, { metadata: { seq } })
    })().catch((e) => console.error("collect: store failed", e)),
  )

  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } })
}

export const config: Config = { path: "/api/collect", method: "POST" }
