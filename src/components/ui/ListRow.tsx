import type { ReactNode } from 'react'
import { Icons, type IconName } from './icons'

type Props = {
  title: ReactNode
  sub?: ReactNode
  value?: ReactNode
  /** Right-hand text on the second line. With it the row becomes two balanced lines — title · value over
   *  sub · meta — the layout for transaction lists, so a figure never towers over its label. */
  meta?: ReactNode
  icon?: IconName
  /** Custom leading element (e.g. an avatar) when an icon isn't right. */
  leading?: ReactNode
  /** Makes the row a button (with a chevron, except on two-line rows where the whole row reads as tappable). */
  onClick?: () => void
}

/** Icon · title/subtitle · value — the one row layout for lists inside a .ui-card--list. */
export default function ListRow({ title, sub, value, meta, icon, leading, onClick }: Props) {
  const Icon = icon ? Icons[icon] : null
  const split = meta !== undefined
  const lead = leading ?? (Icon && <span className="ui-row-icon" aria-hidden="true"><Icon size={20} /></span>)
  const body = split ? (
    <>
      {lead}
      <span className="ui-row-main ui-row-split">
        <span className="ui-row-line">
          <span className="ui-row-title">{title}</span>
          {value !== undefined && <span className="ui-row-value">{value}</span>}
        </span>
        <span className="ui-row-line ui-row-sub">
          <span>{sub}</span>
          <span>{meta}</span>
        </span>
      </span>
    </>
  ) : (
    <>
      {lead}
      <span className="ui-row-main">
        <span className="ui-row-title ui-block">{title}</span>
        {sub && <span className="ui-row-sub ui-block">{sub}</span>}
      </span>
      {value !== undefined && <span className="ui-row-value">{value}</span>}
    </>
  )
  if (!onClick) return <div className="ui-row">{body}</div>
  return (
    <button type="button" className="ui-row ui-row--button" onClick={onClick}>
      {body}
      {!split && <Icons.next size={20} className="ui-row-chevron" aria-hidden="true" />}
    </button>
  )
}
