import { useId } from 'react'
import type { Bar } from '../../report'
import { useWidth } from './useWidth'

interface Props {
  bars: Bar[]
  /** Appended to each value label, e.g. " cases". */
  unit?: string
  title: string
  desc: string
  /** Width reserved for category labels on the left. */
  labelWidth?: number
}

const ROW = 26
const BAR = 16
const VALUE_ROOM = 64

/** Single-series horizontal bar chart: bars grow from one baseline, value at the tip, label on the left. */
export default function BarChart({ bars, unit = '', title, desc, labelWidth = 132 }: Props) {
  const [wrapRef, width] = useWidth<HTMLDivElement>()
  const id = useId()
  const max = Math.max(1, ...bars.map((b) => b.value))
  const plotW = Math.max(40, width - labelWidth - VALUE_ROOM)
  const height = bars.length * ROW + 4

  return (
    <figure className="chart">
      <div className="chart-plot" ref={wrapRef}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-t ${id}-d`}>
          <title id={`${id}-t`}>{title}</title>
          <desc id={`${id}-d`}>{desc}</desc>
          <line className="axis" x1={labelWidth} x2={labelWidth} y1={0} y2={height} />
          {bars.map((b, i) => {
            const cy = i * ROW + ROW / 2 + 2
            const w = (b.value / max) * plotW
            const r = Math.min(4, w / 2, BAR / 2)
            const x0 = labelWidth
            const top = cy - BAR / 2
            // Square at the baseline, 4px rounded data end.
            const d =
              w > 0
                ? `M${x0},${top} H${x0 + w - r} A${r},${r} 0 0 1 ${x0 + w},${top + r} V${top + BAR - r} A${r},${r} 0 0 1 ${x0 + w - r},${top + BAR} H${x0} Z`
                : ''
            return (
              <g key={b.label} className="bar-row">
                <title>{`${b.label}: ${b.value}${unit}`}</title>
                <rect className="hit" x={0} y={i * ROW} width={width} height={ROW} />
                <text className="tick" x={labelWidth - 8} y={cy} dy="0.32em" textAnchor="end">
                  {b.label}
                </text>
                {d && <path className="bar series-1" d={d} />}
                <text className="value" x={x0 + w + 6} y={cy} dy="0.32em">
                  {b.value}
                  {unit}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </figure>
  )
}
