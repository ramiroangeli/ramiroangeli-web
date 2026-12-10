import type { Config, Context } from "@netlify/functions"
import { getStore } from "@netlify/blobs"

// Private: returns the aggregated analytics for the dashboard at /stats.
// Needs the STATS_KEY environment variable; the dashboard sends it as a Bearer token.

const SECTION_ORDER = ["hello", "the problem", "method", "brain", "sda home choices", "imperia", "uve", "about", "contact"]

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

function inc(m: Map<string, number>, k: string, by = 1) {
  m.set(k, (m.get(k) || 0) + by)
}
const top = (m: Map<string, number>, n = 12) =>
  [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ k, v }))

function source(v: any): string {
  if (v.utm?.source) return v.utm.source.toLowerCase()
  if (!v.ref) return "Directo / sin referencia"
  try {
    const h = new URL(v.ref).hostname.replace(/^www\.|^m\.|^l\./, "")
    if (h === "lnkd.in" || h.endsWith("linkedin.com") || h === "linkedin.android") return "linkedin.com"
    if (/^google\./.test(h)) return "google"
    if (h === "t.co") return "x.com"
    return h
  } catch {
    return v.ref.slice(0, 60)
  }
}

function localHour(start: number, tz: string) {
  try {
    return Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: tz || "UTC" }).format(start)) % 24
  } catch {
    return new Date(start).getUTCHours()
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>) {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const j = i++
        out[j] = await fn(items[j])
      }
    }),
  )
  return out
}

export default async (req: Request, context: Context) => {
  const key = Netlify.env.get("STATS_KEY")
  if (!key) return Response.json({ error: "STATS_KEY no está configurada en Netlify." }, { status: 503 })
  const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "")
  if (!safeEqual(auth, key)) return Response.json({ error: "Clave incorrecta." }, { status: 401 })

  const url = new URL(req.url)
  const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 30, 1), 365)
  const includeBots = url.searchParams.get("bots") === "1"

  const store = getStore("analytics")
  const today = new Date()
  const dayList: string[] = []
  for (let d = days - 1; d >= 0; d--) dayList.push(new Date(today.getTime() - d * 864e5).toISOString().slice(0, 10))

  const lists = await mapLimit(dayList, 10, (d) => store.list({ prefix: `s/${d}/` }))
  const keys = lists.flatMap((l) => l.blobs.map((b) => b.key)).slice(-5000)
  const raw = await mapLimit(keys, 40, (k) => store.get(k, { type: "json" }).catch(() => null))
  const all = raw.filter(Boolean) as any[]
  const bots = all.filter((v) => v.bot).length
  const visits = includeBots ? all : all.filter((v) => !v.bot)

  const perDay = new Map<string, { visits: number; vids: Set<string> }>()
  for (const d of dayList) perDay.set(d, { visits: 0, vids: new Set() })
  const sources = new Map<string, number>(),
    countries = new Map<string, number>(),
    cities = new Map<string, number>(),
    devices = new Map<string, number>(),
    browsers = new Map<string, number>(),
    oss = new Map<string, number>(),
    langs = new Map<string, number>(),
    campaigns = new Map<string, number>(),
    exits = new Map<string, number>(),
    clicks = new Map<string, number>(),
    reached = new Map<string, number>(),
    dwell = new Map<string, number>()
  const hours = new Array(24).fill(0)
  const durBuckets = [
    { k: "< 10 s", max: 10e3, v: 0 },
    { k: "10–30 s", max: 30e3, v: 0 },
    { k: "30 s–1 min", max: 60e3, v: 0 },
    { k: "1–3 min", max: 180e3, v: 0 },
    { k: "3–10 min", max: 600e3, v: 0 },
    { k: "> 10 min", max: Infinity, v: 0 },
  ]
  let totalDur = 0,
    bounces = 0,
    contact = 0,
    linkedin = 0,
    scrollSum = 0

  for (const v of visits) {
    const pd = perDay.get(v.day)
    if (pd) {
      pd.visits++
      pd.vids.add(v.vid)
    }
    inc(sources, source(v))
    if (v.utm?.campaign) inc(campaigns, `${v.utm.source || "?"} / ${v.utm.campaign}`)
    inc(countries, v.country || "Desconocido")
    if (v.city) inc(cities, `${v.city}${v.cc ? ", " + v.cc : ""}`)
    inc(devices, v.device || "?")
    inc(browsers, v.browser || "?")
    inc(oss, v.os || "?")
    inc(langs, (v.lang || "?").toUpperCase())
    hours[localHour(v.start, v.tz)]++
    totalDur += v.dur || 0
    scrollSum += v.scroll || 0
    const b = durBuckets.find((x) => (v.dur || 0) < x.max)
    if (b) b.v++
    const secNames = Object.keys(v.secs || {})
    if (secNames.length <= 1 && (v.dur || 0) < 15000 && !(v.clicks || []).length) bounces++
    if (v.secs?.contact) contact++
    for (const s of secNames) {
      inc(reached, s)
      inc(dwell, s, v.secs[s].t || 0)
    }
    if (v.exit) inc(exits, v.exit)
    const seen = new Set<string>()
    for (const c of v.clicks || []) {
      if (seen.has(c.k)) continue
      seen.add(c.k)
      inc(clicks, c.k)
      if (/linkedin\.com\/in\/ramiroangeli/.test(c.k)) linkedin++
    }
  }

  const n = visits.length
  const uniqueDaily = [...perDay.values()].reduce((s, d) => s + d.vids.size, 0)
  const known = SECTION_ORDER.filter((s) => reached.has(s))
  const extra = [...reached.keys()].filter((s) => !SECTION_ORDER.includes(s))
  const funnel = [...known, ...extra].map((s) => ({
    k: s,
    v: reached.get(s) || 0,
    avgT: Math.round((dwell.get(s) || 0) / Math.max(1, reached.get(s) || 0)),
  }))

  const recent = [...visits]
    .sort((a, b) => b.start - a.start)
    .slice(0, 60)
    .map((v) => ({
      start: v.start,
      tz: v.tz,
      place: [v.city, v.country].filter(Boolean).join(", ") || "Desconocido",
      source: source(v),
      ref: v.ref,
      utm: v.utm,
      device: `${v.device} · ${v.os} · ${v.browser}`,
      lang: v.lang,
      dur: v.dur,
      scroll: v.scroll,
      path: v.order,
      exit: v.exit,
      clicks: (v.clicks || []).map((c: any) => c.k),
      bot: v.bot,
    }))

  return Response.json(
    {
      range: { days, from: dayList[0], to: dayList[dayList.length - 1] },
      totals: {
        visits: n,
        visitors: uniqueDaily,
        avgDur: n ? Math.round(totalDur / n) : 0,
        bounceRate: n ? bounces / n : 0,
        contactRate: n ? contact / n : 0,
        linkedin,
        avgScroll: n ? Math.round(scrollSum / n) : 0,
        botsFiltered: includeBots ? 0 : bots,
      },
      daily: dayList.map((d) => ({ k: d, v: perDay.get(d)!.visits, u: perDay.get(d)!.vids.size })),
      sources: top(sources),
      campaigns: top(campaigns),
      countries: top(countries),
      cities: top(cities),
      devices: top(devices),
      browsers: top(browsers),
      os: top(oss),
      langs: top(langs),
      hours: hours.map((v, i) => ({ k: String(i).padStart(2, "0"), v })),
      durations: durBuckets.map(({ k, v }) => ({ k, v })),
      funnel,
      exits: top(exits),
      clicks: top(clicks, 20),
      recent,
    },
    { headers: { "cache-control": "no-store" } },
  )
}

export const config: Config = { path: "/api/stats", method: "GET" }
