// Everything this person has paid for, newest first. Each order opens into its bill.
import { useEffect, useState } from 'react'
import { type BankAccount, accountLabel, send } from './Account'
import { Photo, iconFor, productHash, tidy } from './Browse'
import type { Address } from './Address'
import { Lines } from './Address'
import { inr, leaning } from './depth'
import { whereIs } from './Track'

type Bought = { name: string; seller: string; quantity: number; price_paise: number; category: string; item_id: string | null; image_url: string | null }
export type Tracking = { steps: { key: string; title: string; detail: string; at: string }[] }
export type Purchase = { address?: Omit<Address, 'address_id'> | null; tracking?: Tracking | null; purchase_id: string; bill_no?: string | null; paid_at: string; bank_account_id: string | null; account_ending: string | null; total_paise: number; mandate_total_paise?: number | null; mandate_left_paise?: number | null; items: Bought[] }

const day = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })

function Bill({ purchase: p, from }: { purchase: Purchase; from: string }) {
  return <div className="bill">
    <div className="bill-head"><b>ATLAS</b><span>Bill</span></div>
    <dl className="bill-facts">
      {p.bill_no && <div><dt>Bill number</dt><dd>{p.bill_no}</dd></div>}
      <div><dt>Paid on</dt><dd>{day(p.paid_at)}, {new Date(p.paid_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</dd></div>
      <div><dt>Paid from</dt><dd>{from}</dd></div>
    </dl>
    {p.address && <div className="bill-to"><span>Deliver to</span><address><Lines of={p.address} /></address></div>}
    <table><thead><tr><th>Product</th><th>Price</th><th>Qty</th><th>Amount</th></tr></thead>
      <tbody>{p.items.map((item, n) => <tr key={n}>
        <td>{item.item_id ? <a href={productHash(item.category, item.item_id)}>{tidy(item.name)}</a> : tidy(item.name)}<small>Sold by {item.seller}</small></td>
        <td>{inr(item.price_paise)}</td><td>{item.quantity}</td><td>{inr(item.price_paise * item.quantity)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th colSpan={3}>Total</th><td>{inr(p.total_paise)}</td></tr></tfoot></table>
    {p.mandate_total_paise != null && <dl className="bill-facts bill-limit">
      <div><dt>Your spending limit</dt><dd>{inr(p.mandate_total_paise)}</dd></div>
      {p.mandate_left_paise != null && <div><dt>Left after this payment</dt><dd>{inr(p.mandate_left_paise)}</dd></div>}
    </dl>}
    <p className="stamp">Paid<small>demo money</small></p>
    <p className="bill-note">A practice bill, not a tax invoice. Nothing was ordered from the stores.</p>
  </div>
}

export default function Orders({ accounts, show }: { accounts: BankAccount[]; /** The order whose bill is open at first. */ show: string | null }) {
  const [purchases, setPurchases] = useState<Purchase[] | null>(null)
  const [open, setOpen] = useState(show)
  const [now, setNow] = useState(Date.now()) // moves the delivery status along
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 5000); return () => window.clearInterval(timer) }, [])
  const [error, setError] = useState('')
  useEffect(() => { send<Purchase[]>('GET', '/purchases').then(setPurchases).catch(e => setError(e.message)) }, [])

  return <section className="orders">
    <h1 className="page-title">Your orders</h1>
    {error && <p className="warning" role="alert">{error}</p>}
    {purchases?.length === 0 && <div className="nothing"><p>What you buy shows up here, with its bill.</p><a className="button" href="#/">Look around</a></div>}
    <ul>{purchases?.map(p => {
      const account = accounts.find(a => a.account_id === p.bank_account_id), from = account ? accountLabel(account) : p.account_ending ? `Account ending ${p.account_ending}` : 'A removed account'
      const is = open === p.purchase_id, more = p.items.length - 1, where = p.tracking && whereIs(p.tracking, now)
      return <li key={p.purchase_id} className={is ? 'order open' : 'order'}>
        <div className="order-front slab" {...leaning(2)}>
          <button type="button" aria-expanded={is} aria-controls={`bill-${p.purchase_id}`} onClick={() => setOpen(is ? null : p.purchase_id)}>
          <span className="pile" aria-hidden="true">{p.items.slice(0, 3).map((item, n) => <Photo key={n} url={item.image_url} icon={iconFor(item.category)} />)}</span>
          <span className="order-what"><b>{tidy(p.items[0]?.name ?? 'Order')}</b><small>{more > 0 && `and ${more} more, `}{day(p.paid_at)}</small></span>
          <span className="order-total"><b>{inr(p.total_paise)}</b><small>{is ? 'Fold the bill' : 'Open the bill'}</small></span>
          </button>
          {where && <a className="order-way" href={`#/track/${p.purchase_id}`}><b>{p.tracking!.steps[where.step].title}</b><span>Track order</span></a>}
        </div>
        <div className="bill-place" id={`bill-${p.purchase_id}`} inert={!is}><div><Bill purchase={p} from={from} /></div></div>
      </li>
    })}</ul>
  </section>
}