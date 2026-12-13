'use client'
// The customer sign-up's field pieces, shared with Finish your account (src/app/customer/finish-account).
import type { ReactNode } from 'react'
import { FieldError } from '@/components/ui/FormErrors'
import { Icons } from '@/components/ui/icons'

/** Who an emergency contact is to the customer. */
export const RELATIONS = ['Spouse', 'Parent', 'Sibling', 'Child', 'Friend']

export function Field({ id, label, hint, error, badge, valid, children }: { id: string; label: string; hint?: string; error?: string; badge?: ReactNode; valid?: boolean; children: ReactNode }) {
  return (
    <div className="ag-tf-wrap">
      <div className={`ag-tf cu-tf${error ? ' is-invalid' : ''}`}>
        <label className="ag-tf-label" htmlFor={id}>{label}</label>
        {children}
        {badge ? <span className="cu-tf-badge">{badge}</span> : valid && !error ? <span className="cu-tf-badge cu-tf-tick" aria-hidden="true"><Icons.check size={14} strokeWidth={3} /></span> : null}
      </div>
      {error ? <FieldError id={`${id}-error`} message={error} /> : hint ? <p className="ag-fineprint">{hint}</p> : null}
    </div>
  )
}

export function Choices({ labelledBy, options, value, onChange }: { labelledBy: string; options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="cu-choices" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map(o => <button key={o} type="button" role="radio" aria-checked={value === o} className="cu-choice" onClick={() => onChange(o)}>{o}</button>)}
    </div>
  )
}
