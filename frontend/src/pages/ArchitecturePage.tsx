import { Link } from 'react-router-dom'
import CloudDiagram from '../components/CloudDiagram'

// Values below mirror cloudbuild.yaml, backend settings/routes, firebase.json, infra/lifecycle.json and
// docs/runbook/. Change them there first.

const SERVICES: { name: string; role: string; why: string }[] = [
  {
    name: 'Firebase Hosting',
    role: 'Serves the built React app and rewrites /api/** to the atlas-api service.',
    why: 'Static files from a CDN with no server to run; the browser talks to one domain for both the app and the API.',
  },
  {
    name: 'Cloud Run · atlas-api',
    role: 'Public FastAPI service without PyTorch (1 vCPU, 512 MiB): creates jobs, signs URLs, reports status. Also the internal sweep and DLQ endpoints.',
    why: 'Scales to zero and starts quickly with a small image. Uploads bypass it, so Cloud Run’s 32 MB request limit never applies to scans.',
  },
  {
    name: 'Cloud Run · atlas-worker',
    role: 'Private inference service with PyTorch on CPU (4 vCPU, 16 GiB, 900 s request timeout). Downloads models/best.pt from the bucket when the container starts.',
    why: 'Pay only while a scan is processed; no GPU quota needed. A new model is a new file in the bucket, not a new image.',
  },
  {
    name: 'Cloud Storage',
    role: 'One private bucket: models/best.pt, uploads/{job}/ (scans) and results/{job}/mask.nii.gz.',
    why: 'Signed URLs let the browser upload and download directly; a lifecycle rule deletes user data automatically.',
  },
  {
    name: 'Pub/Sub',
    role: 'Topic atlas-uploads with a push subscription to the worker; dead-letter topic atlas-uploads-dlq; topic atlas-budget for budget alerts.',
    why: 'Decouples upload from processing. When both worker instances are busy, redelivery with exponential backoff acts as a queue at no extra cost.',
  },
  {
    name: 'Firestore',
    role: 'Job documents jobs/{job}, the daily quota counter and the pause switch.',
    why: 'Serverless; a transaction claims each job so it is processed once; a TTL policy deletes old job documents.',
  },
  {
    name: 'Cloud Scheduler',
    role: 'Job atlas-sweep calls atlas-api /internal/sweep every 10 minutes.',
    why: 'Marks stuck jobs as failed: running over 20 minutes, waiting for the upload over 30 minutes, queued over 2 hours.',
  },
  {
    name: 'Cloud Build',
    role: 'Runs cloudbuild.yaml: tests, builds both images, pushes them, deploys both services.',
    why: 'Builds run on Google’s machines, reproducibly from the repository, deploying as a service account with limited rights.',
  },
  {
    name: 'Artifact Registry',
    role: 'Docker repository atlas in europe-west9 holding the atlas-api and atlas-worker images, tagged by build ID.',
    why: 'Private image storage in the same region as Cloud Run.',
  },
  {
    name: 'Budget + kill switch',
    role: 'A Cloud Billing budget notifies Pub/Sub atlas-budget, which triggers the function atlas-killswitch.',
    why: 'When actual cost reaches the budget, the function sets the pause switch (the API refuses new jobs) and stops the push to the worker. Reversible.',
  },
]

export default function ArchitecturePage() {
  return (
    <article className="page-wide architecture-page">
      <h1>Cloud architecture</h1>
      <p className="lead">
        A serverless, event-driven pipeline on Google Cloud: the browser uploads straight to Cloud Storage, an event
        wakes a private PyTorch worker on Cloud Run, and the browser polls a small API for the result.
      </p>

      <section aria-labelledby="overview">
        <h2 id="overview">Overview</h2>
        <CloudDiagram />
      </section>

      <section aria-labelledby="life">
        <h2 id="life">Life of one job</h2>
        <ol className="steps">
          <li>
            <strong>Create the job.</strong> The browser sends <code>POST /api/jobs</code> with the file name and size;
            Firebase Hosting forwards it to atlas-api. The API checks that the service is not paused, the extension
            (.nii or .nii.gz), the size limit, the number of active jobs and the daily quota, creates{' '}
            <code>jobs/{'{id}'}</code> in Firestore and returns a V4 signed upload URL valid for 15 minutes.
          </li>
          <li>
            <strong>Upload directly.</strong> The browser PUTs the scan to <code>uploads/{'{id}'}/</code> in Cloud
            Storage. The file never passes through the API; a signed size-range header lets Cloud Storage itself reject
            oversized files.
          </li>
          <li>
            <strong>Confirm.</strong> The browser calls <code>POST /api/jobs/{'{id}'}/uploaded</code>; the API checks
            that the object exists and has the announced size, and marks the job queued.
          </li>
          <li>
            <strong>Event.</strong> Cloud Storage publishes an <code>OBJECT_FINALIZE</code> notification for{' '}
            <code>uploads/</code> to the Pub/Sub topic atlas-uploads.
          </li>
          <li>
            <strong>Push to the worker.</strong> The subscription pushes the message to the private atlas-worker with an
            OIDC token. Cloud Run checks that the caller may invoke the service; the worker code checks the token&rsquo;s
            audience and email again.
          </li>
          <li>
            <strong>Process.</strong> The worker claims the job in a Firestore transaction, then downloads,
            preprocesses, runs inference, postprocesses and uploads <code>results/{'{id}'}/mask.nii.gz</code> with a
            summary. Its 2xx response acknowledges the message. Measured stage times are shown on the{' '}
            <Link to="/example">recorded example run</Link>.
          </li>
          <li>
            <strong>Poll and view.</strong> The browser polls <code>GET /api/jobs/{'{id}'}</code> every 3 seconds. When
            the job is done, the API returns signed download URLs valid for 1 hour, and NiiVue loads the scan and mask
            straight from Cloud Storage.
          </li>
        </ol>
      </section>

      <section aria-labelledby="why">
        <h2 id="why">Why these services</h2>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Service</th>
                <th scope="col">Role here</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {SERVICES.map((s) => (
                <tr key={s.name}>
                  <th scope="row">{s.name}</th>
                  <td>{s.role}</td>
                  <td>{s.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="security">
        <h2 id="security">Security & data</h2>
        <ul>
          <li>
            <strong>Private bucket.</strong> Uniform bucket-level access and public access prevention; nothing in it is
            public.
          </li>
          <li>
            <strong>Short-lived signed URLs.</strong> V4 URLs for one object each: 15 minutes to upload, 1 hour to
            download. They are signed through IAM, without any key file.
          </li>
          <li>
            <strong>Private worker.</strong> atlas-worker does not allow unauthenticated calls; only the Pub/Sub invoker
            service account may call it, and the code verifies the OIDC token. The internal endpoints of atlas-api are
            checked the same way.
          </li>
          <li>
            <strong>Least privilege.</strong> One service account per component (api, worker, Pub/Sub invoker, kill
            switch), each with only the roles it needs; the API can only touch <code>uploads/</code> and{' '}
            <code>results/</code>.
          </li>
          <li>
            <strong>Automatic deletion.</strong> A bucket lifecycle rule deletes <code>uploads/</code> and{' '}
            <code>results/</code> objects 7 days after creation, and a Firestore TTL policy deletes job documents 7
            days after the job was created. Both can run up to a day late.
          </li>
          <li>
            <strong>Data.</strong> The ATLAS scans are anonymised. This is a research demo, not a medical device.
          </li>
        </ul>
      </section>

      <section aria-labelledby="scaling">
        <h2 id="scaling">Scaling & cost controls</h2>
        <dl className="facts">
          <dt>Scale to zero</dt>
          <dd>No instances run while idle; the first request after a pause pays a cold start.</dd>
          <dt>Max instances</dt>
          <dd>worker 2, api 3</dd>
          <dt>Jobs per worker instance</dt>
          <dd>1 (concurrency 1); extra jobs wait in Pub/Sub</dd>
          <dt>Upload limit</dt>
          <dd>200 MB per scan</dd>
          <dt>Daily quota</dt>
          <dd>10 jobs per day (shared Firestore counter)</dd>
          <dt>Active jobs</dt>
          <dd>At most 4 at once</dd>
          <dt>Budget</dt>
          <dd>
            Budget alert with kill switch. It is a soft limit: billing data arrives hours late, so the limits above
            carry the load in between.
          </dd>
          <dt>Processing time</dt>
          <dd>
            Depends on the scan; see the measured stages of the <Link to="/example">recorded example run</Link>.
          </dd>
        </dl>
      </section>

      <section aria-labelledby="cicd">
        <h2 id="cicd">CI/CD</h2>
        <ul>
          <li>
            <strong>GitHub Actions</strong> on every pull request and push to main: backend tests, kill-switch tests,
            frontend tests and build.
          </li>
          <li>
            <strong>Cloud Build trigger atlas-deploy</strong>, started from main: unit tests → build the two images →
            push them to Artifact Registry → deploy atlas-api and atlas-worker to Cloud Run.
          </li>
          <li>
            <strong>Frontend</strong>: built with Vite and deployed with <code>firebase deploy --only hosting</code>.
          </li>
        </ul>
      </section>
    </article>
  )
}
