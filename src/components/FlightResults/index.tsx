'use client'

import { useState } from 'react'
import { Plane, Clock, Zap } from 'lucide-react'
import type { CategorizedFlights, FlightResult, SearchQuery, ValidityNote } from '@/types'
import AlertModal from '@/components/AlertModal'
import BookingOptionsPanel from '@/components/BookingOptionsPanel'
import PriceHistoryChart from '@/components/PriceHistoryChart'
import SaleForecastBox from '@/components/SaleForecastBox'
import { airportNameWithin, airportTags } from '@/lib/metro'

interface Props {
  categorized: CategorizedFlights | null
  isLoading: boolean
  error?: string
  query?: SearchQuery | null
  mode?: string
  loadingMessage?: string
}

// ─── Price validity note copy ───────────────────────────────────────────────────
// Kept as constants so wording is easy to tune later. States a position within our
// own observed history — never a prediction.
const VALIDITY_DISCLAIMER =
  '※Tobira自身の観測データに基づく位置情報です。将来の価格を予測するものではありません'

function validityNoteText(note: ValidityNote, query?: SearchQuery | null): string {
  // 羽田・成田をまとめて探したときは、どの空港の記録と比べたかを明記する
  const from = note.basis && query ? airportNameWithin(query.origin, note.basis.origin) : null
  const to = note.basis && query ? airportNameWithin(query.destination, note.basis.destination) : null
  const subject = note.basis
    ? `${from ? `${from}発` : ''}${to ? `${to}着` : ''}の最安値（¥${Math.round(note.basis.price).toLocaleString()}）は、`
    : 'この価格は、'
  const prefix = `${subject}Tobiraが過去${note.spanDays}日間に実測した${note.sampleCount}回の観測の中で`
  // 端のケースは「〜0%の位置」だと不自然。特に percentile=0 は過去最安値更新の瞬間。
  if (note.percentile === 0) return `${prefix}最も安い水準です`
  if (note.percentile === 100) return `${prefix}最も高い水準です`
  if (note.tone === 'high') return `${prefix}高い方から${100 - note.percentile}%の位置です`
  if (note.tone === 'mid') return `${prefix}安い方から${note.percentile}%の位置です（平均的な水準）`
  return `${prefix}安い方から${note.percentile}%の位置です`
}

function ValidityNoteBox({ note, query }: { note: ValidityNote; query?: SearchQuery | null }) {
  // Subtle tone accent, matching the restraint of the existing guidance notes.
  const toneStyle =
    note.tone === 'low'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : note.tone === 'high'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-slate-200 bg-slate-50 text-slate-700'
  return (
    <div className={`rounded-xl border px-4 py-3 ${toneStyle}`}>
      <p className="text-xs font-medium leading-relaxed">{validityNoteText(note, query)}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-gray-400">{VALIDITY_DISCLAIMER}</p>
    </div>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function airlineLogoUrl(iata: string): string {
  return `https://logos.skyscnr.com/images/airlines/favicon/${iata}.png`
}

function formatDurationJa(minutes: number): string {
  if (!minutes) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `${h}時間${m > 0 ? `${m}分` : ''}` : `${m}分`
}

function formatDepDate(iso: string): string {
  const d = new Date(iso)
  const dateStr = d.toLocaleDateString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'Asia/Tokyo',
  })
  const h = d.getHours()
  const m = d.getMinutes()
  if (h === 0 && m === 0) return dateStr
  return `${dateStr} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}発`
}

// ─── Flight card ───────────────────────────────────────────────────────────────
function TpCard({ flight, badge, showBusinessBadge, isOneWay, query }: { flight: FlightResult; badge?: string; showBusinessBadge?: boolean; isOneWay?: boolean; query?: SearchQuery | null }) {
  const [alertOpen, setAlertOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const hasTokens = !!(flight.serpBookingToken || flight.serpDepartureToken)
  const seg = flight.segments[0]
  const hasAirline = !!seg.carrierCode
  const airlineName = hasAirline
    ? (seg.carrierName || seg.carrierCode)
    : (seg.carrierName || '各社最安値')

  return (
    <>
      <div
        className={[
          'flex flex-col sm:flex-row sm:items-center sm:justify-between',
          'gap-4 rounded-2xl border bg-white px-5 py-5',
          'shadow-sm hover:shadow-md transition-all',
          badge ? 'border-indigo-400 ring-2 ring-indigo-100' : 'border-gray-200',
        ].join(' ')}
      >
        <div className="flex items-center gap-3 min-w-0">
          {hasAirline ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={airlineLogoUrl(seg.carrierCode)}
              alt={airlineName}
              className="w-9 h-9 rounded-full object-contain bg-gray-50 shrink-0"
              onError={(e) => {
                const t = e.currentTarget
                t.style.display = 'none'
                const span = document.createElement('span')
                span.textContent = '✈️'
                span.className = 'text-3xl shrink-0'
                t.parentNode?.insertBefore(span, t)
              }}
            />
          ) : (
            <span className="text-3xl shrink-0" aria-hidden="true">🌐</span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-bold text-gray-900 text-base leading-tight">{airlineName}</p>
              {showBusinessBadge && (
                <span className="text-xs bg-amber-500 text-white font-bold rounded-full px-2 py-0.5 shrink-0">
                  ビジネスクラス
                </span>
              )}
              {badge && (
                <span className="text-xs bg-indigo-600 text-white font-bold rounded-full px-2 py-0.5 shrink-0">
                  {badge}
                </span>
              )}
            </div>
            {hasAirline && seg.flightNumber && (
              <p className="text-xs text-gray-400 mt-0.5">{seg.flightNumber}</p>
            )}
            <p className="text-xs text-gray-400 mt-1">{formatDepDate(seg.departingAt)}</p>
            {(query ? airportTags(query.origin, query.destination, flight) : []).length > 0 && (
              <p className="text-xs font-semibold text-gray-700 mt-1">
                {(query ? airportTags(query.origin, query.destination, flight) : []).join(' → ')}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 border-t border-gray-100 pt-3 sm:border-0 sm:pt-0">
          <div>
            <p className="text-xs text-gray-400 leading-none mb-1">
              {isOneWay ? '片道（代表価格）' : '往復合計（代表価格）'}
            </p>
            <p className="text-2xl font-bold text-indigo-700 tabular-nums leading-none">
              ¥{Math.round(flight.totalPrice).toLocaleString()}
            </p>
            {!isOneWay && (
              <p className="text-xs text-gray-400 mt-1">
                片道目安 ¥{Math.round(flight.totalPrice / 2).toLocaleString()}〜
              </p>
            )}
            <p className="text-xs text-gray-400 mt-1 max-w-[16rem]">
              これは目安の価格です。空席状況により変動するため、「予約先を選択」で最新価格をご確認ください
            </p>
            <div className="flex items-center gap-2 mt-1.5 text-xs flex-wrap">
              {flight.stops === 0 ? (
                <span className="flex items-center gap-0.5 text-blue-600 font-semibold">
                  <Zap size={11} />直行便
                </span>
              ) : flight.stops != null ? (
                <span className="text-orange-500 font-medium">
                  {flight.stops}回乗り継ぎ
                </span>
              ) : null}
              {flight.totalDuration > 0 && (
                <span className="flex items-center gap-0.5 text-gray-500">
                  <Clock size={11} />{formatDurationJa(flight.totalDuration)}
                </span>
              )}
            </div>
            <button
              onClick={() => setAlertOpen(true)}
              className="mt-1.5 text-xs text-gray-400 hover:text-indigo-500 flex items-center gap-1 transition-colors"
            >
              🔔 価格アラート登録
            </button>
            {!hasTokens && (
              <p className="text-xs text-gray-400 mt-1">予約サイトはドル表示になります</p>
            )}
          </div>

          {hasTokens ? (
            <button
              onClick={() => setPanelOpen((p) => !p)}
              className="bg-green-500 hover:bg-green-600 text-white font-bold rounded-xl px-6 py-3 transition-colors whitespace-nowrap text-sm shrink-0"
            >
              {panelOpen ? '閉じる ✕' : '予約先を見る'}
            </button>
          ) : (
            <a
              href={flight.bookingLink}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-green-500 hover:bg-green-600 text-white font-bold rounded-xl px-6 py-3 transition-colors whitespace-nowrap text-sm shrink-0"
            >
              今すぐ予約 →
            </a>
          )}
        </div>
      </div>

      {panelOpen && hasTokens && query && (
        <BookingOptionsPanel
          flight={flight}
          query={{
            origin: query.origin,
            destination: query.destination,
            outboundDate: query.departureDate,
            returnDate: query.returnDate,
          }}
          onClose={() => setPanelOpen(false)}
        />
      )}
      {alertOpen && <AlertModal flight={flight} onClose={() => setAlertOpen(false)} />}
    </>
  )
}

// ─── Category section ─────────────────────────────────────────────────────────
interface CategoryConfig {
  key: 'cheapest' | 'cheapestDirect' | 'recommended'
  icon: string
  title: string
  badge: string
  emptyMsg: string
  headerColor: string
}

const CATEGORIES: CategoryConfig[] = [
  {
    key: 'cheapest',
    icon: '💰',
    title: '代表価格',
    badge: '代表',
    emptyMsg: '該当する便が見つかりませんでした',
    headerColor: 'text-indigo-700',
  },
  {
    key: 'cheapestDirect',
    icon: '⚡',
    title: '直行便（代表価格）',
    badge: '直行便',
    emptyMsg: '直行便は見つかりませんでした',
    headerColor: 'text-blue-600',
  },
  {
    key: 'recommended',
    icon: '⭐',
    title: '総合おすすめ',
    badge: 'おすすめ',
    emptyMsg: '該当する便が見つかりませんでした',
    headerColor: 'text-green-600',
  },
]

function CategorySection({
  config,
  flights,
  isElegant,
  isOneWay,
  query,
}: {
  config: CategoryConfig
  flights: FlightResult[]
  isElegant?: boolean
  isOneWay?: boolean
  query?: SearchQuery | null
}) {
  const sorted = isElegant
    ? [...flights].sort((a, b) => a.totalPrice - b.totalPrice)
    : flights

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 px-0.5">
        <span className="text-lg" aria-hidden="true">{config.icon}</span>
        <h2 className={`font-bold text-base ${config.headerColor}`}>{config.title}</h2>
      </div>
      {sorted.length === 0 ? (
        <div className="text-center py-6 text-gray-400 text-sm bg-gray-50 rounded-2xl border border-gray-100">
          {config.emptyMsg}
        </div>
      ) : (
        sorted.map((flight, i) => (
          <TpCard
            key={flight.id}
            flight={flight}
            badge={i === 0 ? config.badge : undefined}
            showBusinessBadge={isElegant}
            isOneWay={isOneWay}
            query={query}
          />
        ))
      )}
    </div>
  )
}

// ─── Loading skeleton ──────────────────────────────────────────────────────────
function Skeleton() {
  return (
    <div className="space-y-6">
      {[...Array(3)].map((_, si) => (
        <div key={si} className="space-y-2">
          <div className="h-5 w-24 bg-gray-200 rounded animate-pulse" />
          {[...Array(3)].map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border border-gray-200 px-5 py-5 animate-pulse">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-gray-200 shrink-0" />
                  <div className="space-y-2">
                    <div className="h-4 w-28 bg-gray-200 rounded" />
                    <div className="h-3 w-20 bg-gray-100 rounded" />
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="space-y-1.5">
                    <div className="h-6 w-24 bg-gray-200 rounded" />
                    <div className="h-3 w-16 bg-gray-100 rounded" />
                  </div>
                  <div className="h-11 w-28 bg-gray-200 rounded-xl" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

// ─── Main export ───────────────────────────────────────────────────────────────
export default function FlightResults({ categorized, isLoading, error, query, mode, loadingMessage }: Props) {
  const hasResults = !!(
    categorized &&
    (categorized.cheapest.length > 0 ||
      categorized.cheapestDirect.length > 0 ||
      categorized.recommended.length > 0)
  )

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center text-red-600">
        <p className="font-semibold">エラーが発生しました</p>
        <p className="text-sm mt-1">{error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
{isLoading ? (
        <>
          {loadingMessage && (
            <p className="text-center text-amber-600 font-semibold text-sm py-2">
              ✈️ {loadingMessage}
            </p>
          )}
          <Skeleton />
        </>
      ) : !hasResults ? (
        <div className="text-center py-16 text-gray-400">
          <Plane size={48} className="mx-auto mb-3 opacity-30" />
          <p className="text-lg font-medium">検索結果がありません</p>
          <p className="text-sm">条件を変えて再検索してください</p>
        </div>
      ) : (
        <>
          <p className="text-sm text-gray-500 px-0.5">
            Powered by Travelpayouts · 最大9件を3カテゴリで表示
          </p>
          {categorized!.priceInsights && (categorized!.priceInsights.typicalPriceRange || (categorized!.priceInsights.priceHistory && categorized!.priceInsights.priceHistory.length >= 2)) && (
            <PriceHistoryChart
              priceHistory={categorized!.priceInsights.priceHistory}
              lowestPrice={categorized!.priceInsights.lowestPrice}
              priceLevel={categorized!.priceInsights.priceLevel}
              estimatedSavings={categorized!.priceInsights.estimatedSavings}
              typicalPriceRange={categorized!.priceInsights.typicalPriceRange}
              origin={query?.origin}
              destination={query?.destination}
            />
          )}
          {/* 位置づけの帯は片道のときだけ出す。
              価格履歴（pricehist:log:*）には片道価格と往復合計が、種類の印なしで
              同じ入れ物に記録されている。往復合計をその分布に当てると必ず高い側に
              寄り、実態とかけ離れた位置づけになる。
              （本番実測 2026-08-15: HND-HAN の同一の71点に対し、片道 ¥38,375 は
                「安い方から13%」、往復合計 ¥80,631 は「高い方から1%」）
              種類ごとに記録・比較を分ける対応が入るまでは、根拠のない位置づけを
              見せずに黙る。判定は価格ラベルの片道/往復と同じ query.returnDate を使う。 */}
          {!query?.returnDate && categorized!.validityNote && (
            <ValidityNoteBox note={categorized!.validityNote} query={query} />
          )}
          {query && <SaleForecastBox categorized={categorized!} query={query} />}
          {CATEGORIES.map((cfg) => (
            <CategorySection
              key={cfg.key}
              config={cfg}
              flights={categorized![cfg.key]}
              isElegant={mode === 'elegant'}
              isOneWay={!query?.returnDate}
              query={query}
            />
          ))}
        </>
      )}
    </div>
  )
}
