import { formatMl, formatPct } from '../format'

interface Props {
  summary: Record<string, unknown> | null
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export default function SummaryCard({ summary }: Props) {
  const liver = num(summary?.liver_ml)
  const tumor = num(summary?.tumor_ml)
  const burden = num(summary?.tumor_burden_pct)

  return (
    <section className="summary-card" aria-label="Results summary">
      <h2>Summary</h2>
      <dl className="summary-grid">
        <div>
          <dt>Volume liver</dt>
          <dd>{liver === null ? '-' : formatMl(liver)}</dd>
        </div>
        <div>
          <dt>Volume tumor</dt>
          <dd>{tumor === null ? '-' : formatMl(tumor)}</dd>
        </div>
        <div>
          <dt>Tumor burden</dt>
          <dd>{burden === null ? '-' : formatPct(burden)}</dd>
        </div>
      </dl>
      <p className="muted">
        Model: Res-SE-MAB 3D U-Net. Validation Dice: liver 94.9%, tumor 58.8% (1 validation case).
        Tumors tend to be under-segmented.
      </p>
    </section>
  )
}
