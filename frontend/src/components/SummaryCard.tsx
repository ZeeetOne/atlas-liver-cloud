import { Link } from "react-router-dom";
import { confidenceView, formatMl, formatPct } from "../format";
import { SHOW_UNCERTAINTY } from "../features";

interface Props {
  summary: Record<string, unknown> | null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export default function SummaryCard({ summary }: Props) {
  const liver = num(summary?.liver_ml);
  const tumor = num(summary?.tumor_ml);
  const burden = num(summary?.tumor_burden_pct);
  const confidence = SHOW_UNCERTAINTY ? confidenceView(summary) : null;

  return (
    <section className="summary-card" aria-label="Results summary">
      <h2>Summary</h2>
      <dl className="summary-grid">
        <div>
          <dt>Volume liver</dt>
          <dd>{liver === null ? "—" : formatMl(liver)}</dd>
        </div>
        <div>
          <dt>Volume tumor</dt>
          <dd>{tumor === null ? "—" : formatMl(tumor)}</dd>
        </div>
        <div>
          <dt>Tumor burden</dt>
          <dd>{burden === null ? "—" : formatPct(burden)}</dd>
        </div>
      </dl>
      {confidence && (
        <>
          <p className="muted">
            Model confidence (not accuracy): the model's own certainty, not
            whether it is right.
          </p>
          <dl className="confidence">
            <div>
              <dt>Mean confidence</dt>
              <dd>
                liver {confidence.liver}, tumor {confidence.tumor}
              </dd>
              <dd className="hint">
                Average probability the model gave its chosen class, over voxels
                labelled liver or tumor.
              </dd>
            </div>
            <div>
              <dt>Uncertain voxels</dt>
              <dd>{confidence.uncertain}</dd>
              <dd className="hint">
                Share of liver and tumor voxels where the model hesitated
                between classes (shown bright in the uncertainty map).
              </dd>
            </div>
          </dl>
        </>
      )}
      <p className="muted">
        Model: Res-SE-MAB 3D U-Net. See the <Link to="/model">Model page</Link>{" "}
        for evaluation details.
      </p>
    </section>
  );
}
