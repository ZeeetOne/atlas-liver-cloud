import { maskFilename, uncertaintyFilename } from '../format'

interface Props {
  /** Original upload name; download names are derived from it. */
  filename: string
  maskUrl: string
  uncertaintyUrl?: string
  inputUrl?: string
  inputLabel?: string
}

export default function ResultDownloads({
  filename,
  maskUrl,
  uncertaintyUrl,
  inputUrl,
  inputLabel = 'Download input MRI (.nii.gz)',
}: Props) {
  return (
    <div className="downloads">
      {inputUrl && (
        <a className="button-link secondary" href={inputUrl} download={filename}>
          {inputLabel}
        </a>
      )}
      <a className="button-link" href={maskUrl} download={maskFilename(filename)}>
        Download mask (.nii.gz)
      </a>
      {uncertaintyUrl && (
        <a
          className="button-link secondary"
          href={uncertaintyUrl}
          download={uncertaintyFilename(filename)}
        >
          Download uncertainty map (.nii.gz)
        </a>
      )}
    </div>
  )
}
