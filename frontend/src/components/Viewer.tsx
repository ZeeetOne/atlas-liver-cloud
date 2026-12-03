import { useEffect, useRef, useState } from 'react'
import { Niivue, SLICE_TYPE } from '@niivue/niivue'
import type { NVImage } from '@niivue/niivue'

interface Props {
  inputUrl: string
  maskUrl: string
  /** Entropy map (uint8 0–100); without it the overlay switch is hidden. */
  uncertaintyUrl?: string
}

type Overlay = 'segmentation' | 'uncertainty'

const MASK_IDX = 1
const UNC_IDX = 2
/** Heat colormap that stays readable on the black stage (orange to yellow); values <= cal_min are transparent. */
const UNC_COLORMAP = 'warm'
const UNC_CAL_MIN = 10
const UNC_CAL_MAX = 100

const MODES: { label: string; type: SLICE_TYPE }[] = [
  { label: 'Axial', type: SLICE_TYPE.AXIAL },
  { label: 'Coronal', type: SLICE_TYPE.CORONAL },
  { label: 'Sagittal', type: SLICE_TYPE.SAGITTAL },
  { label: 'Multiplanar', type: SLICE_TYPE.MULTIPLANAR },
  { label: '3D', type: SLICE_TYPE.RENDER },
]

const OVERLAYS: { label: string; value: Overlay }[] = [
  { label: 'Segmentation', value: 'segmentation' },
  { label: 'Uncertainty', value: 'uncertainty' },
]

/** Show only the chosen overlay at the given opacity; the other one gets opacity 0. */
function applyOverlay(nv: Niivue, active: Overlay, opacity: number) {
  nv.setOpacity(MASK_IDX, active === 'segmentation' ? opacity : 0)
  if (nv.volumes[UNC_IDX]) nv.setOpacity(UNC_IDX, active === 'uncertainty' ? opacity : 0)
}

const LOAD_ERROR = 'Failed to load the image. Please reload the page.'

/** Label colormap: 0 transparent, 1 green (liver), 2 red (tumor); hidden labels get alpha 0. */
function labelColormap(showLiver: boolean, showTumor: boolean) {
  return {
    R: [0, 0, 255],
    G: [0, 200, 0],
    B: [0, 0, 0],
    A: [0, showLiver ? 255 : 0, showTumor ? 255 : 0],
    I: [0, 1, 2],
    labels: ['background', 'liver', 'tumor'],
  }
}

export default function Viewer({ inputUrl, maskUrl, uncertaintyUrl }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const nvRef = useRef<Niivue | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<SLICE_TYPE>(SLICE_TYPE.AXIAL)
  const [opacity, setOpacity] = useState(0.5)
  const [showLiver, setShowLiver] = useState(true)
  const [showTumor, setShowTumor] = useState(true)
  const [overlay, setOverlay] = useState<Overlay>('segmentation')
  const hasUncertainty = Boolean(uncertaintyUrl)
  const active: Overlay = hasUncertainty ? overlay : 'segmentation'

  // Latest control values, so the load effect applies them without re-running.
  const controls = useRef({ mode, opacity, showLiver, showTumor, active })
  useEffect(() => {
    controls.current = { mode, opacity, showLiver, showTumor, active }
  })

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    // A fresh canvas per effect run: a canvas whose WebGL context was lost on cleanup cannot be reused (StrictMode re-runs effects).
    const canvas = document.createElement('canvas')
    stage.prepend(canvas)
    let cancelled = false
    const nv = new Niivue({ backColor: [0, 0, 0, 1], isColorbar: false })
    setLoading(true)
    setError(null)

    async function init() {
      try {
        await nv.attachToCanvas(canvas)
        const volumes: Parameters<Niivue['loadVolumes']>[0] = [
          { url: inputUrl, name: 'input.nii.gz' },
          { url: maskUrl, name: 'mask.nii.gz', opacity: 0 },
        ]
        if (uncertaintyUrl) {
          volumes.push({
            url: uncertaintyUrl,
            name: 'uncertainty.nii.gz',
            opacity: 0,
            colormap: UNC_COLORMAP,
            cal_min: UNC_CAL_MIN,
            cal_max: UNC_CAL_MAX,
          })
        }
        await nv.loadVolumes(volumes)
        if (cancelled) return
        const mask: NVImage | undefined = nv.volumes[MASK_IDX]
        if (!mask) throw new Error('mask not loaded')
        const c = controls.current
        mask.setColormapLabel(labelColormap(c.showLiver, c.showTumor))
        const unc: NVImage | undefined = nv.volumes[UNC_IDX]
        if (uncertaintyUrl) {
          if (!unc) throw new Error('uncertainty not loaded')
          unc.cal_min = UNC_CAL_MIN
          unc.cal_max = UNC_CAL_MAX
        }
        applyOverlay(nv, c.active, c.opacity)
        nv.setSliceType(c.mode)
        nv.updateGLVolume()
        nvRef.current = nv
        setLoading(false)
      } catch {
        if (!cancelled) {
          setError(LOAD_ERROR)
          setLoading(false)
        }
      }
    }
    init()

    return () => {
      cancelled = true
      nvRef.current = null
      try {
        nv.cleanup()
        nv.gl?.getExtension('WEBGL_lose_context')?.loseContext()
      } catch {
        /* already torn down */
      }
      canvas.remove()
    }
  }, [inputUrl, maskUrl, uncertaintyUrl])

  function chooseMode(type: SLICE_TYPE) {
    setMode(type)
    nvRef.current?.setSliceType(type)
  }

  function changeOpacity(value: number) {
    setOpacity(value)
    if (nvRef.current) applyOverlay(nvRef.current, active, value)
  }

  function chooseOverlay(next: Overlay) {
    setOverlay(next)
    if (nvRef.current) applyOverlay(nvRef.current, next, opacity)
  }

  function toggleLabel(liver: boolean, tumor: boolean) {
    setShowLiver(liver)
    setShowTumor(tumor)
    const nv = nvRef.current
    const mask = nv?.volumes[MASK_IDX]
    if (nv && mask) {
      mask.setColormapLabel(labelColormap(liver, tumor))
      nv.updateGLVolume()
    }
  }

  const disabled = loading || error !== null

  return (
    <div className="viewer">
      <div className="viewer-modes" role="group" aria-label="View mode">
        {MODES.map((m) => (
          <button
            key={m.label}
            type="button"
            aria-pressed={mode === m.type}
            className={mode === m.type ? 'active' : ''}
            onClick={() => chooseMode(m.type)}
            disabled={disabled}
          >
            {m.label}
          </button>
        ))}
      </div>
      {hasUncertainty && (
        <div className="segmented" role="group" aria-label="Overlay">
          {OVERLAYS.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={active === o.value}
              className={active === o.value ? 'active' : ''}
              onClick={() => chooseOverlay(o.value)}
              disabled={disabled}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
      <div className="viewer-stage" ref={stageRef}>
        {loading && <div className="viewer-overlay">Loading image...</div>}
        {error && (
          <div className="viewer-overlay error" role="alert">
            {error}
          </div>
        )}
      </div>
      <p className="muted">Scroll or click to change slice.</p>
      <div className="viewer-controls">
        <label>
          {active === 'uncertainty' ? 'Uncertainty' : 'Overlay'} opacity: {Math.round(opacity * 100)}%
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={opacity}
            disabled={disabled}
            onChange={(e) => changeOpacity(Number(e.target.value))}
          />
        </label>
        {active === 'segmentation' && (
          <>
            <label>
              <input
                type="checkbox"
                checked={showLiver}
                disabled={disabled}
                onChange={(e) => toggleLabel(e.target.checked, showTumor)}
              />
              <span className="swatch liver" /> Liver
            </label>
            <label>
              <input
                type="checkbox"
                checked={showTumor}
                disabled={disabled}
                onChange={(e) => toggleLabel(showLiver, e.target.checked)}
              />
              <span className="swatch tumor" /> Tumor
            </label>
          </>
        )}
      </div>
      {active === 'uncertainty' && (
        <div className="unc-legend">
          <div className="unc-scale">
            <span>low</span>
            <span className="unc-bar" aria-hidden="true" />
            <span>high uncertainty</span>
          </div>
          <p className="muted">
            Bright areas are where the model's class probabilities were close; it says where the
            model is unsure, not whether it is right.
          </p>
        </div>
      )}
    </div>
  )
}
