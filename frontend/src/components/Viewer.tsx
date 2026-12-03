import { useEffect, useRef, useState } from 'react'
import { Niivue, SLICE_TYPE } from '@niivue/niivue'
import type { NVImage } from '@niivue/niivue'

interface Props {
  inputUrl: string
  maskUrl: string
}

const MODES: { label: string; type: SLICE_TYPE }[] = [
  { label: 'Axial', type: SLICE_TYPE.AXIAL },
  { label: 'Coronal', type: SLICE_TYPE.CORONAL },
  { label: 'Sagittal', type: SLICE_TYPE.SAGITTAL },
  { label: 'Multiplanar', type: SLICE_TYPE.MULTIPLANAR },
  { label: '3D', type: SLICE_TYPE.RENDER },
]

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

export default function Viewer({ inputUrl, maskUrl }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const nvRef = useRef<Niivue | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<SLICE_TYPE>(SLICE_TYPE.AXIAL)
  const [opacity, setOpacity] = useState(0.5)
  const [showLiver, setShowLiver] = useState(true)
  const [showTumor, setShowTumor] = useState(true)

  // Latest control values, so the load effect applies them without re-running.
  const controls = useRef({ mode, opacity, showLiver, showTumor })
  useEffect(() => {
    controls.current = { mode, opacity, showLiver, showTumor }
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
        await nv.loadVolumes([
          { url: inputUrl, name: 'input.nii.gz' },
          { url: maskUrl, name: 'mask.nii.gz', opacity: controls.current.opacity },
        ])
        if (cancelled) return
        const mask: NVImage | undefined = nv.volumes[1]
        if (!mask) throw new Error('mask not loaded')
        const c = controls.current
        mask.setColormapLabel(labelColormap(c.showLiver, c.showTumor))
        nv.setOpacity(1, c.opacity)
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
  }, [inputUrl, maskUrl])

  function chooseMode(type: SLICE_TYPE) {
    setMode(type)
    nvRef.current?.setSliceType(type)
  }

  function changeOpacity(value: number) {
    setOpacity(value)
    nvRef.current?.setOpacity(1, value)
  }

  function toggleLabel(liver: boolean, tumor: boolean) {
    setShowLiver(liver)
    setShowTumor(tumor)
    const nv = nvRef.current
    const mask = nv?.volumes[1]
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
          Overlay opacity: {Math.round(opacity * 100)}%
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
      </div>
    </div>
  )
}
