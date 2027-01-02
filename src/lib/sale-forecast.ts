// 過去のセール開始日から「次のセールが近いか」の目安を出す。純粋関数のみ（通信なし）。
//
// 根拠: 2024〜25年の日程だけで2026年を予測し、実際と照合した検証（2027-01-02）。
// - ANA: 「毎年同じ日」では当たらず、前回の開始からの経過日数が手がかりになった。
// - セブパシフィック: 大型セールは3月初め・10月上旬・11月上旬が3年連続。
// - JAL: 時期がばらつくため対象外。
// 日付は民間サイトとニュース記事によるもの。新しいセールが始まったら ANA_LAST_SALE を更新する。

export interface SaleForecast {
  airline: string
  /** 色分け用。soon=高め / mid=半々以下 / low=低い / live=開催中 */
  tone: 'live' | 'soon' | 'mid' | 'low'
  label: string
  headline: string
  basis: string
  /** 検索した日程に対する注意。無ければ null */
  caution: string | null
}

interface ForecastInput {
  origin: string
  destination: string
  departureDate: string // YYYY-MM-DD
  today: string // YYYY-MM-DD（JST）
  hasAna: boolean
}

const ANA_LAST_SALE = { start: '2026-11-25', end: '2026-11-30' }
// これ以上空いたら、日程の更新漏れの疑いがあるので何も出さない（過去の最長は51日）
const ANA_STALE_DAYS = 60
// 過去のANAセールは、開始から搭乗対象の初日まで最大で約8週間あった
const ANA_BOARDING_LEAD_DAYS = 55

// 2026年の実測: その日から10日以内に次のセールが始まった割合
const ANA_LEVELS = [
  { minDays: 21, tone: 'soon', label: '可能性は高め', range: '3週間以上たった日', rate: 58 },
  { minDays: 14, tone: 'mid', label: '可能性は中くらい', range: '2〜3週間の日', rate: 33 },
  { minDays: 0, tone: 'low', label: '可能性は低め', range: '2週間未満の日', rate: 10 },
] as const

// 日本〜フィリピン線の大型セール（基本運賃 片道100〜300円）。
// start/end は開始日の幅、boarding は過去3年の搭乗対象月の最初と最後。
const CEBU_WINDOWS = [
  { start: '03-02', end: '03-07', when: '3月初め', from: { year: 0, md: '07-01' }, to: { year: 1, md: '03-31' }, boarding: '7月〜翌年3月' },
  { start: '10-06', end: '10-10', when: '10月上旬', from: { year: 1, md: '02-01' }, to: { year: 1, md: '09-30' }, boarding: '翌年2月〜9月' },
  { start: '11-06', end: '11-11', when: '11月上旬', from: { year: 1, md: '02-01' }, to: { year: 1, md: '10-31' }, boarding: '翌年2月〜10月' },
]
const CEBU_NOTICE_DAYS = 60
const CEBU_DESTINATIONS = new Set(['MNL', 'CEB', 'CRK'])

const JAPAN_AIRPORTS = new Set(
  'AGJ AKJ AOJ ASJ AXJ AXT CTS DNA FKJ FKS FSZ FUJ FUK GAJ HAC HHE HIJ HIW HKD HNA HND HSG HTR IBR IEJ IKI ISG ITM IWJ IWK IWO IZO KCZ KIJ KIX KJP KKJ KKX KMI KMJ KMQ KOJ KTD KUH KUM MBE MMB MMD MMJ MMY MSJ MUS MYE MYJ NGO NGS NJA NKM NRT NTQ OBO OGN OIM OIR OIT OKA OKD OKE OKI OKJ OKO ONJ OSA QGU QUT RBJ RIS RNJ SDJ SDS SHB SHI SHM SPK SYO TAK TJH TKN TKS TNE TOY TRA TSJ TTJ TYO UBJ UEO UKB WKJ YGJ'.split(' '),
)

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

function monthDay(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${Number(m)}月${Number(d)}日`
}

function anaForecast({ departureDate, today }: ForecastInput): SaleForecast | null {
  const elapsed = daysBetween(ANA_LAST_SALE.start, today)
  if (elapsed < 0 || elapsed > ANA_STALE_DAYS) return null
  if (today <= ANA_LAST_SALE.end) {
    return {
      airline: 'ANA',
      tone: 'live',
      label: '開催中',
      headline: `国際線タイムセールを${monthDay(ANA_LAST_SALE.end)}まで開催しています`,
      basis: '対象の路線と搭乗日は、ANAの公式サイトで確認してください。',
      caution: null,
    }
  }
  const level = ANA_LEVELS.find((l) => elapsed >= l.minDays)!
  return {
    airline: 'ANA',
    tone: level.tone,
    label: level.label,
    headline:
      level.tone === 'low'
        ? '次の国際線タイムセールは、まだ先になりそうです'
        : '10日以内に、国際線タイムセールが始まるかもしれません',
    basis: `前回の開始（${monthDay(ANA_LAST_SALE.start)}）から${elapsed}日たちました。2026年は、前回から${level.range}のうち${level.rate}%で、10日以内に次のセールが始まりました。`,
    caution:
      daysBetween(today, departureDate) < ANA_BOARDING_LEAD_DAYS
        ? '出発日が近いため、セールを待っても対象外になることがあります。'
        : null,
  }
}

function cebuForecast({ departureDate, today }: ForecastInput): SaleForecast | null {
  const year = Number(today.slice(0, 4))
  const next = [year, year + 1]
    .flatMap((y) => CEBU_WINDOWS.map((w) => ({ ...w, y })))
    .find((w) => `${w.y}-${w.end}` >= today)!
  if (daysBetween(today, `${next.y}-${next.start}`) > CEBU_NOTICE_DAYS) return null
  const eligible =
    departureDate >= `${next.y + next.from.year}-${next.from.md}` &&
    departureDate <= `${next.y + next.to.year}-${next.to.md}`
  return {
    airline: 'セブパシフィック航空',
    tone: eligible ? 'soon' : 'low',
    label: eligible ? '3年連続で開催' : 'この日程は対象外かも',
    headline: `${next.when}に、大型セールが始まるかもしれません`,
    basis: `2024〜2026年は3年とも${next.when}に始まりました（基本運賃は片道100〜300円。燃油・諸税は別）。`,
    caution: eligible
      ? null
      : `過去の対象は${next.boarding}の出発でした。今回の日程では、このセールを待つ必要はなさそうです。`,
  }
}

/** 検索結果に添えるセール時期の目安。当てはまるものが無ければ空配列。 */
export function getSaleForecasts(input: ForecastInput): SaleForecast[] {
  if (!JAPAN_AIRPORTS.has(input.origin) || JAPAN_AIRPORTS.has(input.destination)) return []
  const list = [
    input.hasAna ? anaForecast(input) : null,
    CEBU_DESTINATIONS.has(input.destination) ? cebuForecast(input) : null,
  ]
  return list.filter((f): f is SaleForecast => f !== null)
}
