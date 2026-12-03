import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Series } from '../../report'
import { niceTicks, useWidth } from './useWidth'

interface Props {
  series: Series[]
  xLabel: string
  yLabel: string
  /** x value to mark with a vertical rule (e.g. the best epoch). */
  marker?: number
  markerLabel?: string
  /** Accessible title and description of the chart. */
  title: string
  desc: string
  /** Upper bound of the y axis; defaults to the data maximum rounded up. */
  yMax?: number
  format?: (v: number) => string
}

const HEIGHT = 260
const M = { top: 16, right: 16, bottom: 44, left: 52 }

/** Multi-series line chart: 2px lines, recessive grid, crosshair + tooltip on hover/keyboard. */
export default function LineChart({
  series,
  xLabel,
  yLabel,
  marker,
  markerLabel,
  title,
  desc,
  yMax,
  format = (v) => v.toFixed(3),
}: Props) {
  const [wrapRef, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const id = useId()
  const xs = series[0]?.points.map((p) => p[0]) ?? []
  if (xs.length === 0) return <p className="muted">No data.</p>

  const xMin = xs[0]
  const xMax = xs[xs.length - 1]
  const yTicks = niceTicks(yMax ?? Math.max(...series.flatMap((s) => s.points.map((p) => p[1]))))
  const yTop = yTicks[yTicks.length - 1]
  const plotW = width - M.left - M.right
  const plotH = HEIGHT - M.top - M.bottom
  const x = (v: number) => M.left + ((v - xMin) / (xMax - xMin || 1)) * plotW
  const y = (v: number) => M.top + plotH - (v / yTop) * plotH
  const xTicks = niceTicks(xMax, Math.max(2, Math.floor(plotW / 70))).filter((t) => t >= xMin && t <= xMax)

  const nearest = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * width
    const v = xMin + ((px - M.left) / plotW) * (xMax - xMin)
    let best = 0
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - v) < Math.abs(xs[best] - v)) best = i
    return best
  }
  const onMove = (e: PointerEvent<SVGSVGElement>) => setHover(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const cur = hover ?? (marker !== undefined ? Math.max(0, xs.indexOf(marker)) : 0)
    setHover(Math.min(xs.length - 1, Math.max(0, cur + (e.key === 'ArrowRight' ? 1 : -1))))
  }
  const hx = hover !== null ? x(xs[hover]) : 0

  return (
    <figure className="chart">
      <ul className="chart-legend" aria-hidden="true">
        {series.map((s, i) => (
          <li key={s.name}>
            <span className={`key-line series-${i + 1}`} />
            {s.name}
          </li>
        ))}
        {marker !== undefined && (
          <li>
            <span className="key-line marker" />
            {markerLabel ?? `x = ${marker}`}
          </li>
        )}
      </ul>
      <div className="chart-plot" ref={wrapRef}>
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-labelledby={`${id}-t ${id}-d`}
          tabIndex={0}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={(e) => {
            // Touch fires pointerleave right after the tap; keep the tapped value visible.
            if (e.pointerType === 'mouse') setHover(null)
          }}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          <title id={`${id}-t`}>{title}</title>
          <desc id={`${id}-d`}>{desc}</desc>
          {yTicks.map((t) => (
            <g key={t}>
              <line className="grid" x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
              <text className="tick" x={M.left - 6} y={y(t)} dy="0.32em" textAnchor="end">
                {Number(t.toFixed(2))}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t} className="tick" x={x(t)} y={M.top + plotH + 16} textAnchor="middle">
              {t}
            </text>
          ))}
          <line className="axis" x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} />
          <text className="axis-label" x={M.left + plotW / 2} y={HEIGHT - 6} textAnchor="middle">
            {xLabel}
          </text>
          <text
            className="axis-label"
            transform={`translate(14 ${M.top + plotH / 2}) rotate(-90)`}
            textAnchor="middle"
          >
            {yLabel}
          </text>
          {marker !== undefined && (
            <line className="marker-rule" x1={x(marker)} x2={x(marker)} y1={M.top} y2={M.top + plotH} />
          )}
          {series.map((s, i) => (
            <polyline
              key={s.name}
              className={`line series-${i + 1}`}
              points={s.points.map(([px, py]) => `${x(px)},${y(py)}`).join(' ')}
            />
          ))}
          {marker !== undefined &&
            series.map((s, i) => {
              const p = s.points.find(([px]) => px === marker)
              return p && <circle key={s.name} className={`dot series-${i + 1}`} cx={x(p[0])} cy={y(p[1])} r={4} />
            })}
          {hover !== null && (
            <g>
              <line className="crosshair" x1={hx} x2={hx} y1={M.top} y2={M.top + plotH} />
              {series.map((s, i) => (
                <circle key={s.name} className={`dot series-${i + 1}`} cx={hx} cy={y(s.points[hover][1])} r={4} />
              ))}
            </g>
          )}
        </svg>
        {hover !== null && (
          <div
            className="chart-tooltip"
            style={hx > width / 2 ? { right: width - hx + 8 } : { left: hx + 8 }}
            role="status"
          >
            <div className="tt-head">
              {xLabel} {xs[hover]}
            </div>
            {series.map((s, i) => (
              <div key={s.name} className="tt-row">
                <span className={`key-line series-${i + 1}`} />
                <strong>{format(s.points[hover][1])}</strong> <span className="muted">{s.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </figure>
  )
}
