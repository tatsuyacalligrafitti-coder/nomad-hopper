import { metroFromName } from '@/lib/metro'
import { NextRequest } from 'next/server'
import {
  parseSearchQuery,
  resolveAirport,
  parseDate,
  parsePassengers,
  parseCabinClass,
} from '@/lib/parser'
import { resolveFromDB } from '@/lib/airport-db'
import { IATA_JP_NAMES } from '@/lib/iata-names'
import { recordNluFailure } from '@/lib/nlu-failure-log'
import type { MultiCityParsedQuery, MultiCitySegmentQuery, ParsedQuery, UnifiedQuery } from '@/types'

// ── Converters to UnifiedQuery ────────────────────────────────────────────────

function toUnified(q: ParsedQuery): UnifiedQuery {
  const type = q.returnDate ? 'round-trip' : 'one-way'
  const legs: UnifiedQuery['legs'] = [
    {
      origin: q.origin ?? '',
      destination: q.destination ?? '',
      date: q.departureDate ?? '',
      date_role: 'departure',
    },
  ]
  if (q.returnDate) {
    legs.push({
      origin: q.destination ?? '',
      destination: q.origin ?? '',
      date: q.returnDate,
      date_role: 'arrival',
    })
  }
  return { type, legs, passengers: q.passengers, cabinClass: q.cabinClass }
}

function toUnifiedMulti(q: MultiCityParsedQuery): UnifiedQuery {
  return {
    type: 'multi-city',
    legs: q.segments.map(s => ({
      origin: s.origin,
      destination: s.destination,
      date: s.date,
      date_role: 'departure' as const,
    })),
    passengers: q.passengers,
    cabinClass: q.cabinClass,
  }
}

// Inverse lookup: Japanese city name → IATA code, sorted by name length desc
// so longer names (e.g. "東京 羽田") are matched before shorter prefixes ("東京").
const JP_TO_IATA: Array<[string, string]> = Object.entries(IATA_JP_NAMES)
  .map(([iata, jp]) => [jp, iata] as [string, string])
  .sort((a, b) => b[0].length - a[0].length)

// Country name → main gateway airport (for inputs like "ケニア", "フィリピン")
const JP_COUNTRY_IATA: Record<string, string> = {
  'ケニア': 'NBO', 'フィリピン': 'MNL', 'タイ': 'BKK', 'インドネシア': 'CGK',
  'マレーシア': 'KUL', 'ベトナム': 'SGN', 'カンボジア': 'PNH', 'ミャンマー': 'RGN',
  'インド': 'DEL', 'スリランカ': 'CMB', 'ネパール': 'KTM', 'モルディブ': 'MLE',
  'エジプト': 'CAI', 'モロッコ': 'CMN', 'エチオピア': 'ADD',
  '南アフリカ': 'JNB', 'タンザニア': 'DAR', 'ガーナ': 'ACC', 'ナイジェリア': 'LOS',
  '中国': 'PEK', '韓国': 'ICN', '台湾': 'TPE',
  'トルコ': 'IST', 'ギリシャ': 'ATH', 'ポルトガル': 'LIS',
  'オーストラリア': 'SYD', 'ニュージーランド': 'AKL',
  'カナダ': 'YVR', 'メキシコ': 'MEX', 'ブラジル': 'GRU', 'アルゼンチン': 'EZE',
  'ペルー': 'LIM', 'コロンビア': 'BOG',
  // Popular city aliases
  'バリ島': 'DPS', 'バリ': 'DPS',
  'ハワイ': 'HNL', 'ホノルル': 'HNL',
  'ミラノ': 'MXP',
  'バルセロナ': 'BCN',
  'アムステルダム': 'AMS',
  'フランクフルト': 'FRA',
  'イスタンブール': 'IST',
  'クアラルンプール': 'KUL', 'KL': 'KUL',
  'ホーチミン': 'SGN', 'サイゴン': 'SGN',
  'ハノイ': 'HAN',
  'ジャカルタ': 'CGK',
  'マニラ': 'MNL',
  'ケアンズ': 'CNS',
  'シドニー': 'SYD',
  'メルボルン': 'MEL',
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr)
  d.setDate(d.getDate() + days)
  return d.toISOString().split('T')[0]
}

function todayPlus(days: number): string {
  return addDays(new Date().toISOString().split('T')[0], days)
}

// Trailing particles and verb endings: 「へ」「から」「に行きたい」. Kept to a
// closing run of kana plus the handful of kanji that show up in travel verbs, so
// it can never eat part of a place name written in kanji or katakana.
const DECORATION_TAIL = /[぀-ゟ行着発帰向]+$/

/** "バンコクへ" → "バンコク". Returns the input unchanged if stripping empties it. */
function stripDecoration(s: string): string {
  const bare = s.replace(DECORATION_TAIL, '')
  return bare.length > 0 ? bare : s
}

/** Resolve a free-text city fragment to an IATA code. */
function resolveCity(fragment: string): string | null {
  const trimmed = fragment.trim()
  if (!trimmed) return null

  const bare = stripDecoration(trimmed)

  // 0. 空港が複数ある都市（東京＝羽田・成田）。下の表は都市名を1つの空港に決めて
  //    しまうので、必ず先に見る。空港名（羽田・成田など）はここでは一致しない。
  const metro = metroFromName(trimmed) ?? metroFromName(bare)
  if (metro) return metro

  // 1. Full airport DB (English city/airport names, bare IATA codes)
  const fromDB = resolveFromDB(trimmed)
  if (fromDB) return fromDB

  // 1.5. Country name shorthand (e.g. "ケニア" → NBO, "フィリピン" → MNL).
  // Also tried without decoration: 24 of these names live only in this table, so
  // "マレーシアへ" used to miss here and get picked up further down by マレ → MLE
  // (Maldives). Audited 2026-08-16.
  const fromCountry = JP_COUNTRY_IATA[trimmed] ?? JP_COUNTRY_IATA[bare]
  if (fromCountry) return fromCountry

  // 2. Japanese name — exact match (resolves "ミラノ" → MXP, "ナイロビ" → NBO, etc.)
  for (const [jp, iata] of JP_TO_IATA) {
    if (trimmed === jp) return iata
  }

  // 3. Japanese name — the name plus decoration ("香港へ"), or a prefix of one
  //    ("バンコ" while still typing).
  //
  // This used to be a plain substring test, which fired whenever a known name
  // appeared anywhere inside the input — including as a syllable run inside an
  // unrelated place. リマ sits inside キリマンジャロ, so Kilimanjaro resolved to
  // Lima, Peru; マレ sits inside マレーシア, so Malaysia resolved to the Maldives.
  // Matching against the decoration-stripped form keeps every particle case and
  // removes the coincidences (audited 2026-08-16 over 1,420 inputs).
  for (const [jp, iata] of JP_TO_IATA) {
    if (bare === jp || jp.startsWith(trimmed)) return iata
  }

  // 4. AIRPORT_MAP lightweight parser (handles common Japanese city names)
  const p = parseSearchQuery(trimmed)
  const code = p.origin ?? p.destination
  if (code) return code

  // 5. Phonetic/fuzzy fallback
  return resolveAirport(trimmed)
}

/** Extract a usable base date from the full query string. */
function extractBaseDate(query: string): string {
  // Full date (parseDate handles 12月25日, 12/25, ISO, relative)
  const d = parseDate(query)
  if (d) return d
  // Month-only: "7月" → first of that month
  const monthOnly = query.match(/(\d{1,2})月(?!\d)/)
  if (monthOnly) {
    const m = parseInt(monthOnly[1])
    const today = new Date()
    const year = today.getMonth() + 1 > m ? today.getFullYear() + 1 : today.getFullYear()
    return `${year}-${String(m).padStart(2, '0')}-01`
  }
  // Default: 30 days from today
  return todayPlus(30)
}

// ── Multi-city detection ──────────────────────────────────────────────────────

function tryParseMultiCity(query: string): MultiCityParsedQuery | null {
  const passengers = parsePassengers(query)
  const cabinClass = parseCabinClass(query)

  // ── Pattern 1: A→B→C (2+ arrows) ────────────────────────────────────────
  const arrowParts = query.split('→')
  if (arrowParts.length >= 3) {
    const cities: string[] = []
    for (const part of arrowParts) {
      // Strip embedded dates/punctuation before resolving city name
      const cleanPart = part
        .replace(/\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}/g, '')
        .replace(/[,、\s]+/g, ' ')
        .trim()
      const code = resolveCity(cleanPart) ?? resolveCity(part.trim())
      if (code && (cities.length === 0 || cities[cities.length - 1] !== code)) {
        cities.push(code)
      }
    }
    if (cities.length >= 3) {
      const numSegs = cities.length - 1
      // Use explicitly listed dates when count matches number of segments
      const allDates = [...query.matchAll(/(\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2})/g)]
        .map(m => parseDate(m[0]))
        .filter((d): d is string => d !== null)
      const baseDate = allDates[0] ?? extractBaseDate(query)
      const segDates: string[] = allDates.length >= numSegs
        ? allDates.slice(0, numSegs)
        : cities.slice(0, -1).map((_, i) => addDays(baseDate, i * 3))
      const segments: MultiCitySegmentQuery[] = cities.slice(0, -1).map((city, i) => ({
        origin: city,
        destination: cities[i + 1],
        date: segDates[i],
      }))
      return { type: 'multi-city', segments, passengers, cabinClass }
    }
  }

  // ── Pattern 2: 経由 (via) ────────────────────────────────────────────────
  // "東京からバンコク経由でナイロビへ"
  // "12月15日に東京を出発してドバイ経由でロンドンへ"
  // "5月にNYからLA経由でメキシコシティへ、そのまま東京へ帰る"
  const viaMatch = query.match(/(.+?)(?:から|を出発して)(.+?)経由.{0,4}で(.+?)へ/)
  if (viaMatch) {
    // Strip leading date/month prefix so "5月にニューヨーク" → "ニューヨーク"
    const originFrag = viaMatch[1].replace(/^\d{1,2}月(?:\d{1,2}日)?[にへで]?/, '').trim()
    const origin = resolveCity(originFrag) ?? resolveCity(viaMatch[1])
    const via    = resolveCity(viaMatch[2])
    const dest   = resolveCity(viaMatch[3])
    if (origin && via && dest) {
      const baseDate  = extractBaseDate(query)
      const daysMatch = query.match(/(\d+)日間/)
      const totalDays = daysMatch ? parseInt(daysMatch[1]) : null

      // Explicit return leg with a date: "12月28日に東京へ戻る/帰る"
      const returnLegM = query.match(
        /[、，,].*?(\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}).*?(?:に)?(.{1,15}?)(?:へ|に)(?:戻る|もどる|帰る)/
      )
      const returnDate = returnLegM ? parseDate(returnLegM[1]) : null
      const returnCity = (returnLegM ? resolveCity(returnLegM[2]) : null) ?? origin

      // Casual return without a date: "そのまま東京へ帰る", "，東京へ帰る"
      const casualReturnM = !returnDate
        ? (query.match(/(?:そのまま|最後[はに]|そして)([^\d、，,。\s]{1,10}?)(?:へ|に)(?:帰る|帰国|戻る|もどる)/)
           ?? query.match(/[、，,。]\s*([^\d、，,。\s]{1,10}?)(?:へ|に)(?:帰る|帰国|戻る|もどる)/))
        : null
      const casualReturnCity = casualReturnM ? resolveCity(casualReturnM[1]) : null

      const segments: MultiCitySegmentQuery[] = [
        { origin, destination: via, date: baseDate },
        { origin: via, destination: dest, date: addDays(baseDate, 3) },
      ]
      if (returnDate) {
        segments.push({ origin: dest, destination: returnCity, date: returnDate })
      } else if (totalDays) {
        segments.push({ origin: dest, destination: origin, date: addDays(baseDate, totalDays) })
      } else if (casualReturnCity) {
        segments.push({ origin: dest, destination: casualReturnCity, date: addDays(baseDate, 6) })
      }
      return { type: 'multi-city', segments, passengers, cabinClass }
    }
  }

  // ── Pattern 3: Multiple "X泊" stay durations ─────────────────────────────
  // "バンコク3泊、ナイロビ5泊して帰国"
  const nightMatches = [...query.matchAll(/([^\s、，,。→]+?)(\d+)泊/g)]
  if (nightMatches.length >= 2) {
    const originMatch =
      query.match(/([^\s、。→]+?)発(?:で|で)?/) ??
      query.match(/([^\s、。→]+?)から/)
    const origin = originMatch ? resolveCity(originMatch[1]) : null

    const stops: Array<{ city: string; nights: number }> = []
    for (const m of nightMatches) {
      const city = resolveCity(m[1])
      if (city) stops.push({ city, nights: parseInt(m[2]) })
    }

    if (origin && stops.length >= 2) {
      const baseDate = extractBaseDate(query)
      const segments: MultiCitySegmentQuery[] = []
      let prev = origin
      let currentDate = baseDate
      for (const stop of stops) {
        segments.push({ origin: prev, destination: stop.city, date: currentDate })
        prev = stop.city
        currentDate = addDays(currentDate, stop.nights)
      }
      if (query.includes('帰国') || query.includes('帰り')) {
        segments.push({ origin: prev, destination: origin, date: currentDate })
      }
      return { type: 'multi-city', segments, passengers, cabinClass }
    }
  }

  // ── Pattern 4: comma-separated stops + 帰国 ─────────────────────────────────
  // Handles queries the previous patterns miss, e.g.:
  //   "AからB経由でC、Dを回って帰国" → A→B→C→D→A
  //   "AからB、C、Dを経由して帰国"   → A→B→C→D→A

  function buildKaeriSegments(origin: string, stops: string[], baseDate: string, totalDays: number | null): MultiCitySegmentQuery[] {
    const cities = [origin, ...stops]
    const segs: MultiCitySegmentQuery[] = cities.slice(0, -1).map((city, i) => ({
      origin: city,
      destination: cities[i + 1],
      date: addDays(baseDate, i * 3),
    }))
    segs.push({
      origin: cities[cities.length - 1],
      destination: origin,
      date: totalDays
        ? addDays(baseDate, totalDays)
        : addDays(baseDate, cities.length * 3),
    })
    return segs
  }

  function cleanFragment(s: string): string {
    return s.replace(/(?:を回って|を回り|して|へ)\s*$/, '').trim()
  }

  // Case A: "AからB経由でC、D...を回って帰国"
  const mViaComma = query.match(/(.+?)から(.+?)経由で(.+?)帰国/)
  if (mViaComma) {
    const origin = resolveCity(mViaComma[1])
    const afterDe = cleanFragment(mViaComma[3])
    const rawStops = `${mViaComma[2].trim()},${afterDe}`
    const stops = rawStops.split(/[、，,]/).map(s => cleanFragment(s)).filter(Boolean)
      .map(v => resolveCity(v)).filter((c): c is string => !!c)
    if (origin && stops.length >= 2) {
      const baseDate = extractBaseDate(query)
      const daysMatch = query.match(/(\d+)日間/)
      const totalDays = daysMatch ? parseInt(daysMatch[1]) : null
      return {
        type: 'multi-city',
        segments: buildKaeriSegments(origin, stops, baseDate, totalDays),
        passengers,
        cabinClass,
      }
    }
  }

  // Case B: "AからB、C、D...を経由して帰国" / "...を回って帰国"
  const mCommaKaeri = query.match(/(.+?)から(.+?)(?:を経由して|を回って)帰国/)
  if (mCommaKaeri) {
    const origin = resolveCity(mCommaKaeri[1])
    const stops = mCommaKaeri[2].split(/[、，,]/).map(s => s.trim()).filter(Boolean)
      .map(v => resolveCity(v)).filter((c): c is string => !!c)
    if (origin && stops.length >= 1) {
      const baseDate = extractBaseDate(query)
      const daysMatch = query.match(/(\d+)日間/)
      const totalDays = daysMatch ? parseInt(daysMatch[1]) : null
      return {
        type: 'multi-city',
        segments: buildKaeriSegments(origin, stops, baseDate, totalDays),
        passengers,
        cabinClass,
      }
    }
  }

  // ── Pattern 7: "X を出発して A、B、C を順に回り [date] に X へ戻る" ────────
  // Handles comma/と separated stop lists where intermediate stops have no dates.
  // e.g. "3月10日に東京を出発してバンコク、ドバイ、ロンドンを順に回り3月28日に東京へ戻る"
  // Also handles: "AからB、CとDを経由して[date]に戻る"
  {
    const mJunni = query.match(
      /(?:\d{1,2}月\d{1,2}日[にへで])?([^\d、，,。\s]{1,15}?)(?:を出発して|から)(.+?)を(?:順に)?(?:回り|回って|巡り|経由し).*?(\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2})[にへで]?(.{0,15}?)(?:へ|に)(?:戻る|もどる|帰る)/
    )
    if (mJunni) {
      const origin = resolveCity(mJunni[1])
      const stopsText = mJunni[2]
      const returnDate = parseDate(mJunni[3])
      const returnCity = mJunni[4].trim() ? resolveCity(mJunni[4].trim()) : null

      const stops = stopsText
        .split(/[、，,とや]/)
        .map(s => s.trim().replace(/[にへでは]\s*$/, ''))
        .filter(Boolean)
        .map(s => resolveCity(s))
        .filter((c): c is string => !!c)

      if (origin && stops.length >= 1 && returnDate) {
        const finalDest = returnCity ?? origin
        // Departure date = first date in query that is NOT the return date
        const allDates = [...query.matchAll(/(\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2})/g)]
          .map(m => parseDate(m[0]))
          .filter((d): d is string => d !== null && d !== returnDate)
        const depDate = allDates[0] ?? addDays(returnDate, -(stops.length + 1) * 5)

        // Distribute intermediate dates evenly between departure and return
        const totalDays = Math.max(stops.length, Math.round(
          (new Date(returnDate).getTime() - new Date(depDate).getTime()) / (1000 * 60 * 60 * 24),
        ))
        const interval = Math.floor(totalDays / (stops.length + 1))

        const allCities = [origin, ...stops, finalDest]
        const segments: MultiCitySegmentQuery[] = allCities.slice(0, -1).map((city, i) => ({
          origin: city,
          destination: allCities[i + 1],
          date: i === 0 ? depDate
              : i === allCities.length - 2 ? returnDate
              : addDays(depDate, i * interval),
        }))

        return { type: 'multi-city', segments, passengers, cabinClass }
      }
    }
  }

  // ── Pattern 5: Date+city enumeration ─────────────────────────────────────
  // Handles queries where each stop is expressed as "[date] + [city]":
  //   "東京から7月3日にバンコク、7月8日にプラハ、7月14日に東京へ戻る"
  //   "7月3日東京発バンコク経由、7月8日プラハへ、7月14日帰国"
  {
    const DATE_RX = /\d{1,2}月の?\d{1,2}日|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}/

    // Identify departure origin: from "Xから", "[date]X発", or "Xを出発して"
    let dcOrigin: string | null = null
    const fromM = query.match(/^(.{1,15}?)から/)
    if (fromM) dcOrigin = resolveCity(fromM[1].trim())
    if (!dcOrigin) {
      const hatsuM = query.match(/(?:\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2})?(.{1,10}?)発/)
      if (hatsuM?.[1]) dcOrigin = resolveCity(hatsuM[1].trim())
    }
    if (!dcOrigin) {
      const shutsupatsuM = query.match(/([^\d、，,。\s]{1,15}?)を出発して/)
      if (shutsupatsuM?.[1]) dcOrigin = resolveCity(shutsupatsuM[1].trim())
    }

    if (dcOrigin) {
      const chunks = query.split(/[、，,。]/).filter(Boolean)
      const pairs: Array<{ date: string; iata: string }> = []

      for (const chunk of chunks) {
        const dateM = chunk.match(DATE_RX)
        if (!dateM) continue
        const date = parseDate(dateM[0])
        if (!date) continue

        // Return-home keywords → return to origin
        if (/帰国|帰り|帰る|戻る/.test(chunk)) {
          pairs.push({ date, iata: dcOrigin })
          continue
        }

        const cityText = chunk
          .replace(DATE_RX, '')         // remove date token
          .replace(/^.+?から/, '')      // strip "Xから" prefix
          .replace(/出発/g, '')         // remove 出発 before 発-stripping (prevents lazy /^.+?発/ eating city name)
          .replace(/^.+?発/, '')        // strip "X発" prefix (e.g. "東京発")
          .replace(/経由.*$/, '')       // strip "経由..." suffix (keep city before it)
          .replace(/[にへでは]\s*/g, '') // remove Japanese particles
          .replace(/戻る|帰国|帰り|旅程/, '')
          .trim()

        const iata = cityText ? resolveCity(cityText) : null
        if (iata) pairs.push({ date, iata })
      }

      if (pairs.length >= 2) {
        const segments: MultiCitySegmentQuery[] = []
        let prev = dcOrigin
        for (const { date, iata } of pairs) {
          segments.push({ origin: prev, destination: iata, date })
          prev = iata
        }
        // A→B→A with exactly 2 segments is a round-trip; let the round-trip path handle it
        const isRoundTrip = segments.length === 2 && segments[1].destination === dcOrigin
        if (!isRoundTrip && segments.length >= 2) {
          return { type: 'multi-city', segments, passengers, cabinClass }
        }
      }
    }
  }

  // ── Pattern 6: "AからB、CからD" (複数の独立ルート) ───────────────────────
  // "東京からロンドン、パリからニューヨーク"
  {
    const parts = query.split(/[、，,]/)
    if (parts.length >= 2) {
      const baseDate = extractBaseDate(query)
      const segs: MultiCitySegmentQuery[] = []
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i].trim()
        const fromM = part.match(/(.+?)から(.+)/)
        if (!fromM) continue
        const o = resolveCity(fromM[1].trim())
        // strip trailing particles/verbs before resolving destination
        const destFrag = fromM[2]
          .replace(/[へにでは]\s*(?:行く|向かう|出発)?.*$/, '')
          .trim()
        const d = destFrag ? resolveCity(destFrag) : null
        if (o && d && o !== d) {
          segs.push({ origin: o, destination: d, date: parseDate(part) ?? addDays(baseDate, i * 3) })
        }
      }
      if (segs.length >= 2) {
        return { type: 'multi-city', segments: segs, passengers, cabinClass }
      }
    }
  }

  return null
}

// ── Legacy regex parser (fallback) ───────────────────────────────────────────

function toUnifiedLegacy(query: string): UnifiedQuery {
  const multiCity = tryParseMultiCity(query)
  if (multiCity) return toUnifiedMulti(multiCity)

  const parsed = parseSearchQuery(query)

  if (!parsed.origin || !parsed.destination) {
    const SEPARATORS = ['から', '→', '->', '⇒', '〜', '~', '発', ' to ']
    let originFrag = query
    let destFrag = query
    for (const sep of SEPARATORS) {
      const idx = query.indexOf(sep)
      if (idx > 0) {
        originFrag = query.slice(0, idx).trim()
        destFrag   = query.slice(idx + sep.length).trim()
        break
      }
    }
    if (!parsed.origin)      parsed.origin      = resolveFromDB(originFrag) ?? resolveFromDB(query)
    if (!parsed.destination) parsed.destination = resolveFromDB(destFrag)   ?? resolveFromDB(query)
  }

  return toUnified(parsed)
}

// ── LLM parser ────────────────────────────────────────────────────────────────

const VALID_DATE_ROLES = new Set(['departure', 'arrival', 'deadline'])

async function parseWithLLM(query: string): Promise<UnifiedQuery | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return null

  const today = new Date().toISOString().slice(0, 10)
  const exampleYear = today.slice(0, 4)
  const nextMonthDate = new Date()
  nextMonthDate.setMonth(nextMonthDate.getMonth() + 1)
  const nextMonth = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-01`

  const systemPrompt = `航空券検索クエリを解析してJSONで返すAIです。
以下のフォーマットのみで返答してください（説明不要）：
{"type":"one-way"|"round-trip"|"multi-city","legs":[{"origin":"都市名または空港名","destination":"都市名または空港名","date":"YYYY-MM-DD","date_role":"departure"|"arrival"|"deadline"}]}
ルール：
- 2区間でA→B→Aのパターンは round-trip
- 3区間以上はmulti-city
- 日付がない場合は来月の1日を使う（${nextMonth}）
- 成田・羽田・関空・伊丹など特定の空港名が明示された場合は、都市名に置き換えず空港名をそのまま返す（例: 成田空港→成田）
- 今日の日付: ${today}
例：
入力: 成田空港からベトナムへ、7/23出発で7/30に帰る
出力: {"type":"round-trip","legs":[{"origin":"成田","destination":"ホーチミン","date":"${exampleYear}-07-23","date_role":"departure"},{"origin":"ホーチミン","destination":"成田","date":"${exampleYear}-07-30","date_role":"departure"}]}
入力: 7/23に東京からソウルに行き7/30に帰ってくる
出力: {"type":"round-trip","legs":[{"origin":"東京","destination":"ソウル","date":"${exampleYear}-07-23","date_role":"departure"},{"origin":"ソウル","destination":"東京","date":"${exampleYear}-07-30","date_role":"departure"}]}`

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 5000)

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 512,
        system: systemPrompt,
        messages: [{ role: 'user', content: query }],
      }),
      signal: controller.signal,
    })

    if (!res.ok) {
      recordNluFailure('http_error', String(res.status)).catch(() => {})
      return null
    }

    const data = await res.json()
    const text: string = data.content?.[0]?.text ?? ''
    const cleaned = text.replace(/^```(?:json)?\s*/m, '').replace(/```\s*$/m, '').trim()

    let raw: { type?: unknown; legs?: unknown[] }
    try {
      raw = JSON.parse(cleaned)
    } catch {
      const match = cleaned.match(/\{[\s\S]*\}/)
      if (!match) {
        recordNluFailure('json_parse').catch(() => {})
        return null
      }
      try { raw = JSON.parse(match[0]) } catch {
        recordNluFailure('json_parse').catch(() => {})
        return null
      }
    }

    if (!raw.type || !Array.isArray(raw.legs) || raw.legs.length === 0) {
      recordNluFailure('invalid_shape').catch(() => {})
      return null
    }

    const passengers = parsePassengers(query)
    const cabinClass = parseCabinClass(query)

    const legs: UnifiedQuery['legs'] = []
    for (const leg of raw.legs) {
      if (typeof leg !== 'object' || leg === null) {
        recordNluFailure('invalid_shape').catch(() => {})
        return null
      }
      const l = leg as Record<string, unknown>
      const origin = typeof l.origin === 'string' ? (resolveCity(l.origin) ?? l.origin) : ''
      const destination = typeof l.destination === 'string' ? (resolveCity(l.destination) ?? l.destination) : ''
      const date = typeof l.date === 'string' ? l.date : ''
      const date_role = VALID_DATE_ROLES.has(l.date_role as string)
        ? (l.date_role as 'departure' | 'arrival' | 'deadline')
        : 'departure'
      if (!origin || !destination || !date) {
        recordNluFailure('invalid_shape').catch(() => {})
        return null
      }
      legs.push({ origin, destination, date, date_role })
    }

    const type = raw.type as UnifiedQuery['type']
    if (type !== 'one-way' && type !== 'round-trip' && type !== 'multi-city') {
      recordNluFailure('invalid_shape').catch(() => {})
      return null
    }

    return { type, legs, passengers, cabinClass }
  } catch (err) {
    // AbortError = our 5s timeout; anything else is an unexpected fetch/runtime error.
    const detail = err instanceof Error && err.name !== 'AbortError' ? err.name : undefined
    recordNluFailure('timeout', detail).catch(() => {})
    return null
  } finally {
    clearTimeout(timeoutId)
  }
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  const { query } = await request.json()

  if (!query || typeof query !== 'string') {
    return Response.json({ error: 'query is required' }, { status: 400 })
  }

  const llmResult = await parseWithLLM(query)
  if (llmResult) return Response.json(llmResult)

  return Response.json(toUnifiedLegacy(query))
}
