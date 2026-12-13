'use client'

// Finish your account: a Spin & Win winner opened a slim account (name, phone, email, password) to withdraw their
// prize. Before their first savings plan they give the rest, with the same rules as a full sign-up
// (src/lib/customer-details.ts): where they live, date of birth, gender, an emergency contact, optional BVN, a photo.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import DatePicker from '@/components/ui/DatePicker'
import PhoneField from '@/components/ui/PhoneField'
import CameraCapture from '@/components/ui/CameraCapture'
import EmptyState from '@/components/ui/EmptyState'
import { FieldError, FormError } from '@/components/ui/FormErrors'
import { FormSkeleton } from '@/components/ui/Skeleton'
import { Icons } from '@/components/ui/icons'
import { Field, Choices, RELATIONS } from '@/components/customer/FormFields'
import { NG_STATES, lgasOf } from '@/lib/ng-lgas'
import { blockNonDigit, digitsOnly } from '@/lib/numeric'
import { isoDate, today } from '@/lib/plan-dates'
import { canonicalPhone } from '@/lib/phone'

type Step = 'home' | 'nok' | 'bvn' | 'photo'
const STEPS: Step[] = ['home', 'nok', 'bvn', 'photo']
type Me = { name: string; phone: string; country: string; detailsPending?: boolean }

export default function FinishAccountPage() {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [step, setStep] = useState<Step>('home')
  const [done, setDone] = useState(false)
  const [address, setAddress] = useState('')
  const [state, setState] = useState('')
  const [lga, setLga] = useState('')
  const [city, setCity] = useState('')
  const [dob, setDob] = useState('')
  const [gender, setGender] = useState('')
  const [nokName, setNokName] = useState('')
  const [nokRelation, setNokRelation] = useState('')
  const [nokPhone, setNokPhone] = useState('')
  const [bvn, setBvn] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => {
    setLoadFailed(false)
    fetch('/api/customer/me', { cache: 'no-store' })
      .then(async r => {
        if (r.status === 401) { router.replace('/customer/login'); return }
        if (!r.ok) throw new Error()
        setMe(await r.json() as Me)
      })
      .catch(() => setLoadFailed(true))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [])

  const abroad = !!me && me.country !== 'NG'
  const nokCanon = nokPhone ? canonicalPhone(nokPhone) : null
  const rules: Record<string, string> = {
    addr: !address.trim() ? 'Enter your home address' : address.trim().length < 8 ? 'Add more detail, like the street and area' : '',
    st: state ? '' : 'Choose your state',
    lga: !state ? 'Choose your state first' : lga ? '' : 'Choose your local government',
    city: !city.trim() ? 'Enter your town or city' : city.trim().length > 80 ? 'Use a shorter name' : '',
    dob: !dob ? 'Choose your date of birth' : new Date(dob) > new Date() ? 'Your date of birth can’t be in the future' : '',
    gd: gender ? '' : 'Choose your gender',
    nok: nokName.trim() ? '' : 'Enter their name',
    nokr: nokRelation ? '' : 'Choose who they are to you',
    nokp: !nokPhone ? 'Enter their phone number' : !nokCanon ? 'Check their phone number' : me && nokCanon === canonicalPhone(me.phone) ? 'Use a different number from your own' : '',
    bvn: bvn && bvn.length < 11 ? `A BVN has 11 digits. This has ${bvn.length}.` : '',
    photo: photo ? '' : 'Take a photo of your face',
  }
  const FIELDS: Record<Step, string[]> = {
    home: abroad ? ['addr', 'city', 'dob', 'gd'] : ['addr', 'st', 'lga', 'dob', 'gd'],
    nok: ['nok', 'nokr', 'nokp'], bvn: ['bvn'], photo: ['photo'],
  }
  const err = (k: string) => (showErrors ? rules[k] : '')

  function go(s: Step) { setShowErrors(false); setError(''); setStep(s); window.scrollTo({ top: 0 }) }
  function next() {
    if (FIELDS[step].some(k => rules[k])) { setShowErrors(true); return }
    const i = STEPS.indexOf(step)
    if (i < STEPS.length - 1) go(STEPS[i + 1])
    else submit()
  }
  function back() {
    const i = STEPS.indexOf(step)
    if (i > 0) go(STEPS[i - 1]); else router.back()
  }

  async function submit() {
    if (!me) return
    setSaving(true); setError('')
    try {
      const res = await fetch('/api/customer/details', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address, dob, gender, country: me.country, ...(abroad ? { city } : { state, lga }),
          nokName, nokRelation, nokPhone, bvn, photoUrl: photo,
        }),
      })
      const d = await res.json().catch(() => ({})) as { error?: string }
      if (res.status === 409) { setDone(true); return }
      if (!res.ok) { setError(d.error ?? 'Your details weren’t saved. Try again.'); return }
      setDone(true)
    } catch {
      setError('No connection. Check your internet and try again.')
    } finally { setSaving(false) }
  }

  if (loadFailed && !me) {
    return <div className="ui-screen"><main className="ui-container"><EmptyState icon="error" tone="danger" title="We couldn’t load your account" text="Check your connection and try again." action={<button type="button" className="ui-btn ui-btn--primary" onClick={load}>Try again</button>} /></main></div>
  }
  if (!me) return <div className="ui-screen"><main className="ui-container" aria-busy="true"><FormSkeleton label="Loading your account" /></main></div>

  if (done || !me.detailsPending) {
    return (
      <div className="ui-screen cu-enroll">
        <main className="cu-page cu-done">
          <div className="cu-done-mark">
            {photo
              ? <><img src={photo} alt="" /><span className="cu-done-tick" aria-hidden="true"><Icons.check size={20} strokeWidth={3} /></span></>
              : <span className="cu-done-blank" aria-hidden="true"><Icons.check size={48} strokeWidth={2.5} /></span>}
          </div>
          <h1 className="cu-q cu-center">{done ? 'Your account is ready for saving' : 'Your account is already finished'}</h1>
          <p className="cu-lead cu-center">Start a savings plan whenever you’re ready.</p>
          <div className="cu-actions">
            <a className="ui-btn ui-btn--primary cu-cta" href="/customer/save?new=1">Start a savings plan</a>
            <a className="ui-btn ui-btn--plain cu-cta" href="/customer/dashboard">Go to Home</a>
          </div>
        </main>
      </div>
    )
  }

  const at = STEPS.indexOf(step)
  const cta = (label: string) => (
    <button type="button" className="ui-btn ui-btn--primary cu-cta" onClick={next} disabled={saving} aria-busy={saving}>
      {saving ? <><span className="ui-spinner ui-spinner--sm" aria-hidden="true" /> Saving…</> : label}
    </button>
  )

  return (
    <div className="ui-screen cu-enroll">
      <main className="cu-page">
        <header className="cu-top">
          <button type="button" className="cu-back" aria-label="Back" onClick={back}><Icons.back size={22} aria-hidden="true" /></button>
          <div className="cu-progress" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={at + 1} aria-label={`Step ${at + 1} of ${STEPS.length}`}>
            {STEPS.map((s, i) => <span key={s}><span style={{ width: i <= at ? '100%' : '0%' }} /></span>)}
          </div>
        </header>

        {step === 'home' && (
          <>
            <h1 className="cu-q">Finish your account</h1>
            <p className="cu-lead">A few details before you start saving. First, where do you live?</p>
            <FormError message={error} />
            <Field id="addr" label="Home address" error={err('addr')}>
              <input id="addr" className="ag-tf-input" placeholder="House number, street and area" autoComplete="street-address"
                value={address} onChange={e => setAddress(e.target.value)} />
            </Field>
            {abroad ? (
              <Field id="city" label="Town or city" error={err('city')}>
                <input id="city" className="ag-tf-input" autoComplete="address-level2" maxLength={80} value={city} onChange={e => setCity(e.target.value)} />
              </Field>
            ) : (
              <div className="cu-grid-2">
                <Field id="st" label="State" error={err('st')}>
                  <select id="st" className="ag-tf-input ag-tf-select" value={state} onChange={e => { setState(e.target.value); setLga('') }}>
                    <option value="">Choose</option>
                    {NG_STATES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </Field>
                <Field id="lga" label="Local government" error={err('lga')}>
                  <select id="lga" className="ag-tf-input ag-tf-select" value={lga} disabled={!state} onChange={e => setLga(e.target.value)}>
                    <option value="">{state ? 'Choose' : 'Choose a state first'}</option>
                    {lgasOf(state).map(l => <option key={l}>{l}</option>)}
                  </select>
                </Field>
              </div>
            )}
            <div className="ui-field">
              <label className="ui-label" htmlFor="dob">Date of birth</label>
              <DatePicker id="dob" ariaLabel="Date of birth" sheetTitle="Pick your date of birth" allowEmpty placeholder="Choose a date" yearPicker
                emptyViewIso={`${new Date().getFullYear() - 30}-01-01`} maxIso={isoDate(today())} value={dob} onChange={setDob} />
              {err('dob') && <FieldError id="dob-error" message={err('dob')} />}
            </div>
            <p className="cu-label" id="gd-label">Gender</p>
            <Choices labelledBy="gd-label" options={['Female', 'Male']} value={gender} onChange={setGender} />
            {err('gd') && <FieldError id="gd-error" message={err('gd')} />}
            <div className="cu-actions">{cta('Continue')}</div>
          </>
        )}

        {step === 'nok' && (
          <>
            <h1 className="cu-q">Who should we call in an emergency?</h1>
            <p className="cu-lead">Someone close to you, in case we can’t reach you.</p>
            <FormError message={error} />
            <Field id="nok" label="Their full name" error={err('nok')}>
              <input id="nok" className="ag-tf-input" autoCapitalize="words" value={nokName} onChange={e => setNokName(e.target.value)} />
            </Field>
            <Field id="nokp" label="Their phone number" error={err('nokp')}>
              <PhoneField id="nokp" inputClassName="ag-tf-input ag-tf-num" value={nokPhone} onChange={stored => setNokPhone(stored)} />
            </Field>
            <p className="cu-label" id="nokr-label">They are your</p>
            <Choices labelledBy="nokr-label" options={RELATIONS} value={nokRelation} onChange={setNokRelation} />
            {err('nokr') && <FieldError id="nokr-error" message={err('nokr')} />}
            <div className="cu-actions">{cta('Continue')}</div>
          </>
        )}

        {step === 'bvn' && (
          <>
            <h1 className="cu-q">Add your BVN</h1>
            <p className="cu-lead">Optional. It helps us confirm who you are. Dial <strong>*565*0#</strong> to find it.</p>
            <FormError message={error} />
            <Field id="bvn" label="BVN" error={err('bvn')}>
              <input id="bvn" className="ag-tf-input ag-tf-num" type="tel" inputMode="numeric" maxLength={11} placeholder="11 digits" autoComplete="off"
                value={bvn} onKeyDown={blockNonDigit} onChange={e => setBvn(digitsOnly(e.target.value).slice(0, 11))} />
            </Field>
            <div className="cu-actions">{cta(bvn ? 'Continue' : 'Skip for now')}</div>
          </>
        )}

        {step === 'photo' && (
          <>
            <h1 className="cu-q">Take a photo of your face</h1>
            <p className="cu-lead">So your agent can recognise your account.</p>
            <FormError message={error} />
            <CameraCapture value={photo} onChange={setPhoto} facing="user" subject="your" />
            {err('photo') && <FieldError id="photo-error" message={err('photo')} />}
            <div className="cu-actions">{cta('Finish my account')}</div>
          </>
        )}
      </main>
    </div>
  )
}
