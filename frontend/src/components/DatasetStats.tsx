import BarChart from './charts/BarChart'
import { countsToBars, histogram, report } from '../report'

/** Statistics of our copy of the dataset, all from model-report.json (moved from the Model page). */
export default function DatasetStats() {
  const { dataset } = report
  const { spacing } = dataset

  return (
    <>
      <h3>Acquisition</h3>
      <div className="chart-grid">
        <div>
          <h4>Scanner model</h4>
          <BarChart
            bars={countsToBars(dataset.scanners)}
            title="Cases per scanner model"
            desc="Number of cases acquired on each MRI scanner model."
          />
        </div>
        <div>
          <h4>Sequence</h4>
          <BarChart
            bars={countsToBars(dataset.sequences)}
            title="Cases per MRI sequence"
            desc="Number of cases per T1 sequence name."
          />
        </div>
        <div>
          <h4>Contrast phase</h4>
          <BarChart
            bars={countsToBars(dataset.phases)}
            title="Cases per contrast phase"
            desc="Number of cases per contrast-agent phase."
          />
        </div>
      </div>
      <p className="muted">Counts of cases, from the dataset&rsquo;s patient information file.</p>

      <h3>Voxel spacing</h3>
      <div className="table-scroll">
        <table className="data-table num">
          <thead>
            <tr>
              <th scope="col">Axis</th>
              <th scope="col">Min (mm)</th>
              <th scope="col">Max (mm)</th>
            </tr>
          </thead>
          <tbody>
            {(['z', 'y', 'x'] as const).map((a) => (
              <tr key={a}>
                <th scope="row">{a}</th>
                <td>{spacing[a].min}</td>
                <td>{spacing[a].max}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Before inference every volume is resampled to 3.0 × 1.04 × 1.04 mm (z×y×x).</p>

      <h3>Liver and tumor size per case</h3>
      <p>Computed from the ground-truth labels of all {dataset.cases.length} cases.</p>
      <div className="chart-grid">
        <div>
          <h4>Liver volume (mL)</h4>
          <BarChart
            bars={histogram(
              dataset.cases.map((c) => c.liver_ml),
              250,
              ' mL',
              true,
            )}
            title="Histogram of liver volume"
            desc="Number of cases per 250 mL liver-volume bin."
            labelWidth={110}
          />
        </div>
        <div>
          <h4>Tumor burden (% of liver + tumor)</h4>
          <BarChart
            bars={histogram(
              dataset.cases.map((c) => c.burden_pct),
              5,
              '%',
            )}
            title="Histogram of tumor burden"
            desc="Number of cases per 5-percentage-point tumor-burden bin."
            labelWidth={80}
          />
        </div>
      </div>
      <p className="muted">Bar length is the number of cases in each bin.</p>
      <details className="breakdown">
        <summary>Per-case volumes as a table</summary>
        <div className="table-scroll">
          <table className="data-table num">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Liver (mL)</th>
                <th scope="col">Tumor (mL)</th>
                <th scope="col">Tumor burden</th>
                <th scope="col" className="text">
                  Split
                </th>
              </tr>
            </thead>
            <tbody>
              {dataset.cases.map((c) => (
                <tr key={c.id}>
                  <td>{c.id}</td>
                  <td>{c.liver_ml.toFixed(0)}</td>
                  <td>{c.tumor_ml.toFixed(1)}</td>
                  <td>{c.burden_pct.toFixed(1)}%</td>
                  <td className="text">{c.split === 'heldout' ? 'held out' : 'train'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}
