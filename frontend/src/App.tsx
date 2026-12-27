import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type AddToCart, CategoryPage, ProductPage, tidy, useRoute } from './Browse'
import AtlasPay, { type AtlasPayView, type MandateDraft, type NextStep } from './AtlasPay'
import Chat from './Chat'
import { type Account, type BankAccount, PayFrom, ProfilePage, accountLabel, send } from './Account'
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
type WalletAccount = { account_id: string; bank_account_id: string; owner_name: string; balance_paise: number; reserved_paise: number; available_paise: number; account_type: string; limit_left_paise: number; spent_30_days_paise: number }
type LedgerEntry = { entry_id: string; reference_id: string; account_id: string; owner_name: string; entry_type: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
export type SearchCandidate = { category?: string; capture_source?: 'extension' | 'browse'; page_price_paise?: number | null; page_options?: string | null; candidate_id: string; title: string; url: string; rank_score: number; category_match: boolean; indicative_price_paise?: number | null; allowlisted_site: string; agent_reason?: string; seller_trust?: 'trusted' | 'unknown'; one_product?: boolean }
/** What the user asked for. The backend checks the chosen product against it. */
export type Need = { request: string; category: string; features: string[]; budget_rupees: number }

/** A product on its way to payment, at the price ATLAS holds. checked: the user compared it with the store's page. */
type Purchase = { item: SearchCandidate; need: Need; options?: string; checked?: boolean }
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
// The stores ATLAS browses (backend/atlas/browse.py). A mandate set on the profile page covers them; one set while buying covers only the store needed.
const STORE_HOSTS = ['flipkart.com', 'reliancedigital.in', 'jiomart.com', 'tatacliq.com', 'amazon.in', 'myntra.com', 'ajio.com', 'gonoise.com'].flatMap(host => [`www.${host}`, host])
const NO_NEED: Need = { request: '', category: 'other', features: [], budget_rupees: MOST_RUPEES }
const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100)
const hostOf = (url: string) => new URL(url).hostname.toLowerCase()
const DAY = 86_400_000
const roundUp = (paise: number) => Math.ceil(paise / 50_000) * 50_000 // to the next ₹500

export default function App({ account }: { account: Account }) {
  const [need, setNeed] = useState<Need>(NO_NEED)
  const [mandates, setMandates] = useState<Mandate[]>([])
  const [payFromId, setPayFromId] = useState(() => localStorage.getItem('atlas-pay-from'))
  const [wallet, setWallet] = useState<WalletAccount[]>([])
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [chosen, setChosen] = useState<SearchCandidate | null>(null)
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

  /** The account's limit, and the largest limit it could have now: within its money and its 30-day cap. */
  function standing(bank: BankAccount) {
    const money = wallet.find(a => a.bank_account_id === bank.account_id)
    const limit = mandates.find(m => m.status === 'active' && m.bank_account_id === bank.account_id) ?? null
    return { limit, room: Math.min((money?.available_paise ?? 0) + (limit?.reserve_remaining_paise ?? 0), money?.limit_left_paise ?? 0) }
  }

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
    // Some stores let ATLAS read the price from the product's own page.
    if (!item.indicative_price_paise && item.seller_trust !== 'unknown' && !item.capture_source) {
      send<{ status: string; price_paise?: number | null }>('POST', `/products/${item.candidate_id}/inspect`).then(page => {
        if (page.status === 'inspected' && page.price_paise) setChosen(now => now?.candidate_id === item.candidate_id ? { ...now, indicative_price_paise: page.price_paise } : now)
      }).catch(() => undefined)
    }
  }
  function clearCheckout() { setChosen(null); setNeed(NO_NEED); setError('') }
  function openCheckout() { goToCheckout.current = true; window.location.hash = '#/' }

  // Items the ATLAS browser extension captured from a store's Add to cart.
  useEffect(() => {
    let stopped = false
    async function checkCapture() {
      try {
        const response = await fetch(`${API}/cart/latest?category=${encodeURIComponent(need.category)}`)
        if (response.status === 401) account.reload() // the login ended: back to the login page
        if (!response.ok || stopped) return
        const capture: SearchCandidate | null = (await response.json()).capture
        if (!capture || capture.candidate_id === handledCapture.current) return
        handledCapture.current = capture.candidate_id
        // Its product type comes from what the user last asked for; the checkout lets them correct it.
        select(capture, { ...NO_NEED, request: capture.title.slice(0, 400), category: capture.category ?? need.category })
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
      setCart(await send<CartData>('POST', '/cart/items', { category, item_id: item.item_id, options: extras?.options }))
      setNotice({ text: `${tidy(item.name).slice(0, 60)} is in your cart.`, link: { href: '#/cart', label: 'Open cart' } })
    } catch (e) { setPayView({ kind: 'message', text: (e as Error).message }) }
  }
  async function changeQuantity(id: string, quantity: number) {
    setBusy(true); setCartError('')
    try { setCart(await send<CartData>('PUT', `/cart/items/${id}`, { quantity })) } catch (e) { await refreshCart(); setCartError((e as Error).message) }
    finally { setBusy(false) }
  }

  // "Buy now": a saved product becomes a short-lived candidate and goes straight to the mandate and payment steps.
  const buyNow: AddToCart = async (category, item, extras) => setAddressing({ then: async () => {
    try {
      const response = await fetch(`${API}/browse/${encodeURIComponent(category)}/${item.item_id}/choose`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) { setPayView({ kind: 'message', text: data.detail ?? 'This product could not be added.' }); return }
      await buy({ item: data, need: { ...NO_NEED, request: item.name, category, budget_rupees: (item.indicative_price_paise ?? 0) / 100 }, options: extras?.options })
    } catch { setPayView({ kind: 'message', text: 'ATLAS is not running. Start it, then try again.' }) }
  } })

  // ---- The mandate. Requested here, approved by the user in ATLAS Pay.
  function requestLimit(totalPaise: number, onePaymentPaise: number) {
    pending.current = null
    askForLimit({ total: totalPaise, each: onePaymentPaise })
  }

  // The user sees, may change, and approves this in ATLAS Pay. While buying it offers only what the purchase needs:
  // its price and its store. A mandate it replaces keeps its stores and its last day, and ends only when the new one starts.
  function askForLimit({ total, each, least = 100, items, replaces, why, bank = payFrom }: { total: number; each: number; least?: number; items?: { url: string; seller_trust?: string }[]; replaces?: Mandate; why?: string; bank?: BankAccount }) {
    const stores = items?.map(i => hostOf(i.url)) ?? STORE_HOSTS, unknown = (items ?? []).filter(i => i.seller_trust === 'unknown').map(i => hostOf(i.url))
    const approved = [...new Set([...(replaces?.approved_sellers ?? []), ...stores])], most = standing(bank).room
    const days = replaces ? Math.max(1, Math.ceil((new Date(replaces.expires_at).getTime() - Date.now()) / DAY)) : LIMIT_DAYS
    setPayView({ kind: 'mandate', why, least, most, draft: { bank_account_id: bank.account_id, max_total_paise: Math.min(total, most), max_per_transaction_paise: Math.min(each, total, most), duration_days: days, approved_sellers: approved,
      // Stores of the replaced limit were agreed to before, so the backend may be told so again.
      acknowledged_unknown_sellers: [...new Set([...unknown, ...(replaces?.approved_sellers ?? []).filter(s => !STORE_HOSTS.includes(s))])], new_unknown_sellers: [...new Set(unknown)], replaces_mandate_id: replaces?.mandate_id } })
  }

  /** Why this account cannot pay that much now and what the user can do, or nothing when it can. */
  function tooMuch(bank: BankAccount, cost: number): { text: string; next?: NextStep } | undefined {
    const { room } = standing(bank)
    if (cost <= room) return undefined
    const why = cost > bank.limit_cap_paise ? `A ${bank.account_type} account can spend up to ${inr(bank.limit_cap_paise)} in 30 days, so it cannot cover ${inr(cost)}.`
      : `${accountLabel(bank)} can spend ${inr(room)} more for now, and this costs ${inr(cost)}.`
    const other = banks.find(b => b !== bank && standing(b).room >= cost)
    if (other) return { text: why, next: { label: `Pay from ${accountLabel(other)}`, run: () => { choosePayFrom(other.account_id); if (pending.current) buy(pending.current, standing(other).limit, other) } } }
    if (cost > MOST_RUPEES * 100) return { text: `${why} No account in ATLAS can. You can buy it at the store.` }
    if (bank.account_type === 'savings') return { text: `${why} A current account can spend up to ${inr(MOST_RUPEES * 100)}.`, next: { label: 'Add a current account', run: () => { closePay(); window.location.hash = '#/profile' } } }
    return { text: why }
  }

  async function approveLimit(draft: MandateDraft) {
    const created = await createMandate(draft)
    if (created && pending.current) await buy(pending.current, created) // carry on to the payment
    return created
  }

  async function createMandate(draft: MandateDraft): Promise<Mandate | null> {
    setBusy(true); setError('')
    try {
      const { new_unknown_sellers: _, ...asked } = draft
      return await send<Mandate>('POST', '/mandates', asked)
    } catch (e) { setError((e as Error).message); return null }
    finally { await Promise.all([refreshLimits(), refreshWallet()]); setHappened(n => n + 1); setBusy(false) }
  }

  async function revokeMandate() {
    if (!active) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`${API}/mandates/${active.mandate_id}/revoke`, { method: 'POST' })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'The mandate could not be removed.')
      setProposal(null); setOrder(null); setResult(null)
      await Promise.all([refreshLimits(), refreshWallet()]); setHappened(n => n + 1)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  // ---- Checkout. The backend decides; a proposal is never a payment.
  // Paying without looking at the store first is only for trusted sellers and strong matches that show a price in rupees.
  const canQuickBuy = (item: SearchCandidate) => item.one_product !== false && item.seller_trust !== 'unknown' && item.category_match && item.rank_score >= 80 && Boolean(item.indicative_price_paise)

  /** Mandate first if there is none or it does not cover the store, then the payment. Nothing is paid without the user pressing Pay. */
  async function buy(buying: Buying, limit: Mandate | null = active, bank: BankAccount = payFrom) {
    pending.current = buying
    const items = buying === 'cart' ? (cart?.items ?? []).flatMap(i => i.url ? [{ url: i.url }] : []) : [buying.item]
    const uncovered = limit && items.find(i => !limit.approved_sellers.includes(hostOf(i.url)))
    const cost = buying === 'cart' ? cart?.total_paise ?? 0 : buying.item.indicative_price_paise ?? 0
    const over = !limit || uncovered ? tooMuch(bank, cost) : undefined
    if (over) setPayView({ kind: 'message', title: 'More than this account can spend', ...over })
    else if (!limit) askForLimit({ total: roundUp(cost), each: roundUp(cost), least: cost, items, bank, why: 'This covers what you are buying. You can change the amounts.' })
    else if (uncovered) askForLimit({ total: Math.max(limit.reserve_remaining_paise, cost), each: Math.max(limit.max_per_transaction_paise, cost), least: cost, items, replaces: limit, bank, why: `Your mandate does not cover ${hostOf(uncovered.url).replace(/^www\./, '')} yet. This one replaces it and adds the store.` })
     else if (buying === 'cart') await proposeCart(limit)
    else await propose(buying, limit)
  }

  async function proposeCart(limit: Mandate) {
    setBusy(true); setError(''); setProposal(null); setOrder(null); setResult(null)
    try {
      const data = await send<Order>('POST', '/orders', { mandate_id: limit.mandate_id })
      const count = data.items.reduce((sum, i) => sum + i.quantity, 0), blocked = data.policy_status === 'blocked'
      setOrder(data)
      setPayView({ kind: 'pay', request: { proposal_id: data.order_id, product_name: `${count} item${count === 1 ? '' : 's'}`, seller: 'Your cart', price_paise: data.total_paise, reason_codes: data.reason_codes, policy_status: data.policy_status, simulation_only: data.items.some(i => i.product.simulation_only),
        items: data.items.map(i => ({ id: i.proposal_id, name: tidy(i.product.name), quantity: i.quantity, price_paise: i.product.price_paise, reasons: blocked ? i.reason_codes.filter(code => code !== 'ORDER_BLOCKED' && !code.startsWith('OVER_REMAINING') && !data.reason_codes.includes(code)) : [] })) } })
    } catch (e) { setPayView(null); setCartError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function propose({ item, need: forNeed, options: picked, checked: compared }: Purchase, limit: Mandate) {
    setBusy(true); setError(''); setProposal(null); setOrder(null); setResult(null)
    try {
      const shown = item.indicative_price_paise ?? undefined // the backend refuses to pay any other price
      const response = await fetch(`${API}/proposals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mandate_id: limit.mandate_id, request: forNeed.request, candidate_id: item.candidate_id, confirmed_price_paise: shown, price_checked_by_user: Boolean(compared), selected_options: picked, simulation_checkout: !compared, intent: { category: forNeed.category, required_features: forNeed.features, max_price_paise: Math.min(Math.round(forNeed.budget_rupees * 100), shown ?? Infinity) } }) })
      const data: Proposal & { detail?: unknown } = await response.json(); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'This product could not be checked.')
      const { product } = data
      setProposal(data)
      setPayView({ kind: 'pay', request: { proposal_id: data.proposal_id, product_name: tidy(product.name), seller: product.seller, seller_label: product.allowlisted_site, price_paise: product.price_paise, selected_options: product.selected_options, reason_codes: data.reason_codes, policy_status: data.policy_status, simulation_only: product.simulation_only } })
    } catch (e) {
      const text = e instanceof TypeError ? 'ATLAS is not running. Start it, then try again.' : (e as Error).message
      if (item.capture_source === 'browse') setPayView({ kind: 'message', text })
      else { // a web result or captured item: let the user check it at the store first
        setPayView(null)
        if (chosen?.candidate_id !== item.candidate_id) select(item, forNeed)
        setError(text); openCheckout()
      }
    } finally { setBusy(false) }
  }

  // Offered only when the mandate is the sole reason for the block, and the account can fund a larger one.
  const blocked = order?.policy_status === 'blocked' ? { cost: order.total_paise, codes: [...order.reason_codes, ...order.items.flatMap(i => i.reason_codes)].filter(code => code !== 'ORDER_BLOCKED') }
    : proposal?.policy_status === 'blocked' ? { cost: proposal.product.price_paise, codes: proposal.reason_codes } : null
  function raiseLimit() {
    const buying = pending.current
    if (!active || !buying || !blocked) return undefined
    const { cost } = blocked
    const onlyLimit = blocked.codes.every(code => ['OVER_PER_TRANSACTION_LIMIT', 'OVER_REMAINING_MANDATE', 'OVER_REMAINING_RESERVE'].includes(code))
    if (!onlyLimit || cost > standing(payFrom).room) return undefined
    return { label: 'Set a larger mandate', run: () => askForLimit({ total: Math.max(active.reserve_remaining_paise, roundUp(cost)), each: Math.max(active.max_per_transaction_paise, cost), least: cost, items: buying === 'cart' ? [] : [buying.item], replaces: active, why: 'This replaces your current mandate and ends on the same day.' }) }
  }
  const over = blocked ? tooMuch(payFrom, blocked.cost) : undefined

  function confirmDetails(event: FormEvent) {
    event.preventDefault()
    if (!chosen?.indicative_price_paise || !checked || !options.trim()) return
    setAddressing({ then: () => buy({ item: chosen, need, options: options.trim(), checked: true }) })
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
    setPayView(null); setProposal(null); setOrder(null); setResult(null)
  }

  return <>
    <Header name={account.me.full_name} place={address && shortAddress(address)} onPlace={() => setAddressing({})} money={customer ? inr(customer.balance_paise) : null} cartCount={cart?.count ?? 0} page={route.about ? 'about' : route.profile ? 'profile' : route.orders || route.track ? 'orders' : route.cart ? 'cart' : route.money ? 'money' : null}>
      <Island api={API} active={route.category} home={atHome} />
    </Header>
    <main className="page">
      {route.profile && <ProfilePage {...account} limit={<Limit accounts={banks} payFrom={payFrom} onPayFrom={choosePayFrom} active={active} room={standing(payFrom).room} spent={customer?.spent_30_days_paise ?? 0} busy={busy} error={chosen ? '' : error} onSet={requestLimit} onRemove={revokeMandate} />}
        addresses={<AddressBook addresses={addresses} onEdit={edit => setAddressing({ edit })} onChanged={setAddresses} />} />}
      {route.cart && <Cart cart={cart} left={active?.reserve_remaining_paise ?? null} busy={busy} error={cartError} onQuantity={changeQuantity} onPay={() => { setCartError(''); setAddressing({ then: () => buy('cart') }) }}
        payFrom={<PayFrom accounts={banks} value={payFrom.account_id} onChange={choosePayFrom} />} />}
      {route.money && <Money holder={account.me.full_name} accounts={banks} payFrom={payFrom} onPayFrom={choosePayFrom} wallet={customer} ledger={ledger.filter(e => e.account_id === customer?.account_id)} />}
      {route.orders && <Orders key={`${happened}${route.bill}`} accounts={banks} show={route.bill} />}
      {route.track && <Track key={route.track} id={route.track} />}
      {route.about && <About limit={active} account={payFrom} />}
      {route.product && <ProductPage key={route.product} api={API} category={route.category!} id={route.product} back={route.listing} onAdd={addToCart} onBuy={buyNow} />}
      {route.listing ? <div hidden={Boolean(route.product)}><CategoryPage key={route.listing} api={API} category={route.listing} capPaise={payFrom.limit_cap_paise} onAdd={addToCart} onBuy={buyNow} /></div> : <div className="home" hidden={!atHome}>
        <Hero onAsk={text => setAsked({ text })} />
        {chosen && <section className="checkout plain" id="checkout" tabIndex={-1} aria-label="Checkout">
          <div className="checkout-body">
          <div className="checkout-head">
            <div><h2>{tidy(chosen.title)}</h2><p>{chosen.allowlisted_site}{chosen.seller_trust === 'unknown' && ', an unknown seller'}</p></div>
            <button className="icon-button" type="button" aria-label="Remove this product" onClick={() => { dismissCapture(chosen); clearCheckout() }}>×</button>
          </div>
          {chosen.seller_trust === 'unknown' && <p className="warning">ATLAS does not know this seller. Only continue if you have checked the site yourself.</p>}

          {!chosen.indicative_price_paise ? <><p>ATLAS could not read a price for this, and it never pays a price somebody typed. You can buy it at the store yourself.</p>
            <a className="button" href={chosen.url} target="_blank" rel="noreferrer">Open the store</a></>
          : <form className="confirm" onSubmit={confirmDetails}>
            <p className="total">{inr(chosen.indicative_price_paise)}</p>
            <p><a href={chosen.url} target="_blank" rel="noreferrer">Open it at the store</a> and check that it costs the same there.</p>
            {chosen.capture_source === 'extension' && <Select label="Product type" value={need.category} options={CATEGORY_OPTIONS} onChange={category => setNeed({ ...need, category })} />}
            <label>Color, size or model<input value={options} maxLength={160} placeholder="Black, UK 8" onChange={e => { setOptions(e.target.value); setChecked(false) }} /></label>
            <label className="tick"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> The store shows this product, option and price</label>
            <button className="button" type="submit" disabled={busy || !checked || !options.trim()}>{busy ? 'Opening…' : 'Continue to payment'}</button>
          </form>}
          {error && <p className="warning" role="alert">{error}</p>}
          </div>
        </section>}

        <div className="shop">
          <Clusters api={API} />
          <footer>Student project. Demo money only: nothing is ordered or paid for real.</footer>
        </div>
      </div>}
    </main>
    <Chat api={API} home={atHome} hidden={route.cart || Boolean(route.product)} walletRupees={cap} canQuickBuy={canQuickBuy} asked={asked}
      onChooseWeb={(item, forNeed) => { select(item, forNeed); openCheckout() }}
      onQuickBuy={(item, forNeed) => setAddressing({ then: () => buy({ item, need: forNeed }) })} />
    <Toasts check={happened} notice={notice} />
    {addressing && <AddressStep addresses={addresses} person={{ full_name: account.me.full_name, phone: account.me.phone }} edit={addressing.edit} buying={Boolean(addressing.then)} onChanged={setAddresses} onChosen={addressChosen} onClose={() => setAddressing(null)} />}
    {payView && <AtlasPay key={payView.kind === 'pay' ? payView.request.proposal_id : payView.kind} view={payView} raise={raiseLimit()} over={over} problem={error} payFrom={payFrom} address={address} wallet={customer} mandate={active} onClose={closePay} onApproveMandate={approveLimit} onPay={review} />}
  </>
}
