// On the profile page: which account to pay from, and how much ATLAS may spend from it.
import { type FormEvent, useState } from 'react'
import { type BankAccount, PayFrom } from './Account'

type Active = { reserve_remaining_paise: number; max_per_transaction_paise: number; expires_at: string }
type Props = { accounts: BankAccount[]; payFrom: BankAccount; onPayFrom: (id: string) => void; active: Active | null; available: number; busy: boolean; onSet: (totalPaise: number, perItemPaise: number) => void; onOpen: () => void }

const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`
const grouped = (digits: string) => digits && Number(digits).toLocaleString('en-IN')

export default function Limit({ accounts, payFrom, onPayFrom, active, available, busy, onSet, onOpen }: Props) {
  const [typedTotal, setTotal] = useState<string | null>(null)
  const [typedPerItem, setPerItem] = useState<string | null>(null)
  const [error, setError] = useState('')
  const cap = payFrom.limit_cap_paise / 100
  const total = typedTotal ?? String(Math.min(cap, available)), perItem = typedPerItem ?? total

  function submit(event: FormEvent) {
    event.preventDefault(); setError('')
    const all = Number(total), each = Number(perItem)
    if (!(all >= 1) || !(each >= 1)) setError('Enter both amounts.')
    else if (all > available) setError(`This account has ₹${available.toLocaleString('en-IN')} available.`)
    else if (all > cap) setError(`The limit on a ${payFrom.account_type} account can be at most ₹${cap.toLocaleString('en-IN')}.`)
    else if (each > all) setError('The amount per item cannot be more than the total.')
    else onSet(all * 100, each * 100)
  }
  const amount = (label: string, value: string, set: (digits: string) => void) => <span className="amount">₹<input aria-label={label} inputMode="numeric" value={grouped(value)} size={Math.max(2, grouped(value).length)} onChange={e => set(e.target.value.replace(/\D/g, '').slice(0, 5))} /></span>

  return <section className="limit" aria-label="Spending limit">
    <PayFrom accounts={accounts} value={payFrom.account_id} onChange={id => { onPayFrom(id); setTotal(null); setPerItem(null); setError('') }} />
    {active ? <>
      <p><b>{inr(active.reserve_remaining_paise)}</b> left to spend</p>
      <p>Up to {inr(active.max_per_transaction_paise)} per item, until {new Date(active.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}</p>
      <button className="link" type="button" onClick={onOpen}>Change</button>
    </> : <form onSubmit={submit}>
      <p>ATLAS can spend {amount('Most ATLAS can spend in total, in rupees', total, setTotal)} in total, and {amount('Most ATLAS can spend on one item, in rupees', perItem, setPerItem)} per item.</p>
      <button className="button" type="submit" disabled={busy}>Set limit</button>
      {error && <p className="warning" role="alert">{error}</p>}
    </form>}
  </section>
}