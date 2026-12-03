import { Link } from 'react-router-dom'
import exampleRaw from '../data/example.json'
import { homeStats } from '../home'
import { report } from '../report'

const stats = homeStats(report, exampleRaw)
const heldout = report.evaluation?.cases.length ?? report.dataset.split.heldout

const CARDS = [
  {
    to: '/dataset',
    title: 'Dataset',
    text: `ATLAS: contrast-enhanced liver MRI of patients with hepatocellular carcinoma, with liver and tumor masks drawn by a radiologist. We used its ${report.dataset.n_cases} openly licensed training cases.`,
  },
  {
    to: '/model',
    title: 'Model',
    text: 'Res-SE-MAB, a 3D U-Net with residual squeeze-and-excitation blocks and multi-scale attention: how it was trained and how it scores on held-out cases.',
  },
  {
    to: '/architecture',
    title: 'Architecture',
    text: 'A serverless pipeline on Google Cloud: Firebase Hosting, Cloud Run, Cloud Storage, Pub/Sub and Firestore, from upload to downloadable mask.',
  },
]

export default function HomePage() {
  const hasDice = stats.liverDice !== '' || stats.tumorDice !== ''
  return (
    <div className="page-wide home">
      <h1>Liver &amp; tumor segmentation from 3D MRI, on Google Cloud</h1>
      <p className="lead">Upload a T1 contrast-enhanced MRI and get a liver + tumor mask.</p>
      <p className="actions">
        <Link to="/upload" className="btn btn-primary">
          Upload a scan
        </Link>
        <Link to="/example" className="btn">
          See an example
        </Link>
      </p>

      {(hasDice || stats.exampleRun) && (
        <section aria-label="Headline numbers">
          <dl className="stats">
            {stats.liverDice && (
              <div>
                <dt>Liver Dice*</dt>
                <dd>{stats.liverDice}</dd>
              </div>
            )}
            {stats.tumorDice && (
              <div>
                <dt>Tumor Dice*</dt>
                <dd>{stats.tumorDice}</dd>
              </div>
            )}
            {stats.exampleRun && (
              <div>
                <dt>Recorded example run (im4)</dt>
                <dd>
                  <Link to="/example" aria-label={`Recorded example run, ${stats.exampleRun}`}>
                    {stats.exampleRun}
                  </Link>
                </dd>
              </div>
            )}
          </dl>
          {hasDice && <p className="muted">* Mean over {heldout} held-out cases, full volume.</p>}
        </section>
      )}

      <div className="cards3">
        {CARDS.map((c) => (
          <section key={c.to} className="card">
            <h2>{c.title}</h2>
            <p>{c.text}</p>
            <Link to={c.to}>Read more →</Link>
          </section>
        ))}
      </div>

      <p className="muted home-note">Research demo for a university course, not for clinical diagnosis.</p>
    </div>
  )
}
