import { CalendarClock } from 'lucide-react'
import type { CategorizedFlights, SearchQuery } from '@/types'
import { getSaleForecasts, type SaleForecast } from '@/lib/sale-forecast'
import { toJstDateString } from '@/lib/date-jst'

const TONE_STYLE: Record<SaleForecast['tone'], string> = {
  live: 'bg-rose-600 text-white',
  soon: 'bg-emerald-100 text-emerald-800',
  mid: 'bg-amber-100 text-amber-800',
  low: 'bg-slate-100 text-slate-600',
}

interface Props {
  categorized: CategorizedFlights
  query: SearchQuery
}

export default function SaleForecastBox({ categorized, query }: Props) {
  const hasAna = [...categorized.cheapest, ...categorized.cheapestDirect, ...categorized.recommended]
    .some((f) => f.segments.some((s) => s.carrierCode === 'NH' || s.carrierName === 'ANA'))
  const forecasts = getSaleForecasts({
    origin: query.origin,
    destination: query.destination,
    departureDate: query.departureDate,
    today: toJstDateString(new Date().getTime()),
    hasAna,
  })
  if (forecasts.length === 0) return null

  return (
    <section className="rounded-2xl border border-gray-200 bg-white px-5 py-4 shadow-sm">
      <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900">
        <CalendarClock size={18} className="text-indigo-600" aria-hidden="true" />
        航空会社のセール時期の目安
      </h2>
      <ul className="mt-1 divide-y divide-gray-100">
        {forecasts.map((f) => (
          <li key={f.airline} className="py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-gray-900">{f.airline}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${TONE_STYLE[f.tone]}`}>{f.label}</span>
            </div>
            <p className="mt-1 text-sm leading-relaxed text-gray-800">{f.headline}</p>
            <p className="mt-1 text-xs leading-relaxed text-gray-500">{f.basis}</p>
            {f.caution && <p className="mt-1 text-xs font-semibold leading-relaxed text-amber-700">{f.caution}</p>}
          </li>
        ))}
      </ul>
      <p className="border-t border-gray-100 pt-3 text-[11px] leading-relaxed text-gray-500">
        ※過去の開催日をもとにした目安です。開催や値下がりを約束するものではなく、対象の路線も回によって違います。待つ間に値上がりすることもあります。
      </p>
    </section>
  )
}
