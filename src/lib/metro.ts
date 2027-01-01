// 空港が複数ある都市の扱い。「東京から」を羽田だけに決めつけると、成田発の直行便が
// 丸ごと抜ける（2027-01-01 本番実測: 東京→セブの直行便が0件だった）。
// 空港名が明示されたとき（羽田から／成田から）は、ここを通らず、その空港だけを探す。
//
// 画面側からも読むので、重い import をしないこと。

interface Metro {
  name: string
  // 先頭が代表空港。複数空港をまとめて探せない検索元と、過去の価格記録に使う。
  airports: string[]
}

const METROS: Record<string, Metro> = {
  TYO: { name: '東京', airports: ['HND', 'NRT'] },
  OSA: { name: '大阪', airports: ['KIX', 'ITM'] },
}

const METRO_BY_NAME: Record<string, string> = {
  東京: 'TYO', tokyo: 'TYO',
  大阪: 'OSA', osaka: 'OSA',
}

const AIRPORT_SHORT_NAMES: Record<string, string> = {
  HND: '羽田', NRT: '成田', KIX: '関西', ITM: '伊丹',
}

export function metroFromName(name: string): string | null {
  return METRO_BY_NAME[name.trim().toLowerCase()] ?? null
}

/** 都市に属する空港。都市コードでなければ、そのコードだけを返す。 */
export function airportsOf(code: string): string[] {
  return METROS[code.toUpperCase()]?.airports ?? [code]
}

export function isMetro(code: string): boolean {
  return code.toUpperCase() in METROS
}

export function primaryAirport(code: string): string {
  return airportsOf(code)[0]
}

/** Google Flights は複数空港をカンマ区切りで1回の検索にまとめられる。 */
export function toGoogleFlightsId(code: string): string {
  return airportsOf(code).join(',')
}

/** 「東京（羽田・成田）」。都市コードでなければ、そのまま返す。 */
export function placeLabel(code: string): string {
  const metro = METROS[code.toUpperCase()]
  if (!metro) return code
  return `${metro.name}（${metro.airports.map((a) => AIRPORT_SHORT_NAMES[a] ?? a).join('・')}）`
}

/** 都市の中のどの空港か。その都市の空港でなければ null。 */
export function airportNameWithin(metroCode: string, airport: string): string | null {
  if (!isMetro(metroCode) || !airportsOf(metroCode).includes(airport)) return null
  return AIRPORT_SHORT_NAMES[airport] ?? airport
}

/** 「成田発」「羽田着」。東京・大阪のように空港をまとめて探したときだけ返す。 */
export function airportTags(
  origin: string,
  destination: string,
  flight: { segments: { origin: string; destination: string }[] } | null | undefined,
): string[] {
  const segments = flight?.segments ?? []
  const from = airportNameWithin(origin, segments[0]?.origin ?? '')
  const to = segments.map((s) => airportNameWithin(destination, s.destination)).find((n) => n)
  return [from && `${from}発`, to && `${to}着`].filter((t): t is string => !!t)
}
