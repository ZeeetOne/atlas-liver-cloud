import ArchitectureDiagram from '../components/ArchitectureDiagram'
import BarChart from '../components/charts/BarChart'
import LineChart from '../components/charts/LineChart'
import {
  README_IM4,
  countsToBars,
  diceSeries,
  evaluationRows,
  formatPct,
  hasBothEmptyTumorCase,
  histogram,
  lossSeries,
  report,
  type ConfigItem,
} from '../report'

const CONFIG_ROWS: [key: string, label: string][] = [
  ['patch', 'Patch size (z×y×x)'],
  ['batch', 'Batch size'],
  ['iters', 'Iterations per epoch'],
  ['lr', 'Initial learning rate'],
  ['lr_schedule', 'Learning-rate schedule'],
  ['planned_epochs', 'Planned epochs'],
  ['loss', 'Loss'],
  ['hardware', 'Hardware'],
]

function formatValue(v: unknown): string {
  return Array.isArray(v) ? v.join('×') : String(v)
}

function ConfigRow({ label, item }: { label: string; item?: ConfigItem }) {
  if (!item) return null
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>
        {formatValue(item.value)}
        {item.note && <div className="muted">{item.note}</div>}
      </td>
      <td className="muted">{item.source}</td>
    </tr>
  )
}

export default function ModelPage() {
  const { training, dataset, evaluation } = report
  const evalRows = evaluationRows(report)
  const readme = evaluation?.readme_im4 ?? README_IM4
  const heldout = dataset.cases.filter((c) => c.split === 'heldout').map((c) => c.id)
  const generated = report.generated_at.slice(0, 10)
  const { spacing } = dataset

  return (
    <article className="model-page">
      <h1>The model</h1>
      <p className="muted">
        Report generated {generated} from the training log, the dataset labels and checkpoint{' '}
        <code>best.pt</code> (epoch {report.model_epoch}).
      </p>

      <section aria-labelledby="overview">
        <h2 id="overview">Overview</h2>
        <p>
          The service runs a 3D segmentation network on contrast-enhanced T1 MRI of the abdomen. For every voxel it
          predicts one of three labels:
        </p>
        <ul className="label-list">
          <li>
            <span className="swatch" style={{ background: 'var(--border)' }} /> 0 · background
          </li>
          <li>
            <span className="swatch liver" /> 1 · liver (green in the viewer)
          </li>
          <li>
            <span className="swatch tumor" /> 2 · liver tumor (red in the viewer)
          </li>
        </ul>
        <p>
          The model was trained in the Deep Learning part of this project on the ATLAS 2023 dataset; the cloud
          service uses the finished checkpoint as is, without retraining.
        </p>
        <p className="note">
          <strong>Not for clinical diagnosis.</strong> This is a student project. The output has not been validated for
          clinical use and must not guide any medical decision.
        </p>
      </section>

      <section aria-labelledby="architecture">
        <h2 id="architecture">Architecture: Res-SE-MAB U-Net 3D</h2>
        <ArchitectureDiagram />
        <ul>
          <li>
            <strong>Res-SE block</strong>: two 3×3×3 convolutions with instance norm and LeakyReLU, a
            squeeze-and-excitation step that re-weights channels (reduction 6), and a residual shortcut.
          </li>
          <li>
            <strong>Multi-scale attention block (MAB)</strong>: four parallel 3×3×3 convolutions with dilation 1, 2, 4
            and 8 (different receptive fields), concatenated, then channel attention and spatial attention. Used as
            the 512-channel bottleneck and once more (32 channels) before the output.
          </li>
          <li>
            <strong>Decoder</strong>: 2× transposed convolution, concatenation with the encoder feature map of the same
            size (skip connection), then a Res-SE block. A 1×1×1 convolution gives 3 class scores; softmax turns them
            into probabilities.
          </li>
        </ul>
        <h3>Compared with the baseline 3D U-Net</h3>
        <p>
          The baseline is a plain 3D U-Net with three pooling levels (64-128-256 channels, 256 at the bottleneck) and
          two plain convolutions per block: no residual shortcuts, no squeeze-and-excitation, no attention. On the one
          case reported in the reference README (im4), Res-SE-MAB scores higher on both labels, most clearly on tumor
          (see <a href="#evaluation">Evaluation</a>). The cloud service serves Res-SE-MAB only.
        </p>
      </section>

      <section aria-labelledby="training">
        <h2 id="training">Training setup</h2>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Setting</th>
                <th scope="col">Value</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {CONFIG_ROWS.map(([key, label]) => (
                <ConfigRow key={key} label={label} item={training.config[key]} />
              ))}
              <tr>
                <th scope="row">Epochs logged</th>
                <td>{training.epochs_logged}</td>
                <td className="muted">log.csv</td>
              </tr>
              <tr>
                <th scope="row">Best epoch (served checkpoint)</th>
                <td>{training.best_epoch}</td>
                <td className="muted">log.csv, highest mean validation Dice; equals the best.pt epoch</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted">
          Sources named &ldquo;train.py defaults&rdquo; are per training script defaults: the log does not record
          them, so they assume the run used the defaults.
        </p>
      </section>

      <section aria-labelledby="curves">
        <h2 id="curves">Training curves</h2>
        <h3>Loss per epoch</h3>
        <LineChart
          series={lossSeries()}
          xLabel="Epoch"
          yLabel="Loss (CE + Dice)"
          marker={training.best_epoch}
          markerLabel={`Best epoch (${training.best_epoch})`}
          title="Training and validation loss per epoch"
          desc={`Train and validation loss for ${training.epochs_logged} logged epochs; best epoch ${training.best_epoch} is marked.`}
        />
        <h3>Validation Dice per epoch</h3>
        <LineChart
          series={diceSeries()}
          xLabel="Epoch"
          yLabel="Validation Dice"
          yMax={1}
          marker={training.best_epoch}
          markerLabel={`Best epoch (${training.best_epoch})`}
          title="Validation Dice for liver and tumor per epoch"
          desc={`Patch-level validation Dice for liver and tumor over ${training.epochs_logged} epochs; best epoch ${training.best_epoch} is marked.`}
        />
        <p className="note">
          These are <strong>patch-level validation Dice</strong> scores from the training log: Dice pooled over
          48×192×224 patches sampled (fixed seed) from the reference run&rsquo;s validation data, not over whole
          volumes. Here liver
          means label 1 only (liver parenchyma), unlike the whole-liver definition in the evaluation. Full-volume
          results are in <a href="#evaluation">Evaluation</a>. Hover or focus a chart and use the arrow keys to read
          values per epoch.
        </p>
        <details className="breakdown">
          <summary>Training log as a table</summary>
          <div className="table-scroll">
            <table className="data-table num">
              <thead>
                <tr>
                  <th scope="col">Epoch</th>
                  <th scope="col">LR</th>
                  <th scope="col">Train loss</th>
                  <th scope="col">Val loss</th>
                  <th scope="col">Dice liver (label 1)</th>
                  <th scope="col">Dice tumor</th>
                  <th scope="col">Seconds</th>
                </tr>
              </thead>
              <tbody>
                {training.log.map((r) => (
                  <tr key={r.epoch} className={r.epoch === training.best_epoch ? 'highlight' : undefined}>
                    <td>{r.epoch}</td>
                    <td>{r.lr}</td>
                    <td>{r.train_loss.toFixed(3)}</td>
                    <td>{r.val_loss.toFixed(3)}</td>
                    <td>{r.dice_liver.toFixed(3)}</td>
                    <td>{r.dice_tumor.toFixed(3)}</td>
                    <td>{r.seconds}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section aria-labelledby="dataset">
        <h2 id="dataset">Dataset</h2>
        <p>
          ATLAS 2023 (Tumor and Liver Automatic Segmentation): {dataset.n_cases} contrast-enhanced T1 MRI volumes of
          patients with hepatocellular carcinoma, with expert liver and tumor labels. License: {dataset.licence}.
        </p>
        <p className="citation">
          {dataset.citation.text}{' '}
          <a href={dataset.citation.doi} target="_blank" rel="noreferrer">
            {dataset.citation.doi}
          </a>
        </p>
        <h3>Split</h3>
        <p>
          {dataset.split.train} cases for training, {dataset.split.heldout} held out ({heldout.join(', ')}).
        </p>
        <p>
          The reference run&rsquo;s <code>split.json</code> lists {dataset.split.train} training cases and only im4 as
          validation, while the reference README describes 8 validation cases. Training reads only the training list,
          so all {dataset.split.heldout} held-out cases above were never used for training, whatever their validation
          role was. The validation Dice in the training curves comes from the reference run&rsquo;s own validation
          patches.
        </p>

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
                  <th scope="col" className="text">Split</th>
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
      </section>

      <section aria-labelledby="evaluation">
        <h2 id="evaluation">Evaluation on held-out cases</h2>
        {evaluation && evalRows ? (
          <>
            <p>
              The same pipeline code the cloud service runs, executed locally on CPU (report generated {generated})
              on the full volumes of the {evaluation.cases.length} held-out cases and compared with the ground-truth
              labels, in the original image geometry.
            </p>
            <ul className="muted">
              <li>
                <strong>Liver (incl. tumor)</strong>: the whole liver, labels 1 + 2. This is the official ATLAS
                definition used by the challenge evaluation script, so it is directly comparable with the README im4
                numbers below.
              </li>
              <li>
                <strong>Tumor</strong>: label 2.
              </li>
              <li>
                <strong>Liver parenchyma</strong>: label 1 only (liver without tumor); a secondary metric.
              </li>
              <li>
                Dice in percent; &ldquo;±&rdquo; is the population standard deviation over the{' '}
                {evaluation.cases.length} cases.
                {hasBothEmptyTumorCase(evaluation) &&
                  ' When a case has no tumor in both the label and the prediction, its tumor Dice counts as 100%.'}
              </li>
            </ul>
            <div className="table-scroll">
              <table className="data-table num">
                <thead>
                  <tr>
                    <th scope="col">Case</th>
                    <th scope="col">Dice liver (incl. tumor)</th>
                    <th scope="col">Dice tumor</th>
                    <th scope="col" className="secondary">Dice liver parenchyma</th>
                    <th scope="col">Tumor true (mL)</th>
                    <th scope="col">Tumor predicted (mL)</th>
                  </tr>
                </thead>
                <tbody>
                  {evalRows.cases.map((c) => (
                    <tr key={c.id}>
                      <td>{c.id}</td>
                      <td>{c.diceLiver}</td>
                      <td>{c.diceTumor}</td>
                      <td className="secondary">{c.diceParenchyma}</td>
                      <td>{c.tumorTrue}</td>
                      <td>{c.tumorPred}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Mean ± std</th>
                    <td>{evalRows.mean.diceLiver}</td>
                    <td>{evalRows.mean.diceTumor}</td>
                    <td className="secondary">{evalRows.mean.diceParenchyma}</td>
                    <td />
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        ) : (
          <p className="note">Evaluation results not generated yet.</p>
        )}

        <h3>im4, from the reference README</h3>
        <p className="muted">
          A single case, reported by the reference project for both models. Kept separate from the table above and
          not part of its mean.
        </p>
        <div className="table-scroll">
          <table className="data-table num">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Dice liver (incl. tumor)</th>
                <th scope="col">Dice tumor</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Baseline 3D U-Net</th>
                <td>{formatPct(readme.baseline.liver)}</td>
                <td>{formatPct(readme.baseline.tumor)}</td>
              </tr>
              <tr>
                <th scope="row">Res-SE-MAB (served)</th>
                <td>{formatPct(readme.resmab.liver)}</td>
                <td>{formatPct(readme.resmab.tumor)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="limitations">
        <h2 id="limitations">Limitations</h2>
        <ul>
          <li>
            <strong>Tumor under-segmentation.</strong> The model tends to miss tumor tissue: on im4 tumor recall is
            about 0.45, so less than half of the true tumor voxels are found. Tumor volumes are likely underestimated.
          </li>
          <li>
            <strong>Small, single-challenge dataset.</strong> {dataset.n_cases} volumes from one challenge; scanners,
            sequences and contrast phases outside this mix may perform worse.
          </li>
          <li>
            <strong>Patch-level vs full-volume metrics.</strong> The training curves use patch-level Dice, which is
            not directly comparable with the full-volume numbers in the evaluation.
          </li>
          <li>
            <strong>CPU inference time.</strong> The cloud service runs on CPU only; inference takes about 2–4 minutes
            per volume on Cloud Run.
          </li>
          <li>
            <strong>Not for clinical use.</strong> No clinical validation; for education and demonstration only.
          </li>
        </ul>
      </section>
    </article>
  )
}
