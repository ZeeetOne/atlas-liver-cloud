import { caseKind } from '../cases'

export default function CaseBadge({ filename }: { filename: string }) {
  const kind = caseKind(filename)
  if (!kind) return null
  return kind === 'train' ? (
    <span className="case-badge train" title="This ATLAS case was in the model's training set">
      Seen during training (results look better than on new data)
    </span>
  ) : (
    <span className="case-badge heldout" title="This ATLAS case was held out from training">
      Not seen during training
    </span>
  )
}
