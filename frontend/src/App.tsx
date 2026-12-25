import { type FormEvent, useEffect, useRef, useState } from 'react'
import { type BrowseItem, CategoryBar, CategoryGrid, CategoryPage, Photo, iconFor, tidy, useBrowseCategory } from './Browse'
import AtlasPay, { type AtlasPayView, type MandateDraft, humanize } from './AtlasPay'
import Chat from './Chat'

type Product = { product_id: string; name: string; category: string; seller: string; price_paise: number; source_candidate_id?: string | null; source_url?: string | null; allowlisted_site?: string | null; selected_options?: string | null; simulation_only?: boolean }
type Proposal = { proposal_id: string; mandate_id: string; product: Product; policy_status: string; reason_codes: string[] }
type Mandate = { mandate_id: string; max_total_paise: number; max_per_transaction_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; released_paise: number; approved_sellers: string[]; status: string; expires_at: string }
type Result = { status: string; message: string; simulated_transaction_id?: string }
type WalletAccount = { account_id: string; owner_name: string; balance_paise: number; reserved_paise: number; available_paise: number; account_type: string }
type LedgerEntry = { entry_id: string; reference_id: string; account_id: string; owner_name: string; entry_type: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
export type SearchCandidate = { capture_source?: 'extension' | 'browse'; page_price_paise?: number | null; page_options?: string | null; candidate_id: string; title: string; url: string; rank_score: number; category_match: boolean; indicative_price_paise?: number | null; allowlisted_site: string; agent_reason?: string; seller_trust?: 'trusted' | 'unknown' }
/** What the user asked for. The backend checks the chosen product against it. */
export type Need = { request: string; category: string; features: string[]; budget_rupees: number }

// Same origin when the backend serves this page; the Vite dev server has no API of its own.
const API = import.meta.env.DEV ? 'http://127.0.0.1:8000/api' : '/api'
const WALLET_RUPEES = 20000 // the demo wallet's full balance, used when no budget is stated
const LIMIT_DAYS = 30
// Must match backend/atlas/categories.py CATEGORIES.
const CATEGORY_OPTIONS: [string, string][] = [
  ['backpack', 'Backpack'], ['headphones', 'Headphones'], ['shoes', 'Shoes'], ['watch', 'Watch'],
  ['phone', 'Phone'], ['laptop', 'Laptop'], ['tablet', 'Tablet'], ['mouse', 'Mouse'], ['keyboard', 'Keyboard'],
  ['monitor', 'Monitor'], ['speaker', 'Speaker'], ['power bank', 'Power bank'], ['other', 'Something else'],
]
// The stores ATLAS browses (backend/atlas/browse.py). A new limit covers them; the user sees the list before approving.
const STORE_HOSTS = ['flipkart.com', 'reliancedigital.in', 'jiomart.com', 'tatacliq.com', 'amazon.in', 'myntra.com', 'ajio.com', 'gonoise.com'].flatMap(host => [`www.${host}`, host])
const NO_NEED: Need = { request: '', category: 'other', features: [], budget_rupees: WALLET_RUPEES }
const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100)
const grouped = (digits: string) => digits && Number(digits).toLocaleString('en-IN')
const hostOf = (url: string) => new URL(url).hostname.toLowerCase()

export default function App() {
  const [need, setNeed] = useState<Need>(NO_NEED)
  const [total, setTotal] = useState(String(WALLET_RUPEES))
  const [perItem, setPerItem] = useState(String(WALLET_RUPEES))
  const [mandate, setMandate] = useState<Mandate | null>(null)
  const [wallet, setWallet] = useState<WalletAccount[]>([])
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [chosen, setChosen] = useState<SearchCandidate | null>(null)
  const [photo, setPhoto] = useState<string | null>(null)
  const [price, setPrice] = useState('')
  const [options, setOptions] = useState('')
  const [checked, setChecked] = useState(false)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [limitError, setLimitError] = useState('')
  const [hasProfile, setHasProfile] = useState(false)
  const [payView, setPayView] = useState<AtlasPayView | null>(null)
  const [replacingMandateId, setReplacingMandateId] = useState<string | null>(null)
  const handledCapture = useRef<string | null>(null)
  const goToCheckout = useRef(false)
  const browsing = useBrowseCategory()
  const customer = wallet.find(a => a.account_type === 'customer')
  const active = mandate?.status === 'active' ? mandate : null

  // A new page starts at the top, unless a product was just chosen.
  useEffect(() => {
    if (!goToCheckout.current) window.scrollTo(0, 0)
  }, [browsing])
  useEffect(() => {
    if (goToCheckout.current && !browsing && chosen) {
      goToCheckout.current = false
      const checkout = document.getElementById('checkout')
      checkout?.scrollIntoView({ block: 'start' }); checkout?.focus({ preventScroll: true })
    }
  }, [browsing, chosen, proposal])

  async function refreshWallet() {
    try {
      const [walletResponse, ledgerResponse] = await Promise.all([fetch(`${API}/wallet`), fetch(`${API}/wallet/ledger`)])
      if (walletResponse.ok) setWallet(await walletResponse.json())
      if (ledgerResponse.ok) setLedger(await ledgerResponse.json())
    } catch { /* Backend may not be running yet. */ }
  }

  useEffect(() => {
    fetch(`${API}/mandates`).then(r => r.ok ? r.json() : []).then((rows: Mandate[]) => {
      setMandate(rows.find(m => m.status === 'active') ?? null)
    }).catch(() => undefined)
    refreshWallet()
    fetch(`${API}/local-profile`).then(r => r.ok ? r.json() : null).then(data => setHasProfile(Boolean(data?.profile))).catch(() => undefined)
  }, [])

  function select(item: SearchCandidate, forNeed: Need, photoUrl: string | null = null) {
    setChosen(item); setPhoto(photoUrl); setNeed(forNeed); setProposal(null); setResult(null); setError('')
    setOptions(item.page_options ?? ''); setChecked(false)
    setPrice(item.page_price_paise ? String(item.page_price_paise / 100) : '')
  }
  function clearCheckout() { setChosen(null); setNeed(NO_NEED); setProposal(null); setResult(null); setError('') }
  function openCheckout() { goToCheckout.current = true; window.location.hash = '#/' }

  // Items the ATLAS browser extension captured from a store's Add to cart.
  useEffect(() => {
    let stopped = false
    async function checkCapture() {
      try {
        const response = await fetch(`${API}/cart/latest?category=${encodeURIComponent(need.category)}`)
        if (!response.ok || stopped) return
        const capture: SearchCandidate | null = (await response.json()).capture
        if (!capture || capture.candidate_id === handledCapture.current) return
        handledCapture.current = capture.candidate_id
        // Its product type comes from what the user last asked for; the checkout lets them correct it.
        select(capture, { ...NO_NEED, request: capture.title.slice(0, 400), category: need.category })
      } catch { /* Backend may not be running yet. */ }
    }
    checkCapture()
    const timer = window.setInterval(checkCapture, 3000)
    window.addEventListener('focus', checkCapture)
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('focus', checkCapture) }
  }, [need.category])

  function dismissCapture(candidate: SearchCandidate | null) {
    if (candidate?.capture_source !== 'extension') return
    fetch(`${API}/cart/captures/${candidate.candidate_id}/dismiss`, { method: 'POST' }).catch(() => undefined)
  }

  // A saved product becomes a candidate. The user still checks its price and options at the store.
  async function chooseSaved(category: string, item: BrowseItem): Promise<string | null> {
    try {
      const response = await fetch(`${API}/browse/${encodeURIComponent(category)}/${item.item_id}/choose`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) return data.detail ?? 'This product could not be chosen.'
      select({ ...data, title: item.name }, { ...NO_NEED, request: item.name, category }, item.image_url)
      openCheckout()
      return null
    } catch { return 'ATLAS is not running. Start it, then try again.' }
  }

  async function deleteProfile() {
    const response = await fetch(`${API}/local-profile`, { method: 'DELETE' }).catch(() => null)
    if (response?.ok) setHasProfile(false)
  }

  // ---- Spending limit (a mandate). Requested here, approved by the user in ATLAS Pay.
  function requestLimit(event?: FormEvent) {
    event?.preventDefault(); setLimitError('')
    const most = customer ? Math.floor(customer.available_paise / 100) : WALLET_RUPEES
    const all = Number(total), each = Number(perItem)
    if (!(all >= 1) || !(each >= 1)) { setLimitError('Enter both amounts.'); return }
    if (all > most) { setLimitError(`Your wallet has ₹${most.toLocaleString('en-IN')} available.`); return }
    if (each > all) { setLimitError('The amount per item cannot be more than the total.'); return }
    const sellers = ['Atlas Demo Store', ...STORE_HOSTS]
    if (chosen && chosen.seller_trust !== 'unknown') sellers.push(hostOf(chosen.url))
    setReplacingMandateId(null)
    setPayView({ kind: 'mandate', draft: { max_total_paise: Math.round(all * 100), max_per_transaction_paise: Math.round(each * 100), duration_days: LIMIT_DAYS, approved_sellers: [...new Set(sellers)], acknowledged_unknown_sellers: [] } })
  }

  // The active limit does not cover this seller. Offer the same unspent limit with the seller added.
  // The old one is revoked only when the user approves the new one.
  function requestSeller(item: SearchCandidate) {
    if (!active) return
    const host = hostOf(item.url)
    const totalPaise = active.reserve_remaining_paise
    const known = active.approved_sellers.filter(s => s === 'Atlas Demo Store' || STORE_HOSTS.includes(s))
    setError(''); setReplacingMandateId(active.mandate_id)
    setPayView({ kind: 'mandate', draft: { max_total_paise: totalPaise, max_per_transaction_paise: Math.min(active.max_per_transaction_paise, totalPaise), duration_days: LIMIT_DAYS, approved_sellers: [...new Set([...known, ...STORE_HOSTS, host])], acknowledged_unknown_sellers: item.seller_trust === 'unknown' ? [host] : [] } })
  }

  async function createMandate(draft: MandateDraft): Promise<Mandate | null> {
    setBusy(true); setError('')
    try {
      if (replacingMandateId) {
        // Release the old reserve first so the demo wallet can fund the replacement.
        const revoked = await fetch(`${API}/mandates/${replacingMandateId}/revoke`, { method: 'POST' })
        if (!revoked.ok) throw new Error(((await revoked.json()) as { detail?: string }).detail ?? 'The old limit could not be replaced.')
        setReplacingMandateId(null); setMandate(null); setProposal(null); setResult(null)
      }
      const response = await fetch(`${API}/mandates`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })
      const data = await response.json(); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The limit could not be set.')
      setMandate(data)
      return data
    } catch (e) { setError((e as Error).message); return null }
    finally { await refreshWallet(); setBusy(false) }
  }

  async function revokeMandate() {
    if (!mandate) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`${API}/mandates/${mandate.mandate_id}/revoke`, { method: 'POST' })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'The limit could not be removed.')
      setMandate(data); setProposal(null); setResult(null)
      await refreshWallet()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  // ---- Checkout. The backend decides; a proposal is never a payment.
  const sellerCovered = (item: SearchCandidate) => Boolean(active?.approved_sellers.includes(hostOf(item.url)))
  // One-press buying uses the price seen in the search preview, so the backend allows it only for
  // trusted sellers and strong matches that show a price in rupees.
  const canQuickBuy = (item: SearchCandidate) => item.seller_trust !== 'unknown' && sellerCovered(item) && item.category_match && item.rank_score >= 80 && Boolean(item.indicative_price_paise)

  async function propose(item: SearchCandidate, forNeed: Need, confirmed?: { price_paise: number; options: string }) {
    if (!active) { setError('Set a spending limit first.'); return }
    setBusy(true); setError(''); setProposal(null); setResult(null)
    try {
      const response = await fetch(`${API}/proposals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mandate_id: active.mandate_id, request: forNeed.request, candidate_id: item.candidate_id, confirmed_price_paise: confirmed?.price_paise, price_checked_by_user: Boolean(confirmed), selected_options: confirmed?.options, simulation_checkout: !confirmed, intent: { category: forNeed.category, required_features: forNeed.features, max_price_paise: Math.round(forNeed.budget_rupees * 100) } }) })
      const data = await response.json(); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'This product could not be checked.')
      setProposal(data)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  function confirmDetails(event: FormEvent) {
    event.preventDefault()
    if (!chosen || !checked || !options.trim()) return
    const amount = Number(price)
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) { setError('Enter the price shown at the store.'); return }
    propose(chosen, need, { price_paise: Math.round(amount * 100), options: options.trim() })
  }

  async function review(action: 'approve' | 'reject'): Promise<Result | null> {
    if (!proposal) return null
    setBusy(true); setError('')
    try {
      const response = await fetch(`${API}/proposals/${proposal.proposal_id}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      const data: Result & { detail?: string } = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'The payment could not be completed.')
      setResult(data); setProposal({ ...proposal, policy_status: data.status })
      if (data.status === 'approved') dismissCapture(chosen)
      const mandatesResponse = await fetch(`${API}/mandates`)
      if (mandatesResponse.ok) {
        const rows: Mandate[] = await mandatesResponse.json()
        setMandate(rows.find(m => m.mandate_id === proposal.mandate_id) ?? mandate)
      }
      await refreshWallet()
      return data
    } catch (e) { setError((e as Error).message); return null }
    finally { setBusy(false) }
  }

  function openPayment() {
    if (!proposal) return
    const { product } = proposal
    setPayView({ kind: 'pay', request: { proposal_id: proposal.proposal_id, product_name: tidy(product.name), seller: product.seller, seller_label: product.allowlisted_site, price_paise: product.price_paise, selected_options: product.selected_options, reason_codes: proposal.reason_codes, policy_status: proposal.policy_status, simulation_only: product.simulation_only } })
  }

  function closePay() {
    setPayView(null); setReplacingMandateId(null)
    if (payView?.kind === 'pay' && (result?.status === 'approved' || result?.status === 'rejected')) clearCheckout()
  }

  const blocked = proposal && proposal.policy_status !== 'pending_review' && proposal.policy_status !== 'approved'
  const lastSeen = chosen?.page_price_paise ?? chosen?.indicative_price_paise

  return <>
    <header className="top">
      <a className="wordmark" href="#/">ATLAS</a>
      <button className="wallet-button" type="button" onClick={() => setPayView({ kind: 'wallet' })}><b>{customer ? inr(customer.balance_paise) : 'Wallet'}</b> demo money</button>
    </header>
    <CategoryBar active={browsing} />
    <main className="page">
      {browsing ? <CategoryPage key={browsing} api={API} category={browsing} onChoose={chooseSaved} /> : <>
        <section className="limit">
          {active ? <>
            <h1><span className="gold">{inr(active.reserve_remaining_paise)}</span> left to spend</h1>
            <p>Up to {inr(active.max_per_transaction_paise)} per item, until {new Date(active.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}. <button className="link" type="button" onClick={() => setPayView({ kind: 'wallet' })}>Change</button></p>
          </> : <form onSubmit={requestLimit}>
            <h1>ATLAS can spend <span className="amount">₹<input aria-label="Most ATLAS can spend in total, in rupees" inputMode="numeric" value={grouped(total)} size={Math.max(2, grouped(total).length)} onChange={e => setTotal(e.target.value.replace(/\D/g, '').slice(0, 5))} /></span> in total, and <span className="amount">₹<input aria-label="Most ATLAS can spend on one item, in rupees" inputMode="numeric" value={grouped(perItem)} size={Math.max(2, grouped(perItem).length)} onChange={e => setPerItem(e.target.value.replace(/\D/g, '').slice(0, 5))} /></span> per item.</h1>
            <button className="button" type="submit" disabled={busy}>Set limit</button>
            {limitError && <p className="warning" role="alert">{limitError}</p>}
          </form>}
        </section>

        {chosen && <section className={photo ? 'checkout' : 'checkout plain'} id="checkout" tabIndex={-1} aria-label="Checkout">
          {photo && <Photo key={photo} url={photo} icon={iconFor(need.category)} />}
          <div className="checkout-body">
          <div className="checkout-head">
            <div><h2>{tidy(chosen.title)}</h2><p>{chosen.allowlisted_site}{chosen.seller_trust === 'unknown' && ', an unknown seller'}</p></div>
            <button className="icon-button" type="button" aria-label="Remove this product" onClick={() => { dismissCapture(chosen); clearCheckout() }}>×</button>
          </div>
          {chosen.seller_trust === 'unknown' && !proposal && <p className="warning">ATLAS does not know this seller. Only continue if you have checked the site yourself.</p>}

          {!proposal && <form className="confirm" onSubmit={confirmDetails}>
            <p><a href={chosen.url} target="_blank" rel="noreferrer">Open it at the store</a> and copy today’s price and your option.{lastSeen ? ` Last seen at ${inr(lastSeen)}.` : ''}</p>
            {chosen.capture_source === 'extension' && <label>Product type<select value={need.category} onChange={e => setNeed({ ...need, category: e.target.value })}>{CATEGORY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
            <label>Color, size or model<input value={options} maxLength={160} placeholder="Black, UK 8" onChange={e => { setOptions(e.target.value); setChecked(false) }} /></label>
            <label>Price at the store (₹)<input type="number" min="1" step="0.01" value={price} onChange={e => { setPrice(e.target.value); setChecked(false) }} /></label>
            <label className="tick"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> I checked the product, option and price at the store</label>
            {!active ? <div className="note"><p>ATLAS needs a spending limit before it can pay.</p><button className="button" type="button" disabled={busy} onClick={() => requestLimit()}>Set limit{Number(total) > 0 && ` of ₹${grouped(total)}`}</button>{limitError && <p className="warning" role="alert">{limitError}</p>}</div>
              : !sellerCovered(chosen) ? <div className="note"><p>Your limit does not cover {hostOf(chosen.url)}.</p><button className="button quiet" type="button" disabled={busy} onClick={() => requestSeller(chosen)}>{chosen.seller_trust === 'unknown' ? 'I checked this seller, add it' : 'Add this seller'}</button></div>
                : <button className="button" type="submit" disabled={busy || !checked || !options.trim() || !price}>{busy ? 'Checking…' : 'Continue'}</button>}
          </form>}

          {proposal && <div className="confirm">
            <p className="total">{inr(proposal.product.price_paise)}</p>
            {proposal.product.simulation_only ? <p className="warning">This price came from a search preview and was not checked at the store. No option is selected.</p> : <p>{proposal.product.selected_options}</p>}
            {blocked ? <div className="warning"><b>ATLAS blocked this purchase</b><ul>{[...new Set((result ? result.message.replace(/^.*?:\s*/, '').split(',').map(c => c.trim()).filter(Boolean) : proposal.reason_codes).map(humanize))].map(reason => <li key={reason}>{reason}</li>)}</ul></div>
              : <div className="chat-row"><button className="button" type="button" disabled={busy} onClick={openPayment}>Pay with ATLAS Pay</button><button className="link" type="button" disabled={busy} onClick={async () => { if (await review('reject')) clearCheckout() }}>Cancel</button></div>}
            {blocked && !sellerCovered(chosen) && active && <button className="button quiet" type="button" disabled={busy} onClick={() => requestSeller(chosen)}>Add this seller</button>}
            {blocked && !proposal.product.simulation_only && <button className="link" type="button" onClick={() => { setProposal(null); setResult(null) }}>Edit details</button>}
          </div>}
          {error && <p className="warning" role="alert">{error}</p>}
          </div>
        </section>}

        <CategoryGrid api={API} />
        <footer>Student project. Demo money only: nothing is ordered or paid for real.</footer>
      </>}
    </main>
    <Chat api={API} walletRupees={WALLET_RUPEES} canQuickBuy={canQuickBuy} onChooseSaved={chooseSaved}
      onChooseWeb={(item, forNeed) => { select(item, forNeed); openCheckout() }}
      onQuickBuy={(item, forNeed) => { select(item, forNeed); openCheckout(); propose(item, forNeed) }} />
    {payView && <AtlasPay view={payView} wallet={customer} ledger={ledger} mandate={active} hasProfile={hasProfile} onDeleteProfile={deleteProfile} onClose={closePay} onApproveMandate={createMandate} onPay={review} onRevoke={revokeMandate} />}
  </>
}
