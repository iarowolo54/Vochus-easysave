import { Icons, type IconName } from './icons'

type Props = {
  icon: IconName
  label: string
  onClick: () => void
  disabled?: boolean
  /** Only the screen's one main action is solid green; the rest are outlined so the eye lands on it first. */
  secondary?: boolean
}

/** Round action under a balance (Zopa: Add money / Withdraw / Open a pot). */
export default function ActionButton({ icon, label, onClick, disabled, secondary }: Props) {
  const Icon = Icons[icon]
  return (
    <button type="button" className={secondary ? 'ui-action ui-action--secondary' : 'ui-action'} onClick={onClick} disabled={disabled}>
      <span className="ui-action-circle" aria-hidden="true"><Icon size={24} /></span>
      {label}
    </button>
  )
}
