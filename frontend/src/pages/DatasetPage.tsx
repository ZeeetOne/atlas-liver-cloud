import { Link } from 'react-router-dom'
import DatasetStats from '../components/DatasetStats'
import split from '../data/split.json'
import { report } from '../report'

const OFFICIAL_SITE = 'https://atlas-challenge.u-bourgogne.fr/dataset'
const LICENCE_URL = 'https://creativecommons.org/licenses/by-nc-sa/4.0/'

export default function DatasetPage() {
  const { dataset } = report
  const { citation } = dataset

  return (
    <article className="model-page dataset-page">
      <h1>Dataset</h1>
      <p className="lead">
        The model was trained on ATLAS, an openly licensed liver MRI dataset with liver and tumor masks.
      </p>
      <p className="muted">
        About, Acquisition, Annotations and the official split describe the full official dataset (90 patients), as
        published on the{' '}
        <a href={OFFICIAL_SITE} target="_blank" rel="noreferrer">
          official ATLAS site
        </a>
        . The section &ldquo;Our copy&rdquo; describes only the {dataset.n_cases} training cases this project used.
      </p>

      <section aria-labelledby="about">
        <h2 id="about">About ATLAS</h2>
        <p>
          ATLAS (A Tumor and Liver Automatic Segmentation) is the dataset of the MICCAI 2023 challenge of the same
          name. It consists of real-world clinical MRI acquisitions of patients with hepatocellular carcinoma (HCC),
          largely from the University Hospital of Dijon, France.
        </p>
      </section>

      <section aria-labelledby="acquisition">
        <h2 id="acquisition">Acquisition</h2>
        <dl className="facts">
          <dt>Modality</dt>
          <dd>T1-weighted contrast-enhanced MRI (gadolinium contrast agent)</dd>
          <dt>Sequence</dt>
          <dd>Transversal 3D ultrafast gradient echo, fat-saturated</dd>
          <dt>Scanners</dt>
          <dd>Siemens and GE scanners at 1.5 T and 3 T</dd>
          <dt>Contrast phase</dt>
          <dd>One phase per exam, usually a post-contrast phase, rarely non-contrast</dd>
          <dt>Slices per volume</dt>
          <dd>44–136</dd>
          <dt>In-plane resolution</dt>
          <dd>0.68–1.41 mm</dd>
          <dt>Slice thickness</dt>
          <dd>2–4 mm</dd>
        </dl>
      </section>

      <section aria-labelledby="annotations">
        <h2 id="annotations">Annotations</h2>
        <p>
          Liver and tumor masks were delineated manually by an experienced MRI radiologist. Images and masks are NIfTI
          files. The mask labels are the ones our model predicts:
        </p>
        <ul className="label-list">
          <li>
            <span className="swatch" style={{ background: 'var(--border)' }} /> 0 · background
          </li>
          <li>
            <span className="swatch liver" /> 1 · liver
          </li>
          <li>
            <span className="swatch tumor" /> 2 · tumor
          </li>
        </ul>
      </section>

      <section aria-labelledby="splits">
        <h2 id="splits">Splits</h2>
        <h3>Official</h3>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Set</th>
                <th scope="col">Patients</th>
                <th scope="col">Acquired</th>
                <th scope="col">Labels</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Training</th>
                <td>60</td>
                <td>2012–2020</td>
                <td>Released with the images</td>
              </tr>
              <tr>
                <th scope="row">Test</th>
                <td>30</td>
                <td>2020–2023</td>
                <td>Released only via the challenge</td>
              </tr>
            </tbody>
          </table>
        </div>
        <h3>This project</h3>
        <p>
          We split the {split.train.length + split.heldout.length} official training cases into{' '}
          {split.train.length} for training and {split.heldout.length} held out ({split.heldout.join(', ')}). The
          held-out cases are used for the{' '}
          <Link to="/model#evaluation">evaluation on the Model page</Link>.
        </p>
        <p>
          The reference run&rsquo;s <code>split.json</code> lists {dataset.split.train} training cases and only im4 as
          validation, while the reference README describes 8 validation cases. Training reads only the training list,
          so all {dataset.split.heldout} held-out cases above were never used for training, whatever their validation
          role was. The validation Dice in the training curves comes from the reference run&rsquo;s own validation
          patches.
        </p>
      </section>

      <section aria-labelledby="our-copy">
        <h2 id="our-copy">Our copy: the {dataset.n_cases} training cases</h2>
        <p className="muted">
          Everything in this section is computed from our copy of the {dataset.n_cases} official training cases only
          (the dataset&rsquo;s patient information file and the ground-truth labels), not from the full 90-patient
          dataset.
        </p>
        <DatasetStats />
      </section>

      <section aria-labelledby="licence">
        <h2 id="licence">Licence &amp; citation</h2>
        <p>
          ATLAS is distributed under the{' '}
          <a href={LICENCE_URL} target="_blank" rel="noreferrer">
            {dataset.licence}
          </a>{' '}
          licence. If you use the data, credit the dataset and cite the paper:
        </p>
        <p className="citation">
          {citation.text}{' '}
          <a href={citation.doi} target="_blank" rel="noreferrer">
            {citation.doi}
          </a>
        </p>
        <p>
          Dataset page:{' '}
          <a href={OFFICIAL_SITE} target="_blank" rel="noreferrer">
            {OFFICIAL_SITE}
          </a>
        </p>
        <p className="muted">The data are anonymised. The cloud bucket holding our copy is private.</p>
      </section>
    </article>
  )
}
