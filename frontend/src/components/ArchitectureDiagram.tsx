import { useId } from 'react'

const W = 820
const H = 430
const BW = 170
const BH = 44
const FEATURES = [32, 64, 128, 256]
const SIZES = ['48×192×224', '24×96×112', '12×48×56', '6×24×28']
const rowY = (l: number) => 82 + 70 * l
const encX = (l: number) => 60 + 40 * l
const decX = (l: number) => W - 60 - 40 * l - BW
const BN = { x: 300, y: rowY(4), w: 220 }

function Box({ x, y, w = BW, kind, lines }: { x: number; y: number; w?: number; kind: string; lines: string[] }) {
  return (
    <g>
      <rect className={`arch-box ${kind}`} x={x} y={y} width={w} height={BH} rx={6} />
      {lines.map((t, i) => (
        <text
          key={t}
          className={i === 0 ? 'arch-title' : 'arch-sub'}
          x={x + w / 2}
          y={y + (lines.length === 1 ? BH / 2 : 17 + i * 15)}
          dy={lines.length === 1 ? '0.32em' : undefined}
          textAnchor="middle"
        >
          {t}
        </text>
      ))}
    </g>
  )
}

/** Block diagram of Res-SE-MAB U-Net 3D, drawn from our `ResSEMABUNet3D` definition (patch-sized shapes). */
export default function ArchitectureDiagram() {
  const id = useId().replace(/[^\w-]/g, '')
  const arrow = `url(#${id}-arrow)`
  return (
    <div className="arch-scroll">
      <svg viewBox={`0 0 ${W} ${H}`} className="arch" role="img" aria-labelledby={`${id}-t ${id}-d`}>
        <title id={`${id}-t`}>Res-SE-MAB U-Net 3D architecture</title>
        <desc id={`${id}-d`}>
          A U-shaped network. Encoder: four Res-SE blocks with 32, 64, 128 and 256 channels, each followed by 2×
          max-pooling. Bottleneck: a multi-scale attention block with 512 channels. Decoder: four levels, each a 2×
          transposed convolution, concatenation with the encoder skip connection, and a Res-SE block with 256, 128,
          64 and 32 channels. A final multi-scale attention block with 32 channels and a 1×1×1 convolution give 3
          classes, turned into probabilities by softmax.
        </desc>
        <defs>
          <marker id={`${id}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path className="arch-head" d="M0,0 L10,5 L0,10 z" />
          </marker>
        </defs>

        <Box x={encX(0)} y={12} kind="io" lines={['Input patch', '1 × 48×192×224 (z×y×x)']} />
        <line className="arch-link" x1={encX(0) + BW / 2} y1={12 + BH} x2={encX(0) + BW / 2} y2={rowY(0)} markerEnd={arrow} />

        <Box x={decX(0)} y={12} kind="io" lines={['Softmax · 3 classes', 'background / liver / tumor']} />

        {FEATURES.map((f, l) => {
          const ex = encX(l)
          const dx = decX(l)
          const y = rowY(l)
          return (
            <g key={f}>
              <Box x={ex} y={y} kind="res" lines={[`Res-SE block · ${f}`, SIZES[l]]} />
              <Box x={dx} y={y} kind="res" lines={[`Res-SE block · ${f}`, SIZES[l]]} />
              <line className="arch-link skip" x1={ex + BW} y1={y + BH / 2} x2={dx} y2={y + BH / 2} markerEnd={arrow} />
              {l === 0 && (
                <text className="arch-sub" x={(ex + BW + dx) / 2} y={y + BH / 2 - 6} textAnchor="middle">
                  skip connection (concatenate)
                </text>
              )}
              {l < 3 && (
                <>
                  <line className="arch-link" x1={ex + BW / 2} y1={y + BH} x2={ex + BW / 2} y2={rowY(l + 1)} markerEnd={arrow} />
                  <line className="arch-link" x1={dx + BW / 2} y1={rowY(l + 1)} x2={dx + BW / 2} y2={y + BH} markerEnd={arrow} />
                </>
              )}
            </g>
          )
        })}
        <text className="arch-sub" x={encX(0) + BW / 2 + 8} y={rowY(0) + BH + 17}>
          max-pool ↓2
        </text>
        <text className="arch-sub" x={decX(0) + BW / 2 - 8} y={rowY(0) + BH + 17} textAnchor="end">
          transposed conv ↑2
        </text>

        {/* Decoder output -> final MAB + 1x1x1 conv -> softmax */}
        <line className="arch-link" x1={decX(0) + BW / 2} y1={rowY(0)} x2={decX(0) + BW / 2} y2={12 + BH} markerEnd={arrow} />
        <text className="arch-sub" x={decX(0) + BW / 2 - 8} y={rowY(0) - 8} textAnchor="end">
          final MAB · 32, 1×1×1 conv
        </text>

        <Box x={BN.x} y={BN.y} w={BN.w} kind="mab" lines={['Multi-scale attention · 512', '3×12×14 bottleneck']} />
        <path
          className="arch-link"
          d={`M${encX(3) + BW / 2},${rowY(3) + BH} V${BN.y + BH / 2} H${BN.x}`}
          markerEnd={arrow}
        />
        <path
          className="arch-link"
          d={`M${BN.x + BN.w},${BN.y + BH / 2} H${decX(3) + BW / 2} V${rowY(3) + BH}`}
          markerEnd={arrow}
        />
      </svg>
    </div>
  )
}
