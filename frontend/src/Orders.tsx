// Everything this person has paid for, newest first.
import { useEffect, useState } from 'react'
import { type BankAccount, accountLabel, send } from './Account'
import { Photo, iconFor, productHash, tidy } from './Browse'

type Bought = { name: string; seller: string; quantity: number; price_paise: number; category: string; item_id: string | null; image_url: string | null }
type Purchase = { purchase_id: string; paid_at: string; bank_account_id: string | null; account_ending: string | null; total_paise: number; simulated: boolean; items: Bought[] }

const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`

export default function Orders({ accounts }: { accounts: BankAccount[] }) {
  const [purchases, setPurchases] = useState<Purchase[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { send<Purchase[]>('GET', '/purchases').then(setPurchases).catch(e => setError(e.message)) }, [])

  return <section className="orders">
    <h1>Your orders</h1>
    {error && <p className="warning" role="alert">{error}</p>}
    {purchases?.length === 0 && <div className="cart-empty"><p>What you buy shows up here.</p><a className="button" href="#/">Look around</a></div>}
    {purchases && purchases.length > 0 && <>
      <p className="note">Paid with demo money. Nothing was sent by the stores.</p>
      <ul>{purchases.map(p => {
        const from = accounts.find(a => a.account_id === p.bank_account_id)
        return <li key={p.purchase_id} className="order">
          <div className="order-head">
            <span><small>Paid on</small>{new Date(p.paid_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
            <span><small>From</small>{from ? accountLabel(from) : p.account_ending ? `Account ending ${p.account_ending}` : 'A removed account'}</span>
            <span><small>Total</small><strong>{inr(p.total_paise)}</strong></span>
          </div>
          <ul>{p.items.map((item, n) => <li key={n}>
            <Photo url={item.image_url} icon={iconFor(item.category)} />
            <div>{item.item_id ? <a href={productHash(item.category, item.item_id)}>{tidy(item.name)}</a> : <b>{tidy(item.name)}</b>}<small>{item.seller}{item.quantity > 1 && `, ${item.quantity} at ${inr(item.price_paise)} each`}</small></div>
          </li>)}</ul>
        </li>
      })}</ul>
    </>}
  </section>
}