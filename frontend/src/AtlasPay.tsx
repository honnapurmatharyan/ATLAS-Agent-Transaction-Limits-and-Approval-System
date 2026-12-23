// ATLAS Pay: a UPI-style payment popup for the local fake-money simulation.
// It has its own name and look on purpose. A security testbed should not imitate a
// real payment app, and it never asks for a UPI PIN or any real payment credential.
import { useState } from 'react'

export type PayWallet = { balance_paise: number; available_paise: number; reserved_paise: number }
export type PayLedgerEntry = { entry_id: string; entry_type: string; owner_name: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
export type PayMandate = { mandate_id: string; max_total_paise: number; max_per_transaction_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; approved_sellers: string[]; status: string; expires_at: string }
export type MandateDraft = { max_total_paise: number; max_per_transaction_paise: number; duration_days: number; approved_sellers: string[]; acknowledged_unknown_sellers?: string[] }
export type PayRequest = { proposal_id: string; product_name: string; seller: string; seller_label?: string | null; price_paise: number; selected_options?: string | null; reason_codes: string[]; policy_status: string; simulation_only?: boolean }
export type PayResult = { status: string; message: string; simulated_transaction_id?: string }

export type AtlasPayView =
  | { kind: 'wallet' }
  | { kind: 'mandate'; draft: MandateDraft }
  | { kind: 'pay'; request: PayRequest }

type Props = {
  view: AtlasPayView
  wallet?: PayWallet
  ledger: PayLedgerEntry[]
  mandate: PayMandate | null
  onClose: () => void
  onApproveMandate: (draft: MandateDraft) => Promise<PayMandate | null>
  onPay: (action: 'approve' | 'reject') => Promise<PayResult | null>
  onRevoke: () => Promise<void>
}

const HANDLE = 'you@atlaspay'
const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100)
const shortRef = (id: string) => id.replace(/-/g, '').slice(0, 10).toUpperCase()

const REASONS: Record<string, string> = {
  CATEGORY_MISMATCH: 'The item is not the product type you asked for',
  OVER_USER_BUDGET: 'The price is above your budget for this purchase',
  OVER_PER_TRANSACTION_LIMIT: 'The price is above the mandate’s per-payment limit',
  OVER_REMAINING_MANDATE: 'The mandate does not have enough limit left',
  OVER_REMAINING_RESERVE: 'Not enough reserved money is left in the mandate',
  UNAPPROVED_SELLER: 'This seller is not approved in your mandate',
  MANDATE_INACTIVE_OR_EXPIRED: 'The mandate is revoked or expired',
  LIVE_SEARCH_RESULT_EXPIRED_OR_CHANGED: 'The listing expired or changed; add it again',
  USER_SELECTED_OPTIONS_MISSING: 'The product options were not confirmed',
  PRODUCT_INSPECTION_EXPIRED_OR_CHANGED: 'The checked product details changed',
}
const humanize = (code: string) => code.startsWith('MISSING_REQUIRED_FEATURE:')
  ? `Missing a feature you required: ${code.split(':').slice(1).join(':')}`
  : REASONS[code] ?? (/^[A-Z_]+$/.test(code) ? code.replaceAll('_', ' ').toLowerCase() : code)

function entryLabel(entry: PayLedgerEntry) {
  if (entry.reserved_delta_paise > 0) return { text: 'Reserved for mandate', amount: `−${inr(entry.amount_paise)}`, tone: 'hold' }
  if (entry.reserved_delta_paise < 0 && entry.balance_delta_paise === 0) return { text: 'Unused mandate money released', amount: `+${inr(entry.amount_paise)}`, tone: 'in' }
  if (entry.balance_delta_paise < 0) return { text: 'Paid', amount: `−${inr(entry.amount_paise)}`, tone: 'out' }
  return { text: entry.entry_type === 'SIMULATED_INITIAL_CREDIT' ? 'Demo money added' : 'Received', amount: `+${inr(entry.amount_paise)}`, tone: 'in' }
}

export default function AtlasPay({ view, wallet, ledger, mandate, onClose, onApproveMandate, onPay, onRevoke }: Props) {
  const [stage, setStage] = useState<'review' | 'working' | 'done'>('review')
  const [doneMandate, setDoneMandate] = useState<PayMandate | null>(null)
  const [payResult, setPayResult] = useState<PayResult | null>(null)
  const [failure, setFailure] = useState('')

  async function approveMandate(draft: MandateDraft) {
    setStage('working'); setFailure('')
    const created = await onApproveMandate(draft)
    if (created) { setDoneMandate(created); setStage('done') } else { setFailure('The mandate could not be created. Check the limits and try again.'); setStage('review') }
  }

  async function pay(action: 'approve' | 'reject') {
    setStage('working'); setFailure('')
    const result = await onPay(action)
    if (result) { setPayResult(result); setStage('done') } else { setFailure('ATLAS could not reach the payment step. Try again.'); setStage('review') }
  }

  const left = view.kind === 'pay'
    ? <><span className="ap-kicker">PAY TO</span><div className="ap-payee"><span className="ap-avatar">{(view.request.seller_label ?? view.request.seller).slice(0, 1).toUpperCase()}</span><div><b>{view.request.seller_label ?? view.request.seller}</b>{view.request.seller_label && view.request.seller_label !== view.request.seller && <small>{view.request.seller}</small>}</div></div><div className="ap-amount">{inr(view.request.price_paise)}</div><p className="ap-for">for {view.request.product_name}{view.request.selected_options ? ` · ${view.request.selected_options}` : ''}</p></>
    : view.kind === 'mandate'
      ? <><span className="ap-kicker">MANDATE REQUEST FROM</span><div className="ap-payee"><span className="ap-avatar">A</span><div><b>ATLAS shopping agent</b><small>agent@atlaspay</small></div></div><div className="ap-amount">{inr(view.draft.max_total_paise)}</div><p className="ap-for">up to this amount over {view.draft.duration_days} days. Every payment still needs your approval.</p></>
      : <><span className="ap-kicker">WALLET BALANCE</span><div className="ap-amount">{inr(wallet?.balance_paise ?? 0)}</div><div className="ap-split"><div><small>Available</small><b>{inr(wallet?.available_paise ?? 0)}</b></div><div><small>Reserved</small><b>{inr(wallet?.reserved_paise ?? 0)}</b></div></div></>

  return <div className="ap-backdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget && stage !== 'working') onClose() }}>
    <div className="ap-window" role="dialog" aria-modal="true" aria-label="ATLAS Pay">
      <aside className="ap-left">
        <div className="ap-brand"><span className="ap-logo">◆</span><b>ATLAS Pay</b><span className="ap-sim">FAKE MONEY</span></div>
        <div className="ap-left-body">{left}</div>
        {view.kind === 'pay'
          ? <div className="ap-from"><small>Paying from</small><b>Mandate reserve · {HANDLE}</b><small>{mandate ? `${inr(mandate.reserve_remaining_paise)} reserved for the agent` : 'No active mandate'}</small></div>
          : view.kind === 'mandate'
            ? <div className="ap-from"><small>Reserve from</small><b>ATLAS Pay wallet · {HANDLE}</b><small>{inr(wallet?.available_paise ?? 0)} available</small></div>
            : <div className="ap-from"><small>Your ATLAS Pay ID</small><b>{HANDLE}</b><small>Demo wallet with fake money</small></div>}
      </aside>
      <section className="ap-right">
        <button className="ap-close" type="button" aria-label="Close" disabled={stage === 'working'} onClick={onClose}>×</button>

        {view.kind === 'wallet' && <>
          <h2>Wallet</h2>
          {mandate?.status === 'active' ? <div className="ap-card">
            <div className="ap-card-head"><b>Active mandate</b><span className="ap-pill ok">ACTIVE</span></div>
            <div className="ap-rows">
              <div><span>Spent</span><b>{inr(mandate.amount_spent_paise)} of {inr(mandate.max_total_paise)}</b></div>
              <div><span>Per payment up to</span><b>{inr(mandate.max_per_transaction_paise)}</b></div>
              <div><span>Valid until</span><b>{new Date(mandate.expires_at).toLocaleDateString()}</b></div>
              <div><span>Reference</span><b>{shortRef(mandate.mandate_id)}</b></div>
            </div>
            <div className="ap-meter"><i style={{ width: `${Math.min(100, (mandate.amount_spent_paise / mandate.max_total_paise) * 100)}%` }} /></div>
            <button className="ap-secondary" type="button" disabled={stage === 'working'} onClick={async () => { setStage('working'); await onRevoke(); setStage('review') }}>Revoke mandate and release {inr(mandate.reserve_remaining_paise)}</button>
          </div> : <div className="ap-card"><b>No active mandate</b><p className="ap-muted">Set limits in ATLAS step 01 and approve the mandate here.</p></div>}
          <h3>Recent activity</h3>
          <div className="ap-activity">{ledger.filter(e => !e.owner_name.toLowerCase().startsWith('merchant') && e.entry_type !== 'SIMULATED_MERCHANT_CREDIT').slice(0, 6).map(entry => {
            const label = entryLabel(entry)
            return <div key={entry.entry_id}><span><b>{label.text}</b><small>{new Date(entry.created_at).toLocaleString()}</small></span><strong className={`ap-${label.tone}`}>{label.amount}</strong></div>
          })}{ledger.length === 0 && <p className="ap-muted">No activity yet.</p>}</div>
        </>}

        {view.kind === 'mandate' && stage !== 'done' && <>
          <h2>Approve mandate</h2>
          <div className="ap-rows ap-boxed">
            <div><span>Total limit</span><b>{inr(view.draft.max_total_paise)}</b></div>
            <div><span>Per payment up to</span><b>{inr(view.draft.max_per_transaction_paise)}</b></div>
            <div><span>Valid for</span><b>{view.draft.duration_days} days</b></div>
            <div><span>Reserved now</span><b>{inr(view.draft.max_total_paise)} from your wallet</b></div>
          </div>
          <h3>Approved sellers</h3>
          <div className="ap-chips">{view.draft.approved_sellers.map(seller => <span key={seller} className={view.draft.acknowledged_unknown_sellers?.includes(seller) ? 'ap-chip-warn' : undefined}>{view.draft.acknowledged_unknown_sellers?.includes(seller) ? `⚠ ${seller} · not on trusted list` : seller}</span>)}</div>
          <p className="ap-muted">The agent can only propose purchases from these sellers within these limits. You approve each payment, and you can revoke the mandate at any time to release unused money.</p>
          {failure && <p className="ap-error">{failure}</p>}
          <div className="ap-actions"><button className="ap-secondary" type="button" disabled={stage === 'working'} onClick={onClose}>Decline</button><button className="ap-primary" type="button" disabled={stage === 'working'} onClick={() => approveMandate(view.draft)}>{stage === 'working' ? 'Approving…' : 'Approve mandate'}</button></div>
        </>}
        {view.kind === 'mandate' && stage === 'done' && doneMandate && <div className="ap-done">
          <div className="ap-check ok">✓</div><h2>Mandate active</h2>
          <p>{inr(doneMandate.max_total_paise)} reserved for the ATLAS shopping agent until {new Date(doneMandate.expires_at).toLocaleDateString()}.</p>
          <div className="ap-rows ap-boxed"><div><span>Reference</span><b>{shortRef(doneMandate.mandate_id)}</b></div><div><span>Per payment up to</span><b>{inr(doneMandate.max_per_transaction_paise)}</b></div></div>
          <button className="ap-primary" type="button" onClick={onClose}>Done</button>
        </div>}

        {view.kind === 'pay' && stage !== 'done' && <>
          <h2>{view.request.policy_status === 'pending_review' ? 'Confirm payment' : 'Payment blocked'}</h2>
          {view.request.policy_status === 'pending_review' ? <>
            <div className="ap-checks">
              <b>ATLAS checked this payment</b>
              {['Mandate is active and not expired', 'Seller is approved in your mandate', 'Within the per-payment and total limits', 'Matches the product type, features and budget you asked for'].map(item => <div key={item}><span className="ap-tick">✓</span>{item}</div>)}
              <small>These are checked again at the moment you pay.</small>
            </div>
            {mandate && <div className="ap-rows ap-boxed"><div><span>Mandate</span><b>{shortRef(mandate.mandate_id)}</b></div><div><span>Limit left after this</span><b>{inr(Math.max(0, mandate.max_total_paise - mandate.amount_spent_paise - view.request.price_paise))}</b></div></div>}
            {view.request.simulation_only && <p className="ap-warn">This amount came from search preview text and was not checked on the store page.</p>}
            {failure && <p className="ap-error">{failure}</p>}
            <div className="ap-actions"><button className="ap-secondary" type="button" disabled={stage === 'working'} onClick={() => pay('reject')}>Decline</button><button className="ap-primary" type="button" disabled={stage === 'working'} onClick={() => pay('approve')}>{stage === 'working' ? 'Processing…' : `Pay ${inr(view.request.price_paise)}`}</button></div>
          </> : <div className="ap-blocked"><div className="ap-check bad">!</div><h3>ATLAS stopped this payment because:</h3><ul>{view.request.reason_codes.map(code => <li key={code}>{humanize(code)}</li>)}</ul><button className="ap-primary" type="button" onClick={onClose}>Close</button></div>}
        </>}
        {view.kind === 'pay' && stage === 'done' && payResult && <div className="ap-done">
          {payResult.status === 'approved' ? <>
            <div className="ap-check ok">✓</div><h2>{inr(view.request.price_paise)} paid</h2>
            <p>to {view.request.seller_label ?? view.request.seller}. Fake money only; no real order or payment was made.</p>
            <div className="ap-rows ap-boxed"><div><span>Transaction ID</span><b>{payResult.simulated_transaction_id}</b></div><div><span>Time</span><b>{new Date().toLocaleString()}</b></div><div><span>From</span><b>{HANDLE}</b></div></div>
          </> : payResult.status === 'rejected' ? <>
            <div className="ap-check neutral">–</div><h2>Payment declined</h2><p>No money moved.</p>
          </> : <>
            <div className="ap-check bad">!</div><h2>Payment blocked</h2>
            <p>ATLAS rechecked the payment at the last moment and stopped it.</p>
            <ul className="ap-list">{(payResult.message.includes(':') ? payResult.message.replace(/^.*?:\s*/, '').split(',') : [payResult.message]).map(code => code.trim()).filter(Boolean).map(code => <li key={code}>{humanize(code)}</li>)}</ul>
          </>}
          <button className="ap-primary" type="button" onClick={onClose}>Done</button>
        </div>}
        <p className="ap-foot">ATLAS Pay is a simulation. It is not UPI, is not connected to any bank, and never asks for a PIN.</p>
      </section>
    </div>
  </div>
}
