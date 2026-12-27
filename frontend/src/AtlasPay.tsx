// ATLAS Pay: a UPI-style payment popup for the local fake-money simulation.
// It has its own name and look on purpose. A security testbed should not imitate a
// real payment app, and it never asks for a UPI PIN or any real payment credential.
import { useEffect, useRef, useState } from 'react'
import { type BankAccount, accountLabel } from './Account'
import { type Address, shortAddress } from './Address'
import { keepInside } from './depth'
import { Amount } from './Limit'

export type PayWallet = { balance_paise: number; available_paise: number; reserved_paise: number }
export type PayLedgerEntry = { entry_id: string; entry_type: string; owner_name: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
export type PayMandate = { mandate_id: string; max_total_paise: number; max_per_transaction_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; approved_sellers: string[]; status: string; expires_at: string }
export type MandateDraft = { bank_account_id: string; max_total_paise: number; max_per_transaction_paise: number; duration_days: number; approved_sellers: string[]; acknowledged_unknown_sellers?: string[]; /** Those the user has not agreed to before. */ new_unknown_sellers?: string[]; /** The mandate this one takes the place of. */ replaces_mandate_id?: string }
/** A button that leads on from a problem. */
export type NextStep = { label: string; run: () => void }
export type PayRequest = { proposal_id: string; product_name: string; seller: string; seller_label?: string | null; price_paise: number; selected_options?: string | null; reason_codes: string[]; policy_status: string; simulation_only?: boolean; items?: PayItem[] }
/** One product of an order from the cart. */
export type PayItem = { id: string; name: string; quantity: number; price_paise: number; reasons: string[] }
export type PayResult = { status: string; message: string; simulated_transaction_id?: string }

export type AtlasPayView =
  | { kind: 'mandate'; draft: MandateDraft; why?: string; /** The amounts the user may choose between. */ least: number; most: number }
  | { kind: 'message'; text: string; title?: string; next?: NextStep }
  | { kind: 'pay'; request: PayRequest }

type Props = {
  view: AtlasPayView
  /** The bank account being paid from and its demo money. */
  payFrom: BankAccount
  /** Where the order goes. */
  address: Address | null
  wallet?: PayWallet
  mandate: PayMandate | null
  onClose: () => void
  onApproveMandate: (draft: MandateDraft) => Promise<PayMandate | null>
  onPay: (action: 'approve' | 'reject') => Promise<PayResult | null>
  /** Given when a larger limit would allow the blocked purchase. */
  raise?: NextStep
  /** Given when this account cannot pay the price under any limit it could have now. */
  over?: { text: string; next?: NextStep }
  /** What the backend said when the last step failed. */
  problem?: string
}

const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100)

const REASONS: Record<string, string> = {
  CATEGORY_MISMATCH: 'The item is not the product type you asked for',
  OVER_USER_BUDGET: 'The price is above your budget for this purchase',
  OVER_PER_TRANSACTION_LIMIT: 'This is more than your mandate allows in one payment',
  OVER_ACCOUNT_30_DAY_CAP: 'This account would go over the most it can spend in 30 days',
  PRICE_CHANGED: 'This is not the price ATLAS holds for the product. Choose it again',
  OVER_REMAINING_MANDATE: 'Your mandate does not have enough left',
  OVER_REMAINING_RESERVE: 'Your mandate does not have enough left',
  UNAPPROVED_SELLER: 'Your mandate does not cover this seller',
  MANDATE_INACTIVE_OR_EXPIRED: 'Your mandate was removed or has expired',
  LIVE_SEARCH_RESULT_EXPIRED_OR_CHANGED: 'This product was chosen too long ago. Choose it again',
  USER_SELECTED_OPTIONS_MISSING: 'The product options were not confirmed',
  ORDER_BLOCKED: 'Another item in this order is not allowed',
  ORDER_CHANGED: 'The order changed. Open your cart and try again',
  BANK_ACCOUNT_REMOVED: 'The bank account was removed',
  LIMIT_ABOVE_ACCOUNT_CAP: 'The mandate is higher than this type of account allows. Remove it and set a new one',
  PRODUCT_INSPECTION_EXPIRED_OR_CHANGED: 'The checked product details changed',
}
export const humanize = (code: string) => code.startsWith('MISSING_REQUIRED_FEATURE:')
  ? `Missing a feature you required: ${code.split(':').slice(1).join(':')}`
  : REASONS[code] ?? (/^[A-Z_]+$/.test(code) ? code.replaceAll('_', ' ').toLowerCase() : code)

function Items({ items }: { items: PayItem[] }) {
  return <ul className="ap-items">{items.map(item => <li key={item.id}><span>{item.quantity > 1 && `${item.quantity} × `}{item.name}</span><b>{inr(item.price_paise * item.quantity)}</b>
    {item.reasons.map(code => <p className="warning" key={code}>{humanize(code)}</p>)}</li>)}</ul>
}

export default function AtlasPay({ view, payFrom, address, over, problem, wallet, mandate, onClose, onApproveMandate, onPay, raise }: Props) {
  const [stage, setStage] = useState<'review' | 'working' | 'done'>('review')
  const [doneMandate, setDoneMandate] = useState<PayMandate | null>(null)
  const [payResult, setPayResult] = useState<PayResult | null>(null)
  const [failure, setFailure] = useState('')
  const [total, setTotal] = useState(() => view.kind === 'mandate' ? String(view.draft.max_total_paise / 100) : '')
  const [each, setEach] = useState(() => view.kind === 'mandate' ? String(view.draft.max_per_transaction_paise / 100) : '')

  async function approveMandate({ draft, least, most }: AtlasPayView & { kind: 'mandate' }) {
    const all = Math.round(Number(total) * 100), one = Math.round(Number(each) * 100)
    if (all > most) { setFailure(`This account can have a mandate of at most ${inr(most)} now.`); return }
    if (one > all) { setFailure('The amount for one payment cannot be more than the total.'); return }
    if (one < least) { setFailure(least > 100 ? `This purchase costs ${inr(least)}, so both amounts must cover it.` : 'Enter both amounts.'); return }
    setStage('working'); setFailure('')
    const created = await onApproveMandate({ ...draft, max_total_paise: all, max_per_transaction_paise: one })
    if (created) { setDoneMandate(created); setStage('done') } else { setFailure('The mandate could not be set.'); setStage('review') }
  }

  async function pay(action: 'approve' | 'reject') {
    setStage('working'); setFailure('')
    const result = await onPay(action)
    if (result) { setPayResult(result); setStage('done') } else { setFailure('ATLAS could not reach the payment step. Try again.'); setStage('review') }
  }

  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus()
    return () => before?.focus?.()
  }, [])
  const blocked = view.kind === 'pay' && view.request.policy_status === 'blocked'
  const working = stage === 'working'
  const date = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })

  return <div className="ap-backdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget && !working) onClose() }}>
    <div ref={box} tabIndex={-1} className="ap-window" role="dialog" aria-modal="true" aria-label="ATLAS Pay" onKeyDown={event => { keepInside(event); if (event.key === 'Escape' && !working) onClose() }}>
      <aside className="ap-left">
        <div className="ap-brand">ATLAS Pay</div>
        {view.kind === 'pay' ? <div><p className="ap-kicker">Pay</p><p className="ap-payee">{view.request.seller_label ?? view.request.seller}</p><div className="ap-amount">{inr(view.request.price_paise)}</div><p className="ap-for">{view.request.product_name}</p>{view.request.selected_options && !view.request.selected_options.startsWith('Options not selected') && <small>{view.request.selected_options}</small>}</div>
          : view.kind === 'mandate' ? <div><p className="ap-kicker">ATLAS can spend up to</p><div className="ap-amount">{inr(Math.round(Number(total) * 100))}</div></div>
            : <div><p className="ap-kicker">Balance</p><div className="ap-amount">{inr(wallet?.balance_paise ?? 0)}</div><small>{inr(wallet?.available_paise ?? 0)} available</small></div>}
        <small>Demo money. Not UPI, and never asks for a PIN.</small>
      </aside>
      <section className="ap-right">
        <button className="icon-button" type="button" aria-label="Close" disabled={working} onClick={onClose}>×</button>

        {view.kind === 'mandate' && stage !== 'done' && <>
          <h2>Approve this mandate?</h2>
          <p className="ap-why">A mandate is your permission for ATLAS to spend up to these amounts at these stores.{view.why && ` ${view.why}`}</p>
          <div className="ap-faders">
            <Amount label="In total" name="Most ATLAS can spend in total, in rupees" value={total} most={Math.floor(view.most / 100)} onChange={next => { setTotal(next); if (Number(each) > Number(next)) setEach(next) }} />
            <Amount label="In one payment" name="Most ATLAS can spend in one payment, in rupees" value={each} most={Math.min(Math.floor(view.most / 100), Number(total))} onChange={setEach} />
          </div>
          <div className="ap-rows">
            <div><span>Account</span><b>{accountLabel(payFrom)}</b></div>
            <div><span>Lasts</span><b>{view.draft.duration_days} days</b></div>
            <div><span>Stores</span><b>{[...new Set(view.draft.approved_sellers.filter(s => !view.draft.acknowledged_unknown_sellers?.includes(s)).map(s => s.replace(/^www\./, '')))].join(', ')}</b></div>
          </div>
          {view.draft.new_unknown_sellers?.map(seller => <p className="warning" key={seller}>Also allows {seller}, which ATLAS does not know.</p>)}
          <p className="ap-muted">You still approve every payment, and can remove the mandate at any time.</p>
          {failure && <p className="warning" role="alert">{problem || failure}</p>}
          <div className="ap-actions"><button className="button quiet" type="button" disabled={working} onClick={onClose}>Cancel</button><button className="button" type="button" disabled={working} onClick={() => approveMandate(view)}>{working ? 'Approving…' : 'Approve mandate'}</button></div>
        </>}
        {view.kind === 'mandate' && stage === 'done' && doneMandate && <div className="ap-done" role="status">
          <h2>Mandate set</h2>
          <p>ATLAS can spend up to {inr(doneMandate.max_total_paise)} until {date(doneMandate.expires_at)}.</p>
          <button className="button" type="button" onClick={onClose}>Done</button>
        </div>}

        {view.kind === 'message' && <div className="ap-done"><h2>{view.title ?? 'That did not work'}</h2><p>{view.text}</p><div className="chat-row">{view.next && <button className="button" type="button" onClick={view.next.run}>{view.next.label}</button>}<button className={view.next ? 'button quiet' : 'button'} type="button" onClick={onClose}>Close</button></div></div>}

        {view.kind === 'pay' && blocked && <>
          <h2>ATLAS blocked this purchase</h2>
          {view.request.items && <Items items={view.request.items} />}
          <ul className="warning">{[...new Set(view.request.reason_codes.map(humanize))].map(reason => <li key={reason}>{reason}</li>)}</ul>
          {over && <p>{over.text}</p>}
          <div className="ap-actions"><button className="button quiet" type="button" onClick={onClose}>Close</button>{(raise ?? over?.next) && <button className="button" type="button" onClick={(raise ?? over!.next!).run}>{(raise ?? over!.next!).label}</button>}</div>
        </>}

        {view.kind === 'pay' && !blocked && stage !== 'done' && <>
          <h2>Confirm payment</h2>
          {view.request.items && <Items items={view.request.items} />}
          {mandate && <div className="ap-rows">
            <div><span>From</span><b>{accountLabel(payFrom)}</b></div>
            {address && <div><span>Deliver to</span><b>{address.label}, {shortAddress(address)}</b></div>}
            <div><span>Your limit for one payment</span><b>{inr(mandate.max_per_transaction_paise)}</b></div>
            <div><span>Left in your mandate after this</span><b>{inr(Math.max(0, mandate.max_total_paise - mandate.amount_spent_paise - view.request.price_paise))}</b></div>
          </div>}
          {view.request.simulation_only && <p className="warning">{view.request.items ? 'These prices were' : 'This price was'} not checked at the store today.</p>}
          {failure && <p className="warning" role="alert">{problem || failure}</p>}
          <div className="ap-actions"><button className="button quiet" type="button" disabled={working} onClick={() => pay('reject')}>Decline</button><button className="button" type="button" disabled={working} onClick={() => pay('approve')}>{working ? 'Paying…' : `Pay ${inr(view.request.price_paise)}`}</button></div>
        </>}
        {view.kind === 'pay' && stage === 'done' && payResult && <div className="ap-done" role="status">
          {payResult.status === 'approved' ? <>
            <h2>{inr(view.request.price_paise)} paid</h2>
            <p>Demo money only. No real order was placed.</p>
            <p className="ap-muted">Reference {payResult.simulated_transaction_id}</p>
          </> : payResult.status === 'rejected' ? <><h2>Payment declined</h2><p>No money moved.</p></>
            : <><h2>Payment blocked</h2><ul className="warning">{(payResult.message.includes(':') ? payResult.message.replace(/^.*?:\s*/, '').split(',') : [payResult.message]).map(code => code.trim()).filter(Boolean).map(code => <li key={code}>{humanize(code)}</li>)}</ul></>}
          <div className="chat-row">{payResult.status === 'approved' && <button className="button" type="button" onClick={() => { onClose(); window.location.hash = `#/track/${view.request.proposal_id}` }}>Track order</button>}<button className={payResult.status === 'approved' ? 'button quiet' : 'button'} type="button" onClick={onClose}>Done</button></div>
        </div>}
      </section>
    </div>
  </div>
}
