import { useId } from 'react'

const W = 1120
const H = 650
const NH = 48 // main node height
const SH = 40 // side-lane node height

type NodeProps = { x: number; y: number; w: number; h?: number; label: string; sub?: string; kind?: string }

function Node({ x, y, w, h = NH, label, sub, kind = '' }: NodeProps) {
  return (
    <g>
      <rect className={kind ? `cd-box cd-${kind}` : 'cd-box'} x={x} y={y} width={w} height={h} rx={2} />
      <text className="cd-label" x={x + w / 2} y={sub ? y + h / 2 - 3 : y + h / 2} dy={sub ? undefined : '0.35em'} textAnchor="middle">
        {label}
      </text>
      {sub && (
        <text className="cd-sub" x={x + w / 2} y={y + h / 2 + 13} textAnchor="middle">
          {sub}
        </text>
      )}
    </g>
  )
}

function Edge({ d, arrow, both = false }: { d: string; arrow: string; both?: boolean }) {
  return <path className="cd-link" d={d} markerEnd={arrow} markerStart={both ? arrow : undefined} />
}

function EdgeLabel({ x, y, text, anchor = 'middle' }: { x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end' }) {
  return (
    <text className="cd-edge" x={x} y={y} textAnchor={anchor}>
      {text}
    </text>
  )
}

/** Side-lane row: a lane name on the left, then boxes joined by arrows. */
function Lane({ y, name, nodes, arrow }: { y: number; name: string; nodes: { x: number; w: number; label: string; sub?: string }[]; arrow: string }) {
  return (
    <g>
      <text className="cd-lane" x={16} y={y + SH / 2} dy="0.35em">
        {name}
      </text>
      {nodes.map((n, i) => (
        <g key={n.label}>
          <Node x={n.x} y={y} w={n.w} h={SH} label={n.label} sub={n.sub} kind="side" />
          {i > 0 && <Edge d={`M${nodes[i - 1].x + nodes[i - 1].w},${y + SH / 2} H${n.x}`} arrow={arrow} />}
        </g>
      ))}
    </g>
  )
}

// Main lane geometry.
const ROW1 = 70
const ROW2 = 200
const ROW3 = 330
const browser = { x: 16, w: 110 }
const hosting = { x: 176, w: 146 }
const api = { x: 420, w: 210 }
const firestore = { x: 860, w: 210 }
const storage = { x: 374, w: 340 }
const worker = { x: 810, w: 296 }
const pubsub = { x: 470, w: 210 }
const REGION = { x: 364, y: 30, w: 746, h: 248 }

/** The deployed GCP system: request path, event path and the operational side lanes. */
export default function CloudDiagram() {
  const id = useId().replace(/[^\w-]/g, '')
  const arrow = `url(#${id}-arrow)`
  const mid = (n: { x: number; w: number }) => n.x + n.w / 2
  const sideTop = 440
  return (
    <figure className="figure">
      <svg viewBox={`0 0 ${W} ${H}`} className="cloud-diagram" role="img" aria-labelledby={`${id}-t ${id}-d`}>
        <title id={`${id}-t`}>Cloud architecture of ATLAS Liver Cloud on Google Cloud</title>
        <desc id={`${id}-d`}>
          The browser loads the static app from Firebase Hosting, which forwards /api requests to the Cloud Run service
          atlas-api. atlas-api creates a job document in Firestore and returns a signed URL; the browser uploads the scan
          directly to the private Cloud Storage bucket under uploads/. Cloud Storage publishes an OBJECT_FINALIZE event
          to the Pub/Sub topic atlas-uploads, which pushes it with an OIDC token to the private Cloud Run service
          atlas-worker (PyTorch on CPU). The worker reads the model from models/, writes the mask to results/ and the
          job status to Firestore; the browser polls atlas-api for the status. Cloud Run, Cloud Storage and Firestore
          are in europe-west9 (Paris). Side lanes: Cloud Build builds images into Artifact Registry and deploys them to
          Cloud Run; Cloud Scheduler calls the sweep endpoint of atlas-api; Pub/Sub sends dead-lettered messages to
          atlas-api; a billing budget notifies Pub/Sub, which triggers the kill-switch function.
        </desc>
        <defs>
          <marker id={`${id}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path className="cd-head" d="M0,0 L10,5 L0,10 z" />
          </marker>
        </defs>

        {/* Region */}
        <rect className="cd-region" x={REGION.x} y={REGION.y} width={REGION.w} height={REGION.h} rx={2} />
        <text className="cd-region-label" x={REGION.x + 10} y={REGION.y + 18}>
          europe-west9 (Paris)
        </text>

        {/* Row 1: request path */}
        <Node {...browser} y={ROW1} label="Browser" sub="React + NiiVue" />
        <Node {...hosting} y={ROW1} label="Firebase Hosting" sub="static SPA" />
        <Node {...api} y={ROW1} label="Cloud Run · atlas-api" sub="FastAPI, no PyTorch" kind="main" />
        <Node {...firestore} y={ROW1} label="Firestore · jobs" sub="status per job" />

        <Edge d={`M${browser.x + browser.w},${ROW1 + NH / 2} H${hosting.x}`} arrow={arrow} both />
        <EdgeLabel x={(browser.x + browser.w + hosting.x) / 2} y={ROW1 + NH / 2 - 7} text="HTTPS" />
        <Edge d={`M${hosting.x + hosting.w},${ROW1 + NH / 2} H${api.x}`} arrow={arrow} />
        <EdgeLabel x={(hosting.x + hosting.w + api.x) / 2} y={ROW1 + NH / 2 - 7} text="/api/** rewrite" />
        <Edge d={`M${api.x + api.w},${ROW1 + NH / 2} H${firestore.x}`} arrow={arrow} both />
        <EdgeLabel x={(api.x + api.w + firestore.x) / 2} y={ROW1 + NH / 2 - 7} text="create job · read status" />

        {/* Row 2: storage and worker */}
        <Node {...storage} y={ROW2} label="Cloud Storage (uploads/ · results/ · models/)" sub="private bucket" />
        <Node {...worker} y={ROW2} label="Cloud Run · atlas-worker (PyTorch CPU)" sub="private · 1 job per instance" kind="main" />

        {/* Browser uploads straight to the bucket with a signed URL. */}
        <Edge d={`M${mid(browser)},${ROW1 + NH} V${ROW2 + NH / 2} H${storage.x}`} arrow={arrow} />
        <EdgeLabel x={mid(browser) + 8} y={ROW2 + NH / 2 - 7} text="signed URL PUT (direct upload)" anchor="start" />

        <Edge d={`M${worker.x},${ROW2 + NH / 2} H${storage.x + storage.w}`} arrow={arrow} both />
        <EdgeLabel x={(storage.x + storage.w + worker.x) / 2} y={ROW2 + NH / 2 - 7} text="model · mask" />
        <Edge d={`M${mid(firestore) + 40},${ROW2} V${ROW1 + NH}`} arrow={arrow} />
        <EdgeLabel x={mid(firestore) + 48} y={(ROW1 + NH + ROW2) / 2 + 4} text="status, summary" anchor="start" />

        {/* Row 3: the event path (Pub/Sub is a global service, drawn outside the region box). */}
        <Node {...pubsub} y={ROW3} label="Pub/Sub · atlas-uploads" sub="topic + push subscription" />
        <Edge d={`M${mid(pubsub)},${ROW2 + NH} V${ROW3}`} arrow={arrow} />
        <EdgeLabel x={mid(pubsub) + 8} y={(ROW2 + NH + ROW3) / 2 + 4} text="OBJECT_FINALIZE (uploads/)" anchor="start" />
        <Edge d={`M${pubsub.x + pubsub.w},${ROW3 + NH / 2} H${mid(worker)} V${ROW2 + NH}`} arrow={arrow} />
        <EdgeLabel x={(pubsub.x + pubsub.w + mid(worker)) / 2} y={ROW3 + NH / 2 - 7} text="push · OIDC token" />

        {/* Side lanes */}
        <line className="cd-rule" x1={16} x2={W - 16} y1={sideTop - 26} y2={sideTop - 26} />
        <text className="cd-lane" x={16} y={sideTop - 34}>
          Operations
        </text>
        <Lane
          y={sideTop}
          name="Deploy"
          arrow={arrow}
          nodes={[
            { x: 180, w: 170, label: 'Cloud Build', sub: 'cloudbuild.yaml' },
            { x: 410, w: 190, label: 'Artifact Registry', sub: 'repo atlas' },
            { x: 660, w: 200, label: 'Cloud Run', sub: 'atlas-api · atlas-worker' },
          ]}
        />
        <Lane
          y={sideTop + 52}
          name="Stuck jobs"
          arrow={arrow}
          nodes={[
            { x: 180, w: 170, label: 'Cloud Scheduler', sub: 'every 10 minutes' },
            { x: 410, w: 190, label: 'sweep', sub: 'atlas-api /internal/sweep' },
          ]}
        />
        <Lane
          y={sideTop + 104}
          name="Failed messages"
          arrow={arrow}
          nodes={[
            { x: 180, w: 170, label: 'Pub/Sub DLQ', sub: 'atlas-uploads-dlq' },
            { x: 410, w: 190, label: 'atlas-api', sub: '/internal/dlq → job failed' },
          ]}
        />
        <Lane
          y={sideTop + 156}
          name="Cost guard"
          arrow={arrow}
          nodes={[
            { x: 180, w: 170, label: 'Budget', sub: 'billing alert' },
            { x: 410, w: 190, label: 'Pub/Sub', sub: 'atlas-budget' },
            { x: 660, w: 200, label: 'kill-switch function', sub: 'pauses the service' },
          ]}
        />
      </svg>
      <figcaption>
        The dashed box marks the request and processing path in europe-west9 (Paris): Cloud Run, Cloud Storage and
        Firestore. Firebase Hosting serves the app from Google&rsquo;s global CDN. The operations lanes are not drawn by
        region; Artifact Registry and the kill-switch function are also in europe-west9. On narrow screens, scroll the
        figure sideways.
      </figcaption>
    </figure>
  )
}
