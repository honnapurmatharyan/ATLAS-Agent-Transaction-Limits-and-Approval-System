// On the profile page: which account to pay from, and how much ATLAS may spend from it.
import { type FormEvent, useState } from 'react'
import { type BankAccount, PayFrom } from './Account'
import { inr, useCount } from './depth'

type Active = { max_total_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; max_per_transaction_paise: number; expires_at: string }
type Props = { accounts: BankAccount[]; payFrom: BankAccount; onPayFrom: (id: string) => void; active: Active | null; /** The largest limit this account can have now, and what it paid in the last 30 days, in paise. */ room: number; spent: number; busy: boolean; error: string; onSet: (totalPaise: number, perItemPaise: number) => void; onRemove: () => void }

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

export function Amount({ label, name, value, most, onChange }: { label: string; name: string; value: string; most: number; onChange: (digits: string) => void }) {
  return <div className="fader">
    <span>{label}</span><span className="amount">₹<input aria-label={name} inputMode="numeric" value={grouped(value)} size={Math.max(2, grouped(value).length)} onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, 5))} /></span>
    <input type="range" aria-label={`${name}, slider`} min={0} max={Math.max(100, most)} step={100} value={Math.min(most, Number(value))} style={{ '--at': `${Math.min(1, Number(value) / Math.max(1, most)) * 100}%` } as React.CSSProperties} onChange={e => onChange(String(Math.max(1, Number(e.target.value))))} />
  </div>
}

export default function Limit({ accounts, payFrom, onPayFrom, active, room, spent, busy, error: failed, onSet, onRemove }: Props) {
  const [typedTotal, setTotal] = useState<string | null>(null)
  const [typedPerItem, setPerItem] = useState<string | null>(null)
  const [error, setError] = useState('')
  const cap = payFrom.limit_cap_paise / 100, most = Math.floor(room / 100)
  const total = typedTotal ?? String(most), perItem = typedPerItem ?? total

  function submit(event: FormEvent) {
    event.preventDefault(); setError('')
    const all = Number(total), each = Number(perItem)
    if (!(all >= 1) || !(each >= 1)) setError('Enter both amounts.')
    else if (all > most) setError(`The mandate on this account can be at most ₹${most.toLocaleString('en-IN')} now.`)
    else if (each > all) setError('The amount for one payment cannot be more than the total.')
    else onSet(all * 100, each * 100)
  }
  function changeTotal(digits: string) { setTotal(digits); if (Number(perItem) > Number(digits)) setPerItem(digits) }

  return <section className="limit slab" aria-label="Mandate">
    {active ? <Gauge part={active.reserve_remaining_paise / active.max_total_paise} amount={active.reserve_remaining_paise} note={`left of ${inr(active.max_total_paise)}`} />
      : <Gauge part={Number(total) / cap} amount={Number(total) * 100} note={`of ₹${cap.toLocaleString('en-IN')} at most`} />}
    <div className="limit-side">
      <PayFrom accounts={accounts} value={payFrom.account_id} onChange={id => { onPayFrom(id); setTotal(null); setPerItem(null); setError('') }} />
      {active ? <>
        <dl className="facts">
          <div><dt>Spent so far</dt><dd>{inr(active.amount_spent_paise)}</dd></div>
          <div><dt>Most in one payment</dt><dd>{inr(active.max_per_transaction_paise)}</dd></div>
          <div><dt>Ends on</dt><dd>{new Date(active.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</dd></div>
        </dl>
        <button className="button quiet" type="button" disabled={busy} onClick={onRemove}>Remove mandate</button>
      </> : <form onSubmit={submit}>
        <p className="note">A mandate is your permission for ATLAS to spend up to these amounts. You still approve every payment.</p>
        <Amount label="ATLAS can spend in total" name="Most ATLAS can spend in total, in rupees" value={total} most={most} onChange={changeTotal} />
        <Amount label="And in one payment" name="Most ATLAS can spend in one payment, in rupees" value={perItem} most={Math.min(most, Number(total))} onChange={setPerItem} />
        <button className="button" type="submit" disabled={busy || most < 1}>Set mandate</button>
      </form>}
      <p className="note">A {payFrom.account_type} account can spend ₹{cap.toLocaleString('en-IN')} in any 30 days, whichever mandate it had.{spent > 0 && ` ${inr(spent)} of that is used.`}</p>
      {(error || failed) && <p className="warning" role="alert">{error || failed}</p>}
    </div>
  </section>
}