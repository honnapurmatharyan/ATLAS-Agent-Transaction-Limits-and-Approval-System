// Delivery addresses: choosing or typing one before a payment, and keeping them on the profile page.
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { send } from './Account'
import { leaning } from './depth'
import Select from './Select'

type Fields = { full_name: string; phone: string; line1: string; line2: string; landmark: string; city: string; state: string; pincode: string; label: string }
export type Address = Fields & { address_id: string }

const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal']
export const shortAddress = (a: Fields) => `${a.city} ${a.pincode}`

/** The lines of an address, as they stand on a parcel. Lines without text are left out. */
export function Lines({ of: a }: { of: Fields }) {
  const place = [a.city, a.state].filter(Boolean).join(', ')
  return <>
    <b>{a.full_name || 'Name'}</b>
    {[a.line1, a.line2, a.landmark && `Near ${a.landmark}`].map((line, n) => line && <span key={n}>{line}</span>)}
    <span>{place}{place && a.pincode && ' '}{a.pincode && <strong>{a.pincode}</strong>}</span>
    {a.phone && <span>+91 {a.phone}</span>}
  </>
}

/** A cardboard box that leans towards the mouse. What is inside the tag is printed on its label. */
export function Parcel({ children }: { children?: ReactNode }) {
  return <div className="parcel" {...leaning(12)}><div className="parcel-box">
    <div className="parcel-front">{children && <address>{children}</address>}</div>
    <i className="parcel-top" /><i className="parcel-side" />
  </div></div>
}

function Form({ start, first, onSaved, onCancel, onTyped }: { start: Fields & { address_id?: string }; first: boolean; onSaved: (list: Address[]) => void; onCancel?: () => void; onTyped: (fields: Fields) => void }) {
  const [fields, setFields] = useState<Fields>(start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key: keyof Fields, value: string) => { const next = { ...fields, [key]: value }; setFields(next); onTyped(next) }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!fields.state) { setError('Choose a state.'); return }
    setBusy(true); setError('')
    const { full_name, phone, line1, line2, landmark, city, state, pincode, label } = fields
    try { onSaved(await send<Address[]>(start.address_id ? 'PUT' : 'POST', start.address_id ? `/addresses/${start.address_id}` : '/addresses', { full_name, phone, line1, line2, landmark, city, state, pincode, label })) }
    catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const text = (key: keyof Fields, label: string, more: object = {}) => <label>{label}<input value={fields[key]} maxLength={100} required onChange={e => set(key, e.target.value)} {...more} /></label>
  const digits = (key: 'phone' | 'pincode', label: string, length: number, autoComplete: string) => text(key, label, { inputMode: 'numeric', autoComplete, pattern: `\\d{${length}}`, title: `${length} digits`, maxLength: length + 6, onChange: (e: { target: HTMLInputElement }) => set(key, e.target.value.replace(/\D/g, '').slice(-length)) })
  return <form className="fields address-form" onSubmit={save}>
    {text('full_name', 'Name', { autoFocus: true, autoComplete: 'name', maxLength: 80 })}{digits('phone', 'Phone number', 10, 'tel-national')}
    <div className="whole">{text('line1', 'Flat, house or building', { autoComplete: 'address-line1' })}</div>
    <div className="whole">{text('line2', 'Street and area (optional)', { required: false, autoComplete: 'address-line2' })}</div>
    {text('landmark', 'Landmark (optional)', { required: false, maxLength: 60 })}{digits('pincode', 'PIN code', 6, 'postal-code')}
    {text('city', 'City', { autoComplete: 'address-level2', maxLength: 60 })}
    <Select label="State" value={fields.state} options={[...(fields.state ? [] : [['', 'Choose']] as [string, string][]), ...STATES.map((s): [string, string] => [s, s])]} onChange={state => set('state', state)} />
    <fieldset className="whole"><legend>Save as</legend><div className="choices">{['Home', 'Work', 'Other'].map(l => <label key={l}><input type="radio" name="label" checked={fields.label === l} onChange={() => set('label', l)} />{l}</label>)}</div></fieldset>
    {error && <p className="warning whole" role="alert">{error}</p>}
    <div className="ap-actions whole">{onCancel && <button className="button quiet" type="button" onClick={onCancel}>Back</button>}<button className="button" type="submit" disabled={busy}>{busy ? 'Saving…' : first ? 'Deliver here' : 'Save address'}</button></div>
  </form>
}

type StepProps = {
  /** The one in use comes first. */
  addresses: Address[]
  /** Filled in for a new address. */
  person: { full_name: string; phone: string }
  /** Opened from the profile page to add one or to change this one. */
  edit?: Address | 'new'
  /** A payment follows. */
  buying: boolean
  onChanged: (list: Address[]) => void
  /** An address was chosen; it is now the first in the list. */
  onChosen: () => void
  onClose: () => void
}

/** Where the order goes. The parcel beside it shows the address as it is typed. */
export default function AddressStep({ addresses, person, edit, buying, onChanged, onChosen, onClose }: StepProps) {
  const blank: Fields = { ...person, line1: '', line2: '', landmark: '', city: '', state: '', pincode: '', label: 'Home' }
  const [editing, setEditing] = useState<Address | 'new' | null>(edit ?? (addresses.length ? null : 'new'))
  const [picked, setPicked] = useState<Address | null>(addresses[0] ?? null)
  const [typed, setTyped] = useState<Fields>(editing && editing !== 'new' ? editing : blank)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!box.current?.contains(document.activeElement)) box.current?.focus()
    return () => before?.focus?.()
  }, [])
  const [error, setError] = useState('')
  // Saving an address also makes it the one in use.
  function saved(list: Address[]) {
    onChanged(list)
    if (edit) onClose()
    else onChosen()
  }
  function use(address: Address) {
    setError('')
    send<Address[]>('POST', `/addresses/${address.address_id}/use`).then(list => { onChanged(list); onChosen() }).catch(e => setError(e.message))
  }
  const start = (what: Address | 'new') => { setTyped(what === 'new' ? blank : what); setEditing(what) }
  return <div className="ap-backdrop" role="presentation" onPointerDown={e => { if (e.target === e.currentTarget && !editing) onClose() }}>
    <div ref={box} tabIndex={-1} className="ap-window address-window" role="dialog" aria-modal="true" aria-labelledby="address-title" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <aside className="ap-left"><Parcel><Lines of={editing ? typed : picked ?? blank} /></Parcel></aside>
      <section className="ap-right">
        <button className="icon-button" type="button" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="address-title">{editing ? editing === 'new' ? 'Delivery address' : 'Change address' : 'Deliver to'}</h2>
        {editing ? <Form key={editing === 'new' ? 'new' : editing.address_id} start={editing === 'new' ? blank : editing} first={buying && !edit} onTyped={setTyped} onSaved={saved} onCancel={edit || !addresses.length ? undefined : () => setEditing(null)} />
          : <>
            <div className="address-list" role="radiogroup" aria-labelledby="address-title">{addresses.map(a => <div className="address-choice" key={a.address_id}>
              <label><input type="radio" name="address" checked={picked?.address_id === a.address_id} onChange={() => setPicked(a)} /><span><b>{a.label}</b>{a.full_name}, {a.line1}, {shortAddress(a)}</span></label>
              <button className="link" type="button" aria-label={`Change ${a.label}, ${a.line1}`} onClick={() => start(a)}>Change</button>
            </div>)}</div>
            {error && <p className="warning" role="alert">{error}</p>}
            <div className="ap-actions"><button className="button quiet" type="button" onClick={() => start('new')}>Add another</button><button className="button" type="button" disabled={!picked} onClick={() => use(picked!)}>Deliver here</button></div>
          </>}
      </section>
    </div>
  </div>
}

/** On the profile page. */
export function AddressBook({ addresses, onEdit, onChanged }: { addresses: Address[]; onEdit: (what: Address | 'new') => void; onChanged: (list: Address[]) => void }) {
  const [error, setError] = useState('')
  const remove = (a: Address) => window.confirm(`Remove the address ${a.line1}, ${shortAddress(a)}?`) && send<Address[]>('DELETE', `/addresses/${a.address_id}`).then(onChanged).catch(e => setError(e.message))
  return <>
    <h2>Addresses</h2>
    {addresses.length > 0 && <ul className="tags">{addresses.map(a => <li key={a.address_id} className="tag"><small>{a.label}</small><address><Lines of={a} /></address>
      <div className="chat-row"><button className="link" type="button" aria-label={`Change ${a.label}, ${a.line1}`} onClick={() => onEdit(a)}>Change</button><button className="link" type="button" aria-label={`Remove ${a.label}, ${a.line1}`} onClick={() => remove(a)}>Remove</button></div></li>)}</ul>}
    {error && <p className="warning" role="alert">{error}</p>}
    <button className="button quiet" type="button" onClick={() => onEdit('new')}>Add an address</button>
  </>
}