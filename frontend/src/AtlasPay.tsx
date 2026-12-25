// ATLAS Pay: a UPI-style payment popup for the local fake-money simulation.
// It has its own name and look on purpose. A security testbed should not imitate a
// real payment app, and it never asks for a UPI PIN or any real payment credential.
import { useEffect, useRef, useState } from 'react'
import { type BankAccount, PayFrom, accountLabel } from './Account'

export type PayWallet = { balance_paise: number; available_paise: number; reserved_paise: number }
export type PayLedgerEntry = { entry_id: string; entry_type: string; owner_name: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
export type PayMandate = { mandate_id: string; max_total_paise: number; max_per_transaction_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; approved_sellers: string[]; status: string; expires_at: string }
export type MandateDraft = { bank_account_id: string; max_total_paise: number; max_per_transaction_paise: number; duration_days: number; approved_sellers: string[]; acknowledged_unknown_sellers?: string[] }
export type PayRequest = { proposal_id: string; product_name: string; seller: string; seller_label?: string | null; price_paise: number; selected_options?: string | null; reason_codes: string[]; policy_status: string; simulation_only?: boolean; items?: PayItem[] }
/** One product of an order from the cart. */
export type PayItem = { id: string; name: string; quantity: number; price_paise: number; reasons: string[] }
export type PayResult = { status: string; message: string; simulated_transaction_id?: string }

export type AtlasPayView =
  | { kind: 'wallet' }
  | { kind: 'mandate'; draft: MandateDraft; why?: string }
  | { kind: 'message'; text: string }
  | { kind: 'pay'; request: PayRequest }

type Props = {
  view: AtlasPayView
  /** The bank account being paid from, its demo money, and the ones the user can switch to. */
  payFrom: BankAccount
  accounts: BankAccount[]
  onPayFrom: (id: string) => void
  wallet?: PayWallet
  ledger: PayLedgerEntry[]
  mandate: PayMandate | null
  onClose: () => void
  onApproveMandate: (draft: MandateDraft) => Promise<PayMandate | null>
  onPay: (action: 'approve' | 'reject') => Promise<PayResult | null>
  onRevoke: () => Promise<void>
  /** Given when a larger limit would allow the blocked purchase. */
  raise?: { label: string; open: () => void }
  /** Given when the price is above any limit this account could have. */
  overCap?: string
}

const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100)

const REASONS: Record<string, string> = {
  CATEGORY_MISMATCH: 'The item is not the product type you asked for',
  OVER_USER_BUDGET: 'The price is above your budget for this purchase',
  OVER_PER_TRANSACTION_LIMIT: 'The price is above your limit per item',
  OVER_REMAINING_MANDATE: 'Your spending limit does not have enough left',
  OVER_REMAINING_RESERVE: 'Your spending limit does not have enough left',
  UNAPPROVED_SELLER: 'Your limit does not cover this seller',
  MANDATE_INACTIVE_OR_EXPIRED: 'Your spending limit was removed or has expired',
  LIVE_SEARCH_RESULT_EXPIRED_OR_CHANGED: 'This product was chosen too long ago. Choose it again',
  USER_SELECTED_OPTIONS_MISSING: 'The product options were not confirmed',
  ORDER_BLOCKED: 'Another item in this order is not allowed',
  ORDER_CHANGED: 'The order changed. Open your cart and try again',
  BANK_ACCOUNT_REMOVED: 'The bank account was removed',
  LIMIT_ABOVE_ACCOUNT_CAP: 'The spending limit is higher than this type of account allows. Remove it and set a new one',
  PRODUCT_INSPECTION_EXPIRED_OR_CHANGED: 'The checked product details changed',
}
export const humanize = (code: string) => code.startsWith('MISSING_REQUIRED_FEATURE:')
  ? `Missing a feature you required: ${code.split(':').slice(1).join(':')}`
  : REASONS[code] ?? (/^[A-Z_]+$/.test(code) ? code.replaceAll('_', ' ').toLowerCase() : code)

function entryLabel(entry: PayLedgerEntry) {
  if (entry.reserved_delta_paise > 0) return { text: 'Set aside for your limit', amount: `−${inr(entry.amount_paise)}`, tone: 'hold' }
  if (entry.reserved_delta_paise < 0 && entry.balance_delta_paise === 0) return { text: 'Unused money returned', amount: `+${inr(entry.amount_paise)}`, tone: 'in' }
  if (entry.balance_delta_paise < 0) return { text: 'Paid', amount: `−${inr(entry.amount_paise)}`, tone: 'out' }
  return { text: entry.entry_type === 'SIMULATED_INITIAL_CREDIT' ? 'Demo money added' : 'Received', amount: `+${inr(entry.amount_paise)}`, tone: 'in' }
}

function Items({ items }: { items: PayItem[] }) {
  return <ul className="ap-items">{items.map(item => <li key={item.id}><span>{item.quantity > 1 && `${item.quantity} × `}{item.name}</span><b>{inr(item.price_paise * item.quantity)}</b>
    {item.reasons.map(code => <p className="warning" key={code}>{humanize(code)}</p>)}</li>)}</ul>
}

export default function AtlasPay({ view, payFrom, accounts, onPayFrom, overCap, wallet, ledger, mandate, onClose, onApproveMandate, onPay, onRevoke, raise }: Props) {
  const [stage, setStage] = useState<'review' | 'working' | 'done'>('review')
  const [doneMandate, setDoneMandate] = useState<PayMandate | null>(null)
  const [payResult, setPayResult] = useState<PayResult | null>(null)
  const [failure, setFailure] = useState('')

  async function approveMandate(draft: MandateDraft) {
    setStage('working'); setFailure('')
    const created = await onApproveMandate(draft)
    if (created) { setDoneMandate(created); setStage('done') } else { setFailure('The limit could not be set. Close this and try again.'); setStage('review') }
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
    <div ref={box} tabIndex={-1} className="ap-window" role="dialog" aria-modal="true" aria-label="ATLAS Pay" onKeyDown={event => { if (event.key === 'Escape' && !working) onClose() }}>
      <aside className="ap-left">
        <div className="ap-brand">ATLAS Pay</div>
        {view.kind === 'pay' ? <div><p className="ap-kicker">Pay</p><p className="ap-payee">{view.request.seller_label ?? view.request.seller}</p><div className="ap-amount">{inr(view.request.price_paise)}</div><p className="ap-for">{view.request.product_name}</p>{view.request.selected_options && !view.request.selected_options.startsWith('Options not selected') && <small>{view.request.selected_options}</small>}</div>
          : view.kind === 'mandate' ? <div><p className="ap-kicker">ATLAS can spend up to</p><div className="ap-amount">{inr(view.draft.max_total_paise)}</div></div>
            : <div><p className="ap-kicker">Balance</p><div className="ap-amount">{inr(wallet?.balance_paise ?? 0)}</div><small>{inr(wallet?.available_paise ?? 0)} available</small></div>}
        <small>Demo money. Not UPI, and never asks for a PIN.</small>
      </aside>
      <section className="ap-right">
        <button className="icon-button" type="button" aria-label="Close" disabled={working} onClick={onClose}>×</button>

        {view.kind === 'wallet' && <>
          <h2>Spending limit</h2>
          <PayFrom accounts={accounts} value={payFrom.account_id} onChange={onPayFrom} />
          {mandate?.status === 'active' ? <>
            <div className="ap-rows">
              <div><span>Spent</span><b>{inr(mandate.amount_spent_paise)} of {inr(mandate.max_total_paise)}</b></div>
              <div><span>Per item</span><b>{inr(mandate.max_per_transaction_paise)}</b></div>
              <div><span>Ends</span><b>{date(mandate.expires_at)}</b></div>
            </div>
            <div className="ap-meter"><i style={{ width: `${Math.min(100, (mandate.amount_spent_paise / mandate.max_total_paise) * 100)}%` }} /></div>
            <div><button className="button quiet" type="button" disabled={working} onClick={async () => { setStage('working'); await onRevoke(); setStage('review') }}>Remove limit</button></div>
          </> : <p className="ap-muted">No limit is set, so ATLAS cannot spend anything from this account. It can be up to {inr(payFrom.limit_cap_paise)}.</p>}
          <h3>Activity</h3>
          <div className="ap-activity">{ledger.filter(e => !e.owner_name.toLowerCase().startsWith('merchant') && e.entry_type !== 'SIMULATED_MERCHANT_CREDIT').slice(0, 6).map(entry => {
            const label = entryLabel(entry)
            return <div key={entry.entry_id}><span><b>{label.text}</b><small>{date(entry.created_at)}</small></span><strong className={`ap-${label.tone}`}>{label.amount}</strong></div>
          })}{ledger.length === 0 && <p className="ap-muted">Nothing yet.</p>}</div>
        </>}

        {view.kind === 'mandate' && stage !== 'done' && <>
          <h2>Approve this limit?</h2>
          {view.why && <p className="ap-why">{view.why}</p>}
          <div className="ap-rows">
            <div><span>Account</span><b>{accountLabel(payFrom)}</b></div>
            <div><span>In total</span><b>{inr(view.draft.max_total_paise)}</b></div>
            <div><span>Per item</span><b>{inr(view.draft.max_per_transaction_paise)}</b></div>
            <div><span>Lasts</span><b>{view.draft.duration_days} days</b></div>
            <div><span>Stores</span><b>{[...new Set(view.draft.approved_sellers.filter(s => !view.draft.acknowledged_unknown_sellers?.includes(s)).map(s => s.replace(/^www\./, '')))].join(', ')}</b></div>
          </div>
          {view.draft.acknowledged_unknown_sellers?.map(seller => <p className="warning" key={seller}>Also allows {seller}, which ATLAS does not know.</p>)}
          <p className="ap-muted">You still approve every payment, and can remove the limit at any time.</p>
          {failure && <p className="warning" role="alert">{failure}</p>}
          <div className="ap-actions"><button className="button quiet" type="button" disabled={working} onClick={onClose}>Cancel</button><button className="button" type="button" disabled={working} onClick={() => approveMandate(view.draft)}>{working ? 'Approving…' : 'Approve limit'}</button></div>
        </>}
        {view.kind === 'mandate' && stage === 'done' && doneMandate && <div className="ap-done" role="status">
          <h2>Limit set</h2>
          <p>ATLAS can spend up to {inr(doneMandate.max_total_paise)} until {date(doneMandate.expires_at)}.</p>
          <button className="button" type="button" onClick={onClose}>Done</button>
        </div>}

        {view.kind === 'message' && <div className="ap-done"><h2>Not added</h2><p>{view.text}</p><button className="button" type="button" onClick={onClose}>Close</button></div>}

        {view.kind === 'pay' && blocked && <>
          <h2>ATLAS blocked this purchase</h2>
          {view.request.items && <Items items={view.request.items} />}
          <ul className="warning">{[...new Set(view.request.reason_codes.map(humanize))].map(reason => <li key={reason}>{reason}</li>)}</ul>
          {overCap && <p className="ap-muted">{overCap}</p>}
          <div className="ap-actions"><button className="button quiet" type="button" onClick={onClose}>Close</button>{raise && <button className="button" type="button" onClick={raise.open}>{raise.label}</button>}</div>
        </>}

        {view.kind === 'pay' && !blocked && stage !== 'done' && <>
          <h2>Confirm payment</h2>
          {view.request.items && <Items items={view.request.items} />}
          {mandate && <div className="ap-rows">
            <div><span>From</span><b>{accountLabel(payFrom)}</b></div>
            {!view.request.items && <div><span>Within your limit per item</span><b>{inr(mandate.max_per_transaction_paise)}</b></div>}
            <div><span>Left after this</span><b>{inr(Math.max(0, mandate.max_total_paise - mandate.amount_spent_paise - view.request.price_paise))}</b></div>
          </div>}
          <p className="ap-muted">ATLAS checks the seller, your limits and your request again when you pay.</p>
          {view.request.simulation_only && <p className="warning">{view.request.items ? 'These prices were' : 'This price was'} not checked at the store today.</p>}
          {failure && <p className="warning" role="alert">{failure}</p>}
          <div className="ap-actions"><button className="button quiet" type="button" disabled={working} onClick={() => pay('reject')}>Decline</button><button className="button" type="button" disabled={working} onClick={() => pay('approve')}>{working ? 'Paying…' : `Pay ${inr(view.request.price_paise)}`}</button></div>
        </>}
        {view.kind === 'pay' && stage === 'done' && payResult && <div className="ap-done" role="status">
          {payResult.status === 'approved' ? <>
            <h2>{inr(view.request.price_paise)} paid</h2>
            <p>Demo money only. No real order was placed.</p>
            <p className="ap-muted">Reference {payResult.simulated_transaction_id}</p>
          </> : payResult.status === 'rejected' ? <><h2>Payment declined</h2><p>No money moved.</p></>
            : <><h2>Payment blocked</h2><ul className="warning">{(payResult.message.includes(':') ? payResult.message.replace(/^.*?:\s*/, '').split(',') : [payResult.message]).map(code => code.trim()).filter(Boolean).map(code => <li key={code}>{humanize(code)}</li>)}</ul></>}
          <button className="button" type="button" onClick={onClose}>Done</button>
        </div>}
      </section>
    </div>
  </div>
}
