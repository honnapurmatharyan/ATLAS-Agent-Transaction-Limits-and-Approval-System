import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type AddToCart, CategoryPage, ProductPage, tidy, useRoute } from './Browse'
import AtlasPay, { type AtlasPayView, type MandateDraft } from './AtlasPay'
import Chat from './Chat'
import { type Account, PayFrom, ProfilePage, accountLabel, send } from './Account'
import Cart, { type CartData } from './Cart'
import { type Notice, Toasts } from './Messages'
import About from './About'
import AddressStep, { type Address, AddressBook, shortAddress } from './Address'
import Header from './Header'
import Hero from './Hero'
import Clusters from './Clusters'
import { setScene } from './Festive'
import Island from './Island'
import Limit from './Limit'
import Money from './Money'
import Orders from './Orders'
import Track from './Track'
import Select from './Select'

type Product = { product_id: string; name: string; category: string; seller: string; price_paise: number; source_candidate_id?: string | null; source_url?: string | null; allowlisted_site?: string | null; selected_options?: string | null; simulation_only?: boolean }
type Proposal = { proposal_id: string; mandate_id: string; product: Product; policy_status: string; reason_codes: string[] }
type Order = { order_id: string; total_paise: number; policy_status: string; reason_codes: string[]; items: (Proposal & { quantity: number })[] }
type Mandate = { mandate_id: string; bank_account_id: string | null; max_total_paise: number; max_per_transaction_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; released_paise: number; approved_sellers: string[]; status: string; expires_at: string }
type Result = { status: string; message: string; simulated_transaction_id?: string }
type WalletAccount = { account_id: string; bank_account_id: string; owner_name: string; balance_paise: number; reserved_paise: number; available_paise: number; account_type: string }
type LedgerEntry = { entry_id: string; reference_id: string; account_id: string; owner_name: string; entry_type: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
export type SearchCandidate = { capture_source?: 'extension' | 'browse'; page_price_paise?: number | null; page_options?: string | null; candidate_id: string; title: string; url: string; rank_score: number; category_match: boolean; indicative_price_paise?: number | null; allowlisted_site: string; agent_reason?: string; seller_trust?: 'trusted' | 'unknown' }
/** What the user asked for. The backend checks the chosen product against it. */
export type Need = { request: string; category: string; features: string[]; budget_rupees: number }

/** A product on its way to payment. Without details, the backend uses the price it saved or saw itself. */
type Purchase = { item: SearchCandidate; need: Need; details?: { price_paise?: number; options?: string } }
/** What is being bought: one product, or everything in the cart. */
type Buying = Purchase | 'cart'

// Always the same origin, so the login cookie is sent. The Vite dev server passes /api on to the backend.
const API = '/api'
const MOST_RUPEES = 50000 // the highest limit any account can have, so with no stated budget the limit decides
const LIMIT_DAYS = 30
// Must match backend/atlas/categories.py CATEGORIES.
const CATEGORY_OPTIONS: [string, string][] = [
  ['backpack', 'Backpack'], ['headphones', 'Headphones'], ['shoes', 'Shoes'], ['watch', 'Watch'],
  ['phone', 'Phone'], ['laptop', 'Laptop'], ['tablet', 'Tablet'], ['mouse', 'Mouse'], ['keyboard', 'Keyboard'],
  ['monitor', 'Monitor'], ['speaker', 'Speaker'], ['power bank', 'Power bank'], ['other', 'Something else'],
]
// The stores ATLAS browses (backend/atlas/browse.py). A new limit covers them; the user sees the list before approving.
const STORE_HOSTS = ['flipkart.com', 'reliancedigital.in', 'jiomart.com', 'tatacliq.com', 'amazon.in', 'myntra.com', 'ajio.com', 'gonoise.com'].flatMap(host => [`www.${host}`, host])
const NO_NEED: Need = { request: '', category: 'other', features: [], budget_rupees: MOST_RUPEES }
const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100)
const hostOf = (url: string) => new URL(url).hostname.toLowerCase()

export default function App({ account }: { account: Account }) {
  const [need, setNeed] = useState<Need>(NO_NEED)
  const [mandates, setMandates] = useState<Mandate[]>([])
  const [payFromId, setPayFromId] = useState(() => localStorage.getItem('atlas-pay-from'))
  const [wallet, setWallet] = useState<WalletAccount[]>([])
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [chosen, setChosen] = useState<SearchCandidate | null>(null)
  const [price, setPrice] = useState('')
  const [options, setOptions] = useState('')
  const [checked, setChecked] = useState(false)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [order, setOrder] = useState<Order | null>(null)
  const [cart, setCart] = useState<CartData | null>(null)
  const [cartError, setCartError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [happened, setHappened] = useState(0) // counts changes that ATLAS sends a message about
  const [result, setResult] = useState<Result | null>(null)
  const [asked, setAsked] = useState<{ text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [payView, setPayView] = useState<AtlasPayView | null>(null)
  const [replacingMandateId, setReplacingMandateId] = useState<string | null>(null)
  const handledCapture = useRef<string | null>(null)
  const goToCheckout = useRef(false)
  const pending = useRef<Buying | null>(null)
  const route = useRoute()
  // Where orders go. A payment cannot start without an address; `then` is what goes on once one is chosen.
  const [addresses, setAddresses] = useState<Address[]>([])
  const [addressing, setAddressing] = useState<{ then?: () => void; edit?: Address | 'new' } | null>(null)
  const address = addresses[0] ?? null // the one in use comes first
  useEffect(() => { send<Address[]>('GET', '/addresses').then(setAddresses).catch(() => undefined) }, [])
  function addressChosen() {
    setAddressing(null)
    addressing?.then?.()
  }
  // Each bank account has its own demo money and its own limit. Everything below is about the one chosen to pay from.
  const banks = account.me.bank_accounts
  const payFrom = banks.find(b => b.account_id === payFromId) ?? banks[0]
  const customer = wallet.find(a => a.bank_account_id === payFrom.account_id)
  const active = mandates.find(m => m.status === 'active' && m.bank_account_id === payFrom.account_id) ?? null
  const cap = payFrom.limit_cap_paise / 100

  const available = customer ? Math.floor(customer.available_paise / 100) : 0

  const atHome = !route.category && !route.profile && !route.about && !route.cart && !route.orders && !route.money && !route.track
  useEffect(() => { setScene(atHome ? 'home' : route.about ? 'about' : route.track ? 'track' : 'page') }, [atHome, route.about, route.track])
  useEffect(() => () => setScene('login'), []) // logged out

  // A new page starts at the top, and going back returns to the same place, unless a product was just chosen.
  useLayoutEffect(() => {
    if (!goToCheckout.current) window.scrollTo(0, route.scroll)
  }, [route])
  useEffect(() => {
    if (goToCheckout.current && atHome && chosen) {
      goToCheckout.current = false
      const checkout = document.getElementById('checkout')
      checkout?.scrollIntoView({ block: 'start' }); checkout?.focus({ preventScroll: true })
    }
  }, [route, chosen])

  async function refreshWallet() {
    try {
      const [walletResponse, ledgerResponse] = await Promise.all([fetch(`${API}/wallet`), fetch(`${API}/wallet/ledger`)])
      if (walletResponse.ok) setWallet(await walletResponse.json())
      if (ledgerResponse.ok) setLedger(await ledgerResponse.json())
    } catch { /* Backend may not be running yet. */ }
  }

  async function refreshLimits() {
    const response = await fetch(`${API}/mandates`).catch(() => null)
    if (response?.ok) setMandates(await response.json())
  }

  const bankIds = banks.map(b => b.account_id).join()
  useEffect(() => { refreshLimits(); refreshWallet() }, [bankIds])
  const refreshCart = () => send<CartData>('GET', '/cart').then(now => { setCart(now); setCartError('') }).catch(e => setCartError(e.message))
  useEffect(() => { refreshCart() }, [route.cart]) // prices may have been refreshed, or another tab used

  function choosePayFrom(id: string) {
    localStorage.setItem('atlas-pay-from', id)
    setPayFromId(id)
  }

  function select(item: SearchCandidate, forNeed: Need) {
    setChosen(item); setNeed(forNeed); setError('')
    setOptions(item.page_options ?? ''); setChecked(false)
    setPrice(item.page_price_paise ? String(item.page_price_paise / 100) : '')
  }
  function clearCheckout() { setChosen(null); setNeed(NO_NEED); setError('') }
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

  const addToCart: AddToCart = async (category, item, extras) => {
    try {
      setCart(await send<CartData>('POST', '/cart/items', { category, item_id: item.item_id, options: extras?.options, price_paise: extras?.price_rupees ? Math.round(extras.price_rupees * 100) : undefined }))
      setNotice({ text: `${tidy(item.name).slice(0, 60)} is in your cart.`, link: { href: '#/cart', label: 'Open cart' } })
    } catch (e) { setPayView({ kind: 'message', text: (e as Error).message }) }
  }
  async function changeQuantity(id: string, quantity: number) {
    setBusy(true); setCartError('')
    try { setCart(await send<CartData>('PUT', `/cart/items/${id}`, { quantity })) } catch (e) { await refreshCart(); setCartError((e as Error).message) }
    finally { setBusy(false) }
  }

  // "Buy now": a saved product becomes a short-lived candidate and goes straight to the limit and payment steps.
  const buyNow: AddToCart = async (category, item, extras) => setAddressing({ then: async () => {
    try {
      const response = await fetch(`${API}/browse/${encodeURIComponent(category)}/${item.item_id}/choose`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) { setPayView({ kind: 'message', text: data.detail ?? 'This product could not be added.' }); return }
      await buy({ item: data, need: { ...NO_NEED, request: item.name, category }, details: { options: extras?.options, price_paise: extras?.price_rupees ? Math.round(extras.price_rupees * 100) : undefined } })
    } catch { setPayView({ kind: 'message', text: 'ATLAS is not running. Start it, then try again.' }) }
  } })

  // ---- Spending limit (a mandate). Requested here, approved by the user in ATLAS Pay.
  function requestLimit(totalPaise: number, perItemPaise: number) {
    pending.current = null
    askForLimit(totalPaise, perItemPaise)
  }

  // The user sees and approves this in ATLAS Pay. An old limit is revoked only when the new one is approved.
  function askForLimit(totalPaise: number, perItemPaise: number, items: { url: string; seller_trust?: string }[] = [], replaces?: Mandate, why?: string) {
    const known = ['Atlas Demo Store', ...STORE_HOSTS]
    const unknown = items.filter(i => i.seller_trust === 'unknown').map(i => hostOf(i.url))
    setReplacingMandateId(replaces?.mandate_id ?? null)
    setPayView({ kind: 'mandate', why, draft: { bank_account_id: payFrom.account_id, max_total_paise: totalPaise, max_per_transaction_paise: Math.min(perItemPaise, totalPaise), duration_days: LIMIT_DAYS, approved_sellers: [...new Set([...known, ...items.map(i => hostOf(i.url))])], acknowledged_unknown_sellers: [...new Set(unknown)] } })
  }

  async function approveLimit(draft: MandateDraft) {
    const created = await createMandate(draft)
    if (created && pending.current) await buy(pending.current, created) // carry on to the payment
    return created
  }

  async function createMandate(draft: MandateDraft): Promise<Mandate | null> {
    setBusy(true); setError('')
    try {
      if (replacingMandateId) {
        // Release the old reserve first so the account can fund the replacement.
        const revoked = await fetch(`${API}/mandates/${replacingMandateId}/revoke`, { method: 'POST' })
        if (!revoked.ok) throw new Error(((await revoked.json()) as { detail?: string }).detail ?? 'The old limit could not be replaced.')
        setReplacingMandateId(null)
      }
      const response = await fetch(`${API}/mandates`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })
      const data = await response.json(); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The limit could not be set.')
      return data
    } catch (e) { setError((e as Error).message); return null }
    finally { await Promise.all([refreshLimits(), refreshWallet()]); setHappened(n => n + 1); setBusy(false) }
  }

  async function revokeMandate() {
    if (!active) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`${API}/mandates/${active.mandate_id}/revoke`, { method: 'POST' })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'The limit could not be removed.')
      setProposal(null); setOrder(null); setResult(null)
      await Promise.all([refreshLimits(), refreshWallet()]); setHappened(n => n + 1)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  // ---- Checkout. The backend decides; a proposal is never a payment.
  // Paying without typing the price uses the one in the search preview, so the backend allows it only for
  // trusted sellers and strong matches that show a price in rupees.
  const canQuickBuy = (item: SearchCandidate) => item.seller_trust !== 'unknown' && item.category_match && item.rank_score >= 80 && Boolean(item.indicative_price_paise)

  /** Limit first if there is none or it does not cover the store, then the payment. Nothing is paid without the user pressing Pay. */
  async function buy(buying: Buying, limit: Mandate | null = active) {
    pending.current = buying
    const items = buying === 'cart' ? (cart?.items ?? []).flatMap(i => i.url ? [{ url: i.url }] : []) : [buying.item]
    const uncovered = limit && items.find(i => !limit.approved_sellers.includes(hostOf(i.url)))
    if (!limit) {
      const all = Math.min(available, cap)
      if (all < 1) setPayView({ kind: 'message', text: `${accountLabel(payFrom)} has no demo money left. Pay from another account.` })
      else askForLimit(all * 100, all * 100, items)
    } else if (uncovered) {
      const left = limit.reserve_remaining_paise || Math.min(available, cap) * 100
      askForLimit(left, limit.max_per_transaction_paise, items, limit, `Your current limit does not cover ${hostOf(uncovered.url).replace(/^www\./, '')}. This one replaces it.`)
    } else if (buying === 'cart') await proposeCart(limit)
    else await propose(buying, limit)
  }

  async function proposeCart(limit: Mandate) {
    setBusy(true); setError(''); setProposal(null); setOrder(null); setResult(null)
    try {
      const data = await send<Order>('POST', '/orders', { mandate_id: limit.mandate_id })
      const count = data.items.reduce((sum, i) => sum + i.quantity, 0), blocked = data.policy_status === 'blocked'
      setOrder(data)
      setPayView({ kind: 'pay', request: { proposal_id: data.order_id, product_name: `${count} item${count === 1 ? '' : 's'}`, seller: 'Your cart', price_paise: data.total_paise, reason_codes: data.reason_codes, policy_status: data.policy_status, simulation_only: data.items.some(i => i.product.simulation_only),
        items: data.items.map(i => ({ id: i.proposal_id, name: tidy(i.product.name), quantity: i.quantity, price_paise: i.product.price_paise, reasons: blocked ? i.reason_codes.filter(code => code !== 'ORDER_BLOCKED' && !code.startsWith('OVER_REMAINING')) : [] })) } })
    } catch (e) { setPayView(null); setCartError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function propose({ item, need: forNeed, details }: Purchase, limit: Mandate) {
    setBusy(true); setError(''); setProposal(null); setOrder(null); setResult(null)
    try {
      const typed = Boolean(details?.price_paise)
      const response = await fetch(`${API}/proposals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mandate_id: limit.mandate_id, request: forNeed.request, candidate_id: item.candidate_id, confirmed_price_paise: details?.price_paise, price_checked_by_user: typed, selected_options: details?.options || (typed ? 'No option given' : undefined), simulation_checkout: !typed, intent: { category: forNeed.category, required_features: forNeed.features, max_price_paise: Math.round(forNeed.budget_rupees * 100) } }) })
      const data: Proposal & { detail?: unknown } = await response.json(); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'This product could not be checked.')
      const { product } = data
      setProposal(data)
      setPayView({ kind: 'pay', request: { proposal_id: data.proposal_id, product_name: tidy(product.name), seller: product.seller, seller_label: product.allowlisted_site, price_paise: product.price_paise, selected_options: product.selected_options, reason_codes: data.reason_codes, policy_status: data.policy_status, simulation_only: product.simulation_only } })
    } catch (e) {
      const text = e instanceof TypeError ? 'ATLAS is not running. Start it, then try again.' : (e as Error).message
      if (item.capture_source === 'browse') setPayView({ kind: 'message', text })
      else { // a web result or captured item: let the user type the details instead
        setPayView(null)
        if (chosen?.candidate_id !== item.candidate_id) select(item, forNeed)
        setError(text); openCheckout()
      }
    } finally { setBusy(false) }
  }

  // Offered only when the limit is the sole reason for the block, and the account can fund a larger one.
  const blocked = order?.policy_status === 'blocked' ? { each: Math.max(...order.items.map(i => i.product.price_paise)), cost: order.total_paise, codes: [...order.reason_codes, ...order.items.flatMap(i => i.reason_codes)].filter(code => code !== 'ORDER_BLOCKED') }
    : proposal?.policy_status === 'blocked' ? { each: proposal.product.price_paise, cost: proposal.product.price_paise, codes: proposal.reason_codes } : null
  function raiseLimit() {
    const buying = pending.current
    if (!active || !buying || !blocked) return undefined
    const { each, cost } = blocked
    const onlyLimit = blocked.codes.every(code => ['OVER_PER_TRANSACTION_LIMIT', 'OVER_REMAINING_MANDATE', 'OVER_REMAINING_RESERVE'].includes(code))
    if (!onlyLimit || cost > cap * 100 || cost > available * 100 + active.reserve_remaining_paise) return undefined
    return { label: `Raise limit to ${inr(cost)}${buying === 'cart' ? '' : ' per item'}`, open: () => askForLimit(Math.max(active.reserve_remaining_paise, cost), Math.max(active.max_per_transaction_paise, each), buying === 'cart' ? [] : [buying.item], active, 'This replaces your current limit.') }
  }

  // Said when no limit on this account could ever cover the price.
  function overCap() {
    if (!blocked || blocked.cost <= cap * 100) return undefined
    const better = banks.find(b => b.limit_cap_paise >= blocked.cost)
    return `A ${payFrom.account_type} account can spend up to ₹${cap.toLocaleString('en-IN')}. ${better ? `To buy this, pay from ${accountLabel(better)}.` : ''}`
  }

  function confirmDetails(event: FormEvent) {
    event.preventDefault()
    if (!chosen || !checked || !options.trim()) return
    const amount = Number(price)
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) { setError('Enter the price shown at the store.'); return }
    setAddressing({ then: () => buy({ item: chosen, need, details: { price_paise: Math.round(amount * 100), options: options.trim() } }) })
  }

  async function review(action: 'approve' | 'reject'): Promise<Result | null> {
    if (!proposal && !order) return null
    setBusy(true); setError('')
    try {
      const response = await fetch(order ? `${API}/orders/${order.order_id}/review` : `${API}/proposals/${proposal!.proposal_id}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, address_id: action === 'approve' ? address?.address_id : undefined }) })
      const data: Result & { detail?: string } = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'The payment could not be completed.')
      setResult(data)
      if (order) { setOrder({ ...order, policy_status: data.status }); await refreshCart() } else setProposal({ ...proposal!, policy_status: data.status })
      if (data.status === 'approved' && pending.current !== 'cart') dismissCapture(pending.current?.item ?? null)
      await Promise.all([refreshLimits(), refreshWallet()]); setHappened(n => n + 1)
      return data
    } catch (e) { setError((e as Error).message); return null }
    finally { setBusy(false) }
  }

  function closePay() {
    if (result?.status === 'approved' && chosen && pending.current !== 'cart' && chosen.candidate_id === pending.current?.item.candidate_id) clearCheckout()
    pending.current = null
    setPayView(null); setReplacingMandateId(null); setProposal(null); setOrder(null); setResult(null)
  }

  const lastSeen = chosen?.page_price_paise ?? chosen?.indicative_price_paise

  return <>
    <Header name={account.me.full_name} place={address && shortAddress(address)} onPlace={() => setAddressing({})} money={customer ? inr(customer.balance_paise) : null} cartCount={cart?.count ?? 0} page={route.about ? 'about' : route.profile ? 'profile' : route.orders || route.track ? 'orders' : route.cart ? 'cart' : route.money ? 'money' : null}>
      <Island api={API} active={route.category} home={atHome} label={route.about ? 'About ATLAS' : route.profile ? 'Profile' : route.orders ? 'Orders' : route.track ? 'Track order' : route.cart ? 'Cart' : route.money ? 'Demo money' : 'Shop'} />
    </Header>
    <main className="page">
      {route.profile && <ProfilePage {...account} limit={<Limit accounts={banks} payFrom={payFrom} onPayFrom={choosePayFrom} active={active} available={available} busy={busy} error={chosen ? '' : error} onSet={requestLimit} onRemove={revokeMandate} />}
        addresses={<AddressBook addresses={addresses} onEdit={edit => setAddressing({ edit })} onChanged={setAddresses} />} />}
      {route.cart && <Cart cart={cart} left={active?.reserve_remaining_paise ?? null} busy={busy} error={cartError} onQuantity={changeQuantity} onPay={() => { setCartError(''); setAddressing({ then: () => buy('cart') }) }}
        payFrom={<PayFrom accounts={banks} value={payFrom.account_id} onChange={choosePayFrom} />} />}
      {route.money && <Money holder={account.me.full_name} accounts={banks} payFrom={payFrom} onPayFrom={choosePayFrom} wallet={customer} ledger={ledger.filter(e => e.account_id === customer?.account_id)} />}
      {route.orders && <Orders key={`${happened}${route.bill}`} accounts={banks} show={route.bill} />}
      {route.track && <Track key={route.track} id={route.track} />}
      {route.about && <About limit={active} account={payFrom} />}
      {route.product && <ProductPage key={route.product} api={API} category={route.category!} id={route.product} back={route.listing} onAdd={addToCart} onBuy={buyNow} />}
      {route.listing ? <div hidden={Boolean(route.product)}><CategoryPage key={route.listing} api={API} category={route.listing} onAdd={addToCart} onBuy={buyNow} /></div> : <div className="home" hidden={!atHome}>
        <Hero onAsk={text => setAsked({ text })} />
        {chosen && <section className="checkout plain" id="checkout" tabIndex={-1} aria-label="Checkout">
          <div className="checkout-body">
          <div className="checkout-head">
            <div><h2>{tidy(chosen.title)}</h2><p>{chosen.allowlisted_site}{chosen.seller_trust === 'unknown' && ', an unknown seller'}</p></div>
            <button className="icon-button" type="button" aria-label="Remove this product" onClick={() => { dismissCapture(chosen); clearCheckout() }}>×</button>
          </div>
          {chosen.seller_trust === 'unknown' && <p className="warning">ATLAS does not know this seller. Only continue if you have checked the site yourself.</p>}

          <form className="confirm" onSubmit={confirmDetails}>
            <p><a href={chosen.url} target="_blank" rel="noreferrer">Open it at the store</a> and copy today’s price and your option.{lastSeen ? ` Last seen at ${inr(lastSeen)}.` : ''}</p>
            {chosen.capture_source === 'extension' && <Select label="Product type" value={need.category} options={CATEGORY_OPTIONS} onChange={category => setNeed({ ...need, category })} />}
            <label>Color, size or model<input value={options} maxLength={160} placeholder="Black, UK 8" onChange={e => { setOptions(e.target.value); setChecked(false) }} /></label>
            <label>Price at the store (₹)<input type="number" min="1" step="0.01" value={price} onChange={e => { setPrice(e.target.value); setChecked(false) }} /></label>
            <label className="tick"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> I checked the product, option and price at the store</label>
            <button className="button" type="submit" disabled={busy || !checked || !options.trim() || !price}>{busy ? 'Opening…' : 'Continue to payment'}</button>
          </form>
          {error && <p className="warning" role="alert">{error}</p>}
          </div>
        </section>}

        <div className="shop">
          <Clusters api={API} />
          <footer>Student project. Demo money only: nothing is ordered or paid for real.</footer>
        </div>
      </div>}
    </main>
    <Chat api={API} walletRupees={cap} canQuickBuy={canQuickBuy} asked={asked}
      onChooseWeb={(item, forNeed) => { select(item, forNeed); openCheckout() }}
      onQuickBuy={(item, forNeed) => setAddressing({ then: () => buy({ item, need: forNeed }) })} />
    <Toasts check={happened} notice={notice} />
    {addressing && <AddressStep addresses={addresses} person={{ full_name: account.me.full_name, phone: account.me.phone }} edit={addressing.edit} buying={Boolean(addressing.then)} onChanged={setAddresses} onChosen={addressChosen} onClose={() => setAddressing(null)} />}
    {payView && <AtlasPay key={payView.kind === 'pay' ? payView.request.proposal_id : payView.kind} view={payView} raise={raiseLimit()} overCap={overCap()} payFrom={payFrom} address={address} wallet={customer} mandate={active} onClose={closePay} onApproveMandate={approveLimit} onPay={review} />}
  </>
}
