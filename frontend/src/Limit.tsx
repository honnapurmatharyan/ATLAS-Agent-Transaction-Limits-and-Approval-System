// On the profile page: which account to pay from, and how much ATLAS may spend from it.
import { type FormEvent, useState } from 'react'
import { type BankAccount, PayFrom } from './Account'
import { inr, useCount } from './depth'

type Active = { max_total_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; max_per_transaction_paise: number; expires_at: string }
type Props = { accounts: BankAccount[]; payFrom: BankAccount; onPayFrom: (id: string) => void; active: Active | null; available: number; busy: boolean; error: string; onSet: (totalPaise: number, perItemPaise: number) => void; onRemove: () => void }

const grouped = (digits: string) => digits && Number(digits).toLocaleString('en-IN')
const ROUND = 2 * Math.PI * 86 * .75 // the scale covers three quarters of the circle

/** A round instrument whose gold scale shows how much of the whole there is. */
function Gauge({ part, amount, note }: { part: number; amount: number; note: string }) {
  const shown = useCount(amount)
  return <div className="gauge"><svg viewBox="0 0 220 220" aria-hidden="true">
    <defs><linearGradient id="brass" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#8d6a35" /><stop offset=".5" stopColor="#e3c88f" /><stop offset="1" stopColor="#f3e3bd" /></linearGradient></defs>
    <g transform="rotate(135 110 110)" fill="none" strokeLinecap="round">
      <circle cx="110" cy="110" r="86" stroke="#0c0a0a" strokeWidth="13" strokeDasharray={`${ROUND} 999`} />
      {part > 0 && <circle className="gauge-arc" cx="110" cy="110" r="86" stroke="url(#brass)" strokeWidth="9" strokeDasharray={`${Math.max(.001, Math.min(1, part)) * ROUND} 999`} />}
      {Array.from({ length: 31 }, (_, n) => <path key={n} d={`M${n % 5 ? 182 : 178} 110h${n % 5 ? 3 : 7}`} stroke="#a8977a" strokeWidth="1.200" transform={`rotate(${n * 9} 110 110)`} />)}
    </g></svg>
    <p><b>{inr(shown)}</b><small>{note}</small></p>
  </div>
}

function Amount({ label, name, value, most, onChange }: { label: string; name: string; value: string; most: number; onChange: (digits: string) => void }) {
  return <div className="fader">
    <span>{label}</span><span className="amount">₹<input aria-label={name} inputMode="numeric" value={grouped(value)} size={Math.max(2, grouped(value).length)} onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, 5))} /></span>
    <input type="range" aria-label={`${name}, slider`} min={0} max={Math.max(100, most)} step={100} value={Math.min(most, Number(value))} style={{ '--at': `${Math.min(1, Number(value) / Math.max(1, most)) * 100}%` } as React.CSSProperties} onChange={e => onChange(String(Math.max(1, Number(e.target.value))))} />
  </div>
}

export default function Limit({ accounts, payFrom, onPayFrom, active, available, busy, error: failed, onSet, onRemove }: Props) {
  const [typedTotal, setTotal] = useState<string | null>(null)
  const [typedPerItem, setPerItem] = useState<string | null>(null)
  const [error, setError] = useState('')
  const cap = payFrom.limit_cap_paise / 100, most = Math.min(cap, available)
  const total = typedTotal ?? String(most), perItem = typedPerItem ?? total

  function submit(event: FormEvent) {
    event.preventDefault(); setError('')
    const all = Number(total), each = Number(perItem)
    if (!(all >= 1) || !(each >= 1)) setError('Enter both amounts.')
    else if (all > available) setError(`This account has ₹${available.toLocaleString('en-IN')} available.`)
    else if (all > cap) setError(`The limit on a ${payFrom.account_type} account can be at most ₹${cap.toLocaleString('en-IN')}.`)
    else if (each > all) setError('The amount per item cannot be more than the total.')
    else onSet(all * 100, each * 100)
  }
  function changeTotal(digits: string) { setTotal(digits); if (Number(perItem) > Number(digits)) setPerItem(digits) }

  return <section className="limit slab" aria-label="Spending limit">
    {active ? <Gauge part={active.reserve_remaining_paise / active.max_total_paise} amount={active.reserve_remaining_paise} note={`left of ${inr(active.max_total_paise)}`} />
      : <Gauge part={Number(total) / cap} amount={Number(total) * 100} note={`of ₹${cap.toLocaleString('en-IN')} at most`} />}
    <div className="limit-side">
      <PayFrom accounts={accounts} value={payFrom.account_id} onChange={id => { onPayFrom(id); setTotal(null); setPerItem(null); setError('') }} />
      {active ? <>
        <dl className="facts">
          <div><dt>Spent so far</dt><dd>{inr(active.amount_spent_paise)}</dd></div>
          <div><dt>Most for one item</dt><dd>{inr(active.max_per_transaction_paise)}</dd></div>
          <div><dt>Ends on</dt><dd>{new Date(active.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</dd></div>
        </dl>
        <button className="button quiet" type="button" disabled={busy} onClick={onRemove}>Remove limit</button>
      </> : <form onSubmit={submit}>
        <Amount label="ATLAS can spend in total" name="Most ATLAS can spend in total, in rupees" value={total} most={most} onChange={changeTotal} />
        <Amount label="And on one item" name="Most ATLAS can spend on one item, in rupees" value={perItem} most={Math.min(most, Number(total))} onChange={setPerItem} />
        <button className="button" type="submit" disabled={busy}>Set limit</button>
      </form>}
      {(error || failed) && <p className="warning" role="alert">{error || failed}</p>}
    </div>
  </section>
}