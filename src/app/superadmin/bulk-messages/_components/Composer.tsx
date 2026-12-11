'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import { Icons } from '@/components/ui/icons'
import { EMAIL_BODY_MAX, SMS_MAX, SUBJECT_MAX } from '@/lib/bulk-limits'
import { makeGsmSafe, unicodeCulprits } from '@/lib/sms-pages'
import { typicalSms } from '@/lib/bulk-text'
import { Field, Segmented, useDebounced } from '../../_components/admin-ui'
import type { ChannelMode, Draft, Group, Options, Picked } from './types'

const GROUPS: { value: Group; label: string }[] = [
  { value: 'cash', label: 'Cash customers' },
  { value: 'online', label: 'Online customers' },
  { value: 'agents', label: 'Agents' },
]

const MODES: { value: ChannelMode; label: string; text: string }[] = [
  { value: 'usual', label: 'The usual way', text: 'Cash customers and agents get a text. Online customers get an email if theirs is confirmed, otherwise a text. Numbers from abroad can’t get texts: they get the email when there is one (choose Abroad, or Text and email).' },
  { value: 'sms', label: 'Text everyone', text: 'Everyone with a Nigerian number gets a text.' },
  { value: 'email', label: 'Email everyone who has one', text: 'Only people with a confirmed email. Nobody gets a text.' },
  { value: 'both', label: 'Text and email', text: 'A text to everyone with a Nigerian number, and an email too for those with a confirmed email.' },
]

export function usesSms(d: Draft) { return d.channelMode !== 'email' }
export function usesEmail(d: Draft) {
  if (d.channelMode === 'email' || d.channelMode === 'both') return true
  if (d.channelMode === 'sms') return false
  return d.groups.includes('online') || d.picked.some(p => p.kind === 'customer') || d.where === 'abroad'
}

/** Put a placeholder where the cursor is in a text box. */
function insertAt(ref: RefObject<HTMLTextAreaElement | null>, value: string, token: string, set: (v: string) => void) {
  const el = ref.current
  const at = el ? el.selectionStart : value.length
  const end = el ? el.selectionEnd : value.length
  const next = value.slice(0, at) + token + value.slice(end)
  set(next)
  requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(at + token.length, at + token.length) } })
}

function ChipList({ items, onRemove, label }: { items: { id: string; text: string }[]; onRemove: (id: string) => void; label: string }) {
  if (!items.length) return null
  return (
    <ul className="bm-chips" aria-label={label}>
      {items.map(i => (
        <li key={i.id} className="bm-chip">
          <span>{i.text}</span>
          <button type="button" onClick={() => onRemove(i.id)} aria-label={`Remove ${i.text}`}><Icons.close size={14} aria-hidden="true" /></button>
        </li>
      ))}
    </ul>
  )
}

function AddSelect({ id, label, placeholder, options, onAdd }: { id: string; label: string; placeholder: string; options: { value: string; text: string }[]; onAdd: (v: string) => void }) {
  return (
    <Field id={id} label={label}>
      <select id={id} className="a-input" value="" onChange={e => { if (e.target.value) onAdd(e.target.value) }} disabled={!options.length}>
        <option value="">{options.length ? placeholder : 'None left to add'}</option>
        {options.map(o => <option key={o.value} value={o.value}>{o.text}</option>)}
      </select>
    </Field>
  )
}

function PeoplePicker({ picked, onPick }: { picked: Picked[]; onPick: (p: Picked) => void }) {
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim(), 300)
  const [results, setResults] = useState<Picked[]>([])
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')
  useEffect(() => {
    if (dq.length < 2) { setResults([]); setState('idle'); return }
    let live = true
    setState('loading')
    fetch(`/api/admin/bulk-messages/people?q=${encodeURIComponent(dq)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: { people: Picked[] }) => { if (live) { setResults(d.people); setState('idle') } })
      .catch(() => { if (live) setState('error') })
    return () => { live = false }
  }, [dq])
  const chosen = new Set(picked.map(p => `${p.kind}:${p.id}`))
  const shown = results.filter(r => !chosen.has(`${r.kind}:${r.id}`))
  return (
    <div className="bm-picker">
      <Field id="bm-pick" label="Add people by name, ID or phone">
        <input id="bm-pick" className="a-input" value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. Ilori or CST-32290" autoComplete="off" />
      </Field>
      {state === 'loading' && <p className="a-hint" role="status">Searching…</p>}
      {state === 'error' && <p className="a-field-error" role="alert">Search didn’t work. Check your connection and type again.</p>}
      {state === 'idle' && dq.length >= 2 && !shown.length && <p className="a-hint">No one else matches “{dq}”.</p>}
      {shown.length > 0 && (
        <ul className="bm-results">
          {shown.map(p => (
            <li key={`${p.kind}:${p.id}`}>
              <button type="button" onClick={() => onPick(p)}>
                <span className="am-strong">{p.name}</span>
                <span className="am-muted">{p.displayId} · {p.note}</span>
                <Icons.add size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function Composer({ draft, setDraft, options, errors }: {
  draft: Draft
  setDraft: (fn: (d: Draft) => Draft) => void
  options: Options | null
  errors: Record<string, string>
}) {
  const smsRef = useRef<HTMLTextAreaElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const [narrow, setNarrow] = useState(() => !!(draft.agentIds.length || draft.states.length || draft.lgas.length || draft.noSavingDays || draft.status !== 'active' || draft.where !== 'all'))
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => ({ ...d, [k]: v }))
  const toggleGroup = (g: Group) => set('groups', draft.groups.includes(g) ? draft.groups.filter(x => x !== g) : [...draft.groups, g])

  const agentName = (id: string) => { const a = options?.agents.find(x => x.id === id); return a ? `${a.name} (${a.agentId})` : 'Agent' }
  const lgaChoices = (options?.lgas ?? []).filter(l => !draft.states.length || draft.states.includes(l.state)).filter(l => !draft.lgas.includes(l.lga))
  const anyCustomers = draft.groups.includes('cash') || draft.groups.includes('online')

  const meter = typicalSms(draft.smsText)
  const culprits = unicodeCulprits(draft.smsText)
  const plainPages = culprits.length ? typicalSms(makeGsmSafe(draft.smsText)).pages : meter.pages
  const hasPlaceholder = /\{[^}]*\}/.test(draft.smsText)
  const codeOnlyForCustomers = /\{\s*referral\s+code\s*\}/i.test(draft.smsText + draft.emailBody) && draft.groups.includes('agents')

  return (
    <div className="bm-compose">
      <fieldset className="bm-section">
        <legend className="bm-legend">Who</legend>
        <div className="bm-groups" role="group" aria-label="Who to send to">
          {GROUPS.map(g => (
            <label key={g.value} className={`bm-check${draft.groups.includes(g.value) ? ' is-on' : ''}`}>
              <input type="checkbox" checked={draft.groups.includes(g.value)} onChange={() => toggleGroup(g.value)} />
              <span>{g.label}</span>
            </label>
          ))}
        </div>
        {errors.groups && <p className="a-field-error" role="alert"><Icons.error size={14} aria-hidden="true" /> {errors.groups}</p>}

        {draft.groups.length > 0 && (
          <button type="button" className="bm-expand" aria-expanded={narrow} onClick={() => setNarrow(n => !n)}>
            <Icons.expand size={16} aria-hidden="true" className={narrow ? 'is-open' : ''} /> {narrow ? 'Hide filters' : 'Narrow it down'}
          </button>
        )}
        {narrow && draft.groups.length > 0 && (
          <div className="bm-narrow">
            <AddSelect id="bm-agent" label={anyCustomers ? 'Only these agents (and their customers)' : 'Only these agents'} placeholder="Add an agent"
              options={(options?.agents ?? []).filter(a => !draft.agentIds.includes(a.id)).map(a => ({ value: a.id, text: `${a.name} (${a.agentId})` }))}
              onAdd={v => set('agentIds', [...draft.agentIds, v])} />
            <ChipList label="Chosen agents" items={draft.agentIds.map(id => ({ id, text: agentName(id) }))} onRemove={id => set('agentIds', draft.agentIds.filter(x => x !== id))} />
            <div className="bm-field-row">
              <span className="a-label" id="bm-where-l">Where they live</span>
              <Segmented label="Where they live" value={draft.where}
                onChange={v => setDraft(d => ({ ...d, where: v, ...(v === 'abroad' ? { states: [], lgas: [] } : {}) }))}
                options={[{ value: 'all', label: 'Anywhere' }, { value: 'nigeria', label: 'Nigeria' }, { value: 'abroad', label: 'Abroad' }]} />
            </div>
            {anyCustomers && draft.where !== 'abroad' && <>
              <div className="am-2col">
                <AddSelect id="bm-state" label="Customers in these states" placeholder="Add a state"
                  options={(options?.states ?? []).filter(s => !draft.states.includes(s)).map(s => ({ value: s, text: s }))}
                  onAdd={v => set('states', [...draft.states, v])} />
                <AddSelect id="bm-lga" label="Customers in these LGAs" placeholder="Add an LGA"
                  options={lgaChoices.map(l => ({ value: l.lga, text: draft.states.length === 1 ? l.lga : `${l.lga}, ${l.state}` }))}
                  onAdd={v => set('lgas', [...draft.lgas, v])} />
              </div>
              <ChipList label="Chosen places" items={[...draft.states, ...draft.lgas].map(p => ({ id: p, text: p }))}
                onRemove={p => setDraft(d => ({ ...d, states: d.states.filter(x => x !== p), lgas: d.lgas.filter(x => x !== p) }))} />
            </>}
            <div className="bm-field-row">
              <span className="a-label" id="bm-status-l">Account</span>
              <Segmented label="Account" value={draft.status} onChange={v => set('status', v)}
                options={[{ value: 'active', label: 'Active' }, { value: 'notActive', label: 'Not active' }, { value: 'any', label: 'Everyone' }]} />
            </div>
            {anyCustomers && (
              <Field id="bm-days" label="Customers who haven’t saved in (days)" hint="Leave empty to include everyone." error={errors.noSavingDays}>
                <input id="bm-days" className="a-input" inputMode="numeric" pattern="[0-9]*" value={draft.noSavingDays}
                  onChange={e => set('noSavingDays', e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder="e.g. 14" />
              </Field>
            )}
          </div>
        )}

        <PeoplePicker picked={draft.picked} onPick={p => set('picked', [...draft.picked, p])} />
        <ChipList label="People picked by hand" items={draft.picked.map(p => ({ id: `${p.kind}:${p.id}`, text: `${p.name} · ${p.displayId}` }))}
          onRemove={key => set('picked', draft.picked.filter(p => `${p.kind}:${p.id}` !== key))} />
      </fieldset>

      <fieldset className="bm-section">
        <legend className="bm-legend">How</legend>
        <div className="bm-modes" role="radiogroup" aria-label="How to send it">
          {MODES.map(m => (
            <label key={m.value} className={`bm-mode${draft.channelMode === m.value ? ' is-on' : ''}`}>
              <input type="radio" name="bm-mode" value={m.value} checked={draft.channelMode === m.value} onChange={() => set('channelMode', m.value)} />
              <span><span className="am-strong">{m.label}</span><span className="am-muted bm-mode-text">{m.text}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      {usesSms(draft) && (
        <fieldset className="bm-section">
          <legend className="bm-legend">Text message</legend>
          <Field id="bm-sms" label="Message" error={errors.smsText}
            hint={meter.chars ? <>{hasPlaceholder ? 'About ' : ''}{meter.chars} characters · <strong>{meter.pages} {meter.pages === 1 ? 'page' : 'pages'}</strong>{hasPlaceholder ? ' with a name and code filled in. Long names can add a page; the next step counts everyone exactly.' : ''}</> : 'Up to 160 plain characters fit on one page.'}>
            <textarea id="bm-sms" ref={smsRef} className="a-input" rows={4} value={draft.smsText} maxLength={SMS_MAX} aria-invalid={!!errors.smsText}
              onChange={e => set('smsText', e.target.value)} />
          </Field>
          <div className="bm-tokens">
            <button type="button" className="btn btn-sm btn-outline" onClick={() => insertAt(smsRef, draft.smsText, '{first name}', v => set('smsText', v))}>+ First name</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => insertAt(smsRef, draft.smsText, '{referral code}', v => set('smsText', v))}>+ Referral code</button>
          </div>
          {culprits.length > 0 && (
            <div className="bm-alert" role="status">
              <p>
                <strong>{culprits.join(' ')}</strong> {culprits.length === 1 ? 'makes' : 'make'} this a special-character text: only 70 characters fit on a page,
                so it costs <strong>{meter.pages} {meter.pages === 1 ? 'page' : 'pages'}</strong>{plainPages < meter.pages ? <> instead of <strong>{plainPages}</strong></> : null}.
              </p>
              <button type="button" className="btn btn-sm btn-green" onClick={() => set('smsText', makeGsmSafe(draft.smsText))}>Make it plain</button>
            </div>
          )}
        </fieldset>
      )}

      {usesEmail(draft) && (
        <fieldset className="bm-section">
          <legend className="bm-legend">Email</legend>
          <Field id="bm-subj" label="Subject" hint={`${draft.emailSubject.length}/${SUBJECT_MAX}`} error={errors.emailSubject}>
            <input id="bm-subj" className="a-input" value={draft.emailSubject} maxLength={SUBJECT_MAX} aria-invalid={!!errors.emailSubject}
              onChange={e => set('emailSubject', e.target.value)} />
          </Field>
          <Field id="bm-body" label="Email" hint="It already starts with “Hi {first name},” so you don’t need a greeting. Leave a blank line between paragraphs." error={errors.emailBody}>
            <textarea id="bm-body" ref={bodyRef} className="a-input" rows={6} value={draft.emailBody} maxLength={EMAIL_BODY_MAX} aria-invalid={!!errors.emailBody}
              onChange={e => set('emailBody', e.target.value)} />
          </Field>
          <div className="bm-tokens">
            <button type="button" className="btn btn-sm btn-outline" onClick={() => insertAt(bodyRef, draft.emailBody, '{first name}', v => set('emailBody', v))}>+ First name</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => insertAt(bodyRef, draft.emailBody, '{referral code}', v => set('emailBody', v))}>+ Referral code</button>
          </div>
        </fieldset>
      )}
      {codeOnlyForCustomers && <p className="a-hint">Agents don’t have a referral code, so theirs is left out of the message.</p>}
    </div>
  )
}
