import { type FormEvent, useEffect, useRef, useState } from 'react'
import { type BrowseItem, CategoryBar, CategoryGrid, CategoryPage, useBrowseCategory } from './Browse'
import AtlasPay, { type AtlasPayView, type MandateDraft } from './AtlasPay'

type Product = { product_id: string; name: string; category: string; description: string; seller: string; price_paise: number; tags: string[]; source_candidate_id?: string | null; source_url?: string | null; source_domain?: string | null; allowlisted_site?: string | null; candidate_created_at?: string | null; selected_options?: string | null; simulation_only?: boolean }
type PurchaseIntent = { category: string; required_features: string[]; max_price_paise: number }
type Proposal = { proposal_id: string; mandate_id: string; request: string; intent: PurchaseIntent; product: Product; policy_status: string; reason_codes: string[] }
type Mandate = { mandate_id: string; max_total_paise: number; max_per_transaction_paise: number; amount_spent_paise: number; reserve_remaining_paise: number; released_paise: number; approved_sellers: string[]; status: string; expires_at: string }
type Result = { status: string; message: string; simulated_transaction_id?: string }
type WalletAccount = { account_id: string; owner_name: string; balance_paise: number; reserved_paise: number; available_paise: number; account_type: string }
type LedgerEntry = { entry_id: string; reference_id: string; account_id: string; owner_name: string; entry_type: string; amount_paise: number; balance_delta_paise: number; reserved_delta_paise: number; created_at: string }
type SearchCandidate = { capture_source?: 'extension' | 'browse'; page_price_paise?: number | null; page_price_origin?: string | null; page_options?: string | null; captured_at?: string; candidate_id: string; title: string; url: string; snippet: string; score?: number | null; rank_score: number; category_match: boolean; matched_features: string[]; missing_features: string[]; ranking_reasons: string[]; price_status: 'unverified'; indicative_price_paise?: number | null; allowlisted_site: string; agent_reason?: string; seller_trust?: 'trusted' | 'unknown'; seller_trust_reason?: string }
type AgentRun = { mode: 'llm' | 'fallback' | 'keyword'; fallback_reason?: string | null; queries: string[]; summary: string; picks: SearchCandidate[]; candidates: SearchCandidate[] }
type IntentSuggestion = { mode: 'llm' | 'fallback'; fallback_reason?: string | null; category: string; required_features: string[]; max_price_rupees?: number | null; brand?: string | null; search_text?: string; summary: string }
type ImageAnalysis = { category: string; color: string; style: string; features: string[]; visual_summary: string; confidence: 'low' | 'medium' | 'high' }
type CartItem = { candidate: SearchCandidate; price_paise: number; selected_options: string; simulation_only?: boolean }
const API = 'http://127.0.0.1:8000/api'
// Must match backend/atlas/categories.py CATEGORIES.
// Used when the sentence names no budget: the simulated wallet's full balance.
const NO_BUDGET_RUPEES = 20000
const CATEGORY_OPTIONS: [string, string][] = [
  ['backpack', 'Backpack'], ['headphones', 'Headphones'], ['shoes', 'Shoes'], ['watch', 'Watch'],
  ['phone', 'Phone'], ['laptop', 'Laptop'], ['tablet', 'Tablet'], ['mouse', 'Mouse'], ['keyboard', 'Keyboard'],
  ['monitor', 'Monitor'], ['speaker', 'Speaker'], ['power bank', 'Power bank'], ['other', 'Other'],
]
// Categories that have a built-in demo item (backend/atlas/catalog.py).
const DEMO_CATEGORIES = new Set(['backpack', 'headphones', 'shoes', 'watch'])
const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100)
const ledgerAmount = (entry: LedgerEntry) => entry.reserved_delta_paise > 0
  ? `Reserve +${inr(entry.amount_paise)}`
  : entry.reserved_delta_paise < 0
    ? `Release +${inr(entry.amount_paise)}`
    : entry.balance_delta_paise < 0
      ? `Debit −${inr(entry.amount_paise)}`
      : `Credit +${inr(entry.amount_paise)}`

export default function App() {
  const [request, setRequest] = useState('')
  const [category, setCategory] = useState('other')
  const [requiredFeatures, setRequiredFeatures] = useState('')
  const [budget, setBudget] = useState('3000')
  const [mandateLimit, setMandateLimit] = useState('20000')
  const [transactionLimit, setTransactionLimit] = useState('20000')
  const [mandate, setMandate] = useState<Mandate | null>(null)
  const [wallet, setWallet] = useState<WalletAccount[]>([])
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [image, setImage] = useState<File | null>(null)
  const [imageAnalysis, setImageAnalysis] = useState<ImageAnalysis | null>(null)
  const [analysisApplied, setAnalysisApplied] = useState(false)
  // The request text the image suggestions were applied to; a new sentence makes them stale.
  const [analysisFor, setAnalysisFor] = useState('')
  const [analysisConsent, setAnalysisConsent] = useState(false)
  const [candidates, setCandidates] = useState<SearchCandidate[]>([])
  const [agentRun, setAgentRun] = useState<AgentRun | null>(null)
  const [allowedUnknown, setAllowedUnknown] = useState<string[]>([])
  const [understood, setUnderstood] = useState<{ mode: 'llm' | 'fallback'; budgetGuessed: boolean } | null>(null)
  const [showDetails, setShowDetails] = useState(false)
  const [detailsEdited, setDetailsEdited] = useState(false)
  const [selectedCandidate, setSelectedCandidate] = useState<SearchCandidate | null>(null)
  const [cartItem, setCartItem] = useState<CartItem | null>(null)
  const [retailerPrice, setRetailerPrice] = useState('')
  const [selectedOptions, setSelectedOptions] = useState('')
  const [priceChecked, setPriceChecked] = useState(false)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [profile, setProfile] = useState({ full_name: '', email: '', phone: '' })
  const [profileSaved, setProfileSaved] = useState(false)
  const [profileConsent, setProfileConsent] = useState(false)
  const [profileMessage, setProfileMessage] = useState('')
  const handledCapture = useRef<string | null>(null)
  const [payView, setPayView] = useState<AtlasPayView | null>(null)
  const [replacingMandateId, setReplacingMandateId] = useState<string | null>(null)
  const [aiStatus, setAiStatus] = useState<'idle' | 'working' | 'done' | 'unavailable'>('idle')
  const [aiNote, setAiNote] = useState('')
  const latestSearch = useRef(0)
  const browsing = useBrowseCategory()
  const showChosen = useRef(false)

  // A new page starts at the top, except when a browsed product was chosen or search was asked for.
  useEffect(() => {
    if (browsing) { window.scrollTo(0, 0); return }
    if (showChosen.current) { showChosen.current = false; document.getElementById('chosen-listing')?.scrollIntoView({ block: 'center' }) }
    else if (window.location.hash === '#/search') document.getElementById('request')?.focus()
    else if (window.location.hash === '#/') window.scrollTo(0, 0)
  }, [browsing])

  async function refreshWallet() {
    try {
      const [walletResponse, ledgerResponse] = await Promise.all([fetch(`${API}/wallet`), fetch(`${API}/wallet/ledger`)] )
      if (walletResponse.ok) setWallet(await walletResponse.json())
      if (ledgerResponse.ok) setLedger(await ledgerResponse.json())
    } catch { /* Backend may not be running yet. */ }
  }

  useEffect(() => {
    fetch(`${API}/mandates`).then(r => r.ok ? r.json() : []).then((rows: Mandate[]) => {
      const active = rows.find(m => m.status === 'active')
      if (active) setMandate(active)
    }).catch(() => undefined)
    refreshWallet()
    fetch(`${API}/local-profile`).then(r => r.ok ? r.json() : null).then(data => {
      if (data?.profile) { setProfile(data.profile); setProfileSaved(true) }
    }).catch(() => undefined)
  }, [])

  // Items the ATLAS browser extension captured from a store's Add to cart.
  useEffect(() => {
    let stopped = false
    async function checkCapture() {
      try {
        const response = await fetch(`${API}/cart/latest?category=${encodeURIComponent(category)}`)
        if (!response.ok || stopped) return
        const capture: SearchCandidate | null = (await response.json()).capture
        if (!capture || capture.candidate_id === handledCapture.current) return
        handledCapture.current = capture.candidate_id
        setSelectedCandidate(capture); setCartItem(null); setProposal(null); setResult(null)
        setSelectedOptions(capture.page_options ?? '')
        setRetailerPrice(capture.page_price_paise ? (capture.page_price_paise / 100).toFixed(2) : '')
        setPriceChecked(false); setError('')
      } catch { /* Backend may not be running yet. */ }
    }
    checkCapture()
    const timer = window.setInterval(checkCapture, 3000)
    window.addEventListener('focus', checkCapture)
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('focus', checkCapture) }
  }, [category])

  function dismissCapture(candidate: SearchCandidate | null | undefined) {
    if (candidate?.capture_source !== 'extension') return
    fetch(`${API}/cart/captures/${candidate.candidate_id}/dismiss`, { method: 'POST' }).catch(() => undefined)
  }

  // A browsed product becomes the selected listing. The user still checks its price and options at the store.
  async function chooseBrowsed(from: string, item: BrowseItem): Promise<string | null> {
    try {
      const response = await fetch(`${API}/browse/${encodeURIComponent(from)}/${item.item_id}/choose`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) return data.detail ?? 'This product could not be chosen.'
      latestSearch.current++ // an AI reply for an earlier search no longer applies
      setCandidates([]); setAgentRun(null); setAiStatus('idle')
      setImage(null); setImageAnalysis(null); setAnalysisApplied(false); setAnalysisConsent(false)
      setRequest(item.name); setCategory(from); setRequiredFeatures(''); setBudget(String(NO_BUDGET_RUPEES))
      setUnderstood(null); setShowDetails(false); setDetailsEdited(false)
      setSelectedCandidate(data); setCartItem(null); setProposal(null); setResult(null)
      setRetailerPrice(''); setSelectedOptions(''); setPriceChecked(false); setError('')
      showChosen.current = true
      window.location.hash = '#/'
      return null
    } catch { return 'ATLAS is not running. Start it, then try again.' }
  }

  async function saveLocalProfile(event: FormEvent) {
    event.preventDefault(); setProfileMessage('')
    try {
      const response = await fetch(`${API}/local-profile`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...profile, save_consent: profileConsent }) })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'Could not save profile')
      setProfileSaved(true); setProfileConsent(false); setProfileMessage('Saved encrypted for this Windows user.')
    } catch (e) { setProfileMessage(e instanceof Error ? e.message : 'Profile could not be saved') }
  }

  async function deleteLocalProfile() {
    const response = await fetch(`${API}/local-profile`, { method: 'DELETE' })
    if (response.ok) { setProfile({ full_name: '', email: '', phone: '' }); setProfileSaved(false); setProfileMessage('Profile and retailer consent records deleted.') }
  }

  const hostOf = (url: string) => new URL(url).hostname.toLowerCase()
  const unknownSellers = [...new Set([...candidates, ...(selectedCandidate ? [selectedCandidate] : [])].filter(c => c.seller_trust === 'unknown').map(c => hostOf(c.url)))]

  function mandateDraft(extraUnknown: string[] = [], limits?: { total: number; perTransaction: number }): MandateDraft {
    // Trusted sellers from the current results are included automatically. Sellers that are not on
    // the trusted list are included only when the user ticks them, and the backend requires that acknowledgement.
    const trusted = [...candidates, ...(selectedCandidate ? [selectedCandidate] : [])].filter(c => c.seller_trust !== 'unknown').map(c => hostOf(c.url))
    const unknown = [...allowedUnknown.filter(host => unknownSellers.includes(host)), ...extraUnknown]
    const sellers = ['Atlas Demo Store', ...trusted, ...unknown]
    return { max_total_paise: limits?.total ?? Math.round(Number(mandateLimit) * 100), max_per_transaction_paise: limits?.perTransaction ?? Math.round(Number(transactionLimit) * 100), duration_days: 30, approved_sellers: [...new Set(sellers)], acknowledged_unknown_sellers: [...new Set(unknown)] }
  }

  // The mandate is requested here and approved by the user in the ATLAS Pay popup.
  function requestMandate() {
    setError(''); setProposal(null); setResult(null); setReplacingMandateId(null)
    setPayView({ kind: 'mandate', draft: mandateDraft() })
  }

  const sellerAllowed = (url: string) => mandate?.status === 'active' && mandate.approved_sellers.includes(hostOf(url))

  // The active mandate does not list this listing's seller. Offer a replacement mandate that keeps the
  // unspent limits and adds every trusted seller in the current results (plus this seller, if the user
  // confirms an unknown one). The old mandate is revoked only when the user approves the new one.
  function requestReplacementMandate(item: SearchCandidate) {
    if (!mandate) return
    const host = hostOf(item.url)
    const extraUnknown = item.seller_trust === 'unknown' ? [host] : []
    if (extraUnknown.length) setAllowedUnknown(list => [...new Set([...list, host])])
    const total = mandate.reserve_remaining_paise > 0 ? mandate.reserve_remaining_paise : Math.round(Number(mandateLimit) * 100)
    const perTransaction = Math.min(mandate.max_per_transaction_paise, total)
    const draft = mandateDraft(extraUnknown, { total, perTransaction })
    draft.approved_sellers = [...new Set([...draft.approved_sellers, host])]
    setError(''); setReplacingMandateId(mandate.mandate_id)
    setPayView({ kind: 'mandate', draft })
  }

  function sellerFixPrompt(item: SearchCandidate) {
    const host = hostOf(item.url)
    return <div className="seller-fix"><p className="hint">Your active mandate can only pay {mandate?.approved_sellers.join(', ')}. It does not include <b>{host}</b>, so ATLAS would block this purchase.</p>{item.seller_trust === 'unknown' && <p className="seller-warning">⚠ {host} is not on the ATLAS trusted list. Only continue if you have checked this site yourself.</p>}<button className="secondary" type="button" disabled={busy} onClick={() => requestReplacementMandate(item)}>{item.seller_trust === 'unknown' ? `I checked it: replace my mandate to allow ${host}` : `Replace my mandate to add ${host}`} <span>→</span></button></div>
  }

  async function createMandate(draft: MandateDraft): Promise<Mandate | null> {
    setBusy(true); setError('')
    try {
      if (replacingMandateId) {
        // Release the old mandate's reserve first so the fake wallet can fund the replacement.
        const revoked = await fetch(`${API}/mandates/${replacingMandateId}/revoke`, { method: 'POST' })
        if (!revoked.ok) throw new Error(((await revoked.json()) as { detail?: string }).detail ?? 'Could not replace the old mandate')
        setReplacingMandateId(null); setProposal(null); setResult(null)
      }
      const response = await fetch(`${API}/mandates`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'Could not create mandate')
      setMandate(data)
      await refreshWallet()
      return data
    } catch (e) { setError(e instanceof Error ? e.message : 'Mandate setup failed'); return null }
    finally { setBusy(false) }
  }

  async function revokeMandate() {
    if (!mandate) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`${API}/mandates/${mandate.mandate_id}/revoke`, { method: 'POST' })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'Could not revoke mandate')
      setMandate(data); setProposal(null); setResult(null)
      await refreshWallet()
    } catch (e) { setError(e instanceof Error ? e.message : 'Mandate revocation failed') }
    finally { setBusy(false) }
  }

  function addToCart() {
    const price = Number(retailerPrice)
    if (!selectedCandidate || !selectedOptions.trim() || !priceChecked) return
    if (!Number.isFinite(price) || price <= 0 || price > 1_000_000) { setError('Enter a valid price between ₹0.01 and ₹10,00,000.'); return }
    setCartItem({ candidate: selectedCandidate, price_paise: Math.round(price * 100), selected_options: selectedOptions.trim() })
    setError('')
  }

  async function createProposal(event?: FormEvent, simulationCandidate?: SearchCandidate) {
    event?.preventDefault(); setBusy(true); setError(''); setProposal(null); setResult(null)
    if (!mandate || mandate.status !== 'active') { setError('Create an active mandate before requesting a purchase.'); setBusy(false); return }
    if (image && !analysisApplied) { setError('Apply the image analysis suggestions before creating a proposal, or remove the image.'); setBusy(false); return }
    if (!simulationCandidate && selectedCandidate && (!cartItem || cartItem.candidate.candidate_id !== selectedCandidate.candidate_id)) { setError('Confirm the selected listing and its options in the ATLAS cart before checkout.'); setBusy(false); return }
    try {
      const proposalRequest = analysisApplied && imageAnalysis ? `${request}. Visual preferences: ${imageAnalysis.visual_summary}`.slice(0, 1000) : request
      const proposalCandidate = simulationCandidate ?? cartItem?.candidate
      const response = await fetch(`${API}/proposals`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mandate_id: mandate.mandate_id, request: proposalRequest, candidate_id: proposalCandidate?.candidate_id, confirmed_price_paise: simulationCandidate ? undefined : cartItem?.price_paise, price_checked_by_user: simulationCandidate ? false : cartItem ? true : false, selected_options: simulationCandidate ? undefined : cartItem?.selected_options, simulation_checkout: Boolean(simulationCandidate), intent: { category, required_features: requiredFeatures.split(',').map(feature => feature.trim()).filter(Boolean), max_price_paise: Math.round(Number(budget) * 100) } }) })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'Could not create proposal')
      if (simulationCandidate) {
        setSelectedCandidate(simulationCandidate)
        setCartItem({ candidate: simulationCandidate, price_paise: data.product.price_paise, selected_options: data.product.selected_options ?? 'Options not selected', simulation_only: true })
      }
      setProposal(data)
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed') }
    finally { setBusy(false) }
  }

  async function searchLiveProducts() {
    // Image suggestions count only for the sentence they were applied to.
    const imageCurrent = analysisApplied && analysisFor === request.trim()
    if (image && !analysisApplied) { setError('Apply the image analysis suggestions before searching, or remove the image to search from text only.'); return }
    if (request.trim().length < 3) { setError('Describe what you are looking for, for example "black wireless mouse under ₹1,500".'); return }
    setBusy(true); setError(''); setCandidates([]); setAgentRun(null); setAiStatus('idle')
    const searchId = ++latestSearch.current
    let intent: { request: string; category: string; required_features: string[]; max_price_paise: number } | null = null
    let found: SearchCandidate[] = []
    try {
      // Step 0: read product type, features and budget from the sentence, unless the user set them by hand.
      // A new sentence is always read afresh: nothing from an earlier search or edit carries over.
      let useCategory = category, useFeatures = requiredFeatures, useBudget = budget, searchWords = request
      if (!detailsEdited && !imageCurrent) {
        const reading = await readRequest(request)
        if (reading) {
          useCategory = reading.category
          useFeatures = reading.required_features.join(', ')
          // No budget in the sentence: search up to the wallet's ₹20,000, and say so.
          useBudget = String(reading.max_price_rupees || NO_BUDGET_RUPEES)
          searchWords = reading.search_text || request
          setCategory(useCategory); setRequiredFeatures(useFeatures); setBudget(useBudget)
          setUnderstood({ mode: reading.mode, budgetGuessed: !reading.max_price_rupees })
        }
      } else setUnderstood(current => current ?? { mode: 'llm', budgetGuessed: false })
      const visualTerms = imageAnalysis && imageCurrent ? ` ${imageAnalysis.visual_summary} ${imageAnalysis.features.join(' ')}` : ''
      intent = { request: `${searchWords}${visualTerms}`.slice(0, 500), category: useCategory, required_features: useFeatures.split(',').map(feature => feature.trim()).filter(Boolean), max_price_paise: Math.round(Number(useBudget) * 100) }
      // Step 1: keyword-ranked results straight away (one web search, no AI wait).
      const response = await fetch(`${API}/agent/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(intent) })
      const run: AgentRun = await response.json(); if (!response.ok) throw new Error((run as unknown as { detail?: string }).detail ?? 'Live product search failed')
      found = run.candidates
      setAgentRun(run); setCandidates(found); setSelectedCandidate(null); setRetailerPrice(''); setSelectedOptions(''); setPriceChecked(false); setCartItem(null)
      if (!found.length) setError('No matching listing was found. Look-alike and unsafe sites are removed; try another product description.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Live product search failed') }
    finally { setBusy(false) }
    if (intent && found.length) rerankWithAi(searchId, intent, found)
  }

  // Step 2, in the background: the AI picks from the results already shown. The page stays usable,
  // and if the AI is slow or unavailable the keyword ranking simply stays.
  async function rerankWithAi(searchId: number, intent: object, found: SearchCandidate[]) {
    setAiStatus('working')
    try {
      const response = await fetch(`${API}/agent/rerank`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...intent, candidate_ids: found.map(c => c.candidate_id).slice(0, 30) }) })
      const data: { mode: 'llm' | 'fallback'; fallback_reason?: string | null; summary: string; picks: SearchCandidate[] } = await response.json()
      if (searchId !== latestSearch.current) return
      if (!response.ok || data.mode !== 'llm') { setAiStatus('unavailable'); setAiNote(response.ok ? data.fallback_reason ?? '' : ''); return }
      const reasons = new Map(data.picks.map(p => [p.candidate_id, p.agent_reason]))
      const picked = data.picks.map(p => ({ ...(found.find(c => c.candidate_id === p.candidate_id) ?? p), agent_reason: p.agent_reason }))
      const rest = found.filter(c => !reasons.has(c.candidate_id)).map(c => ({ ...c, agent_reason: undefined }))
      setCandidates(current => current.length && current[0].candidate_id === found[0].candidate_id ? [...picked, ...rest] : current)
      setAgentRun(run => run ? { ...run, mode: 'llm', fallback_reason: null, summary: data.summary, picks: picked } : run)
      setAiStatus('done')
    } catch { if (searchId === latestSearch.current) setAiStatus('unavailable') }
  }

  // Reads category, features and budget from the user's sentence (AI, or keywords if the AI is unavailable).
  // Returns null if the backend cannot be reached, in which case the current details are kept.
  async function readRequest(text: string): Promise<IntentSuggestion | null> {
    try {
      const response = await fetch(`${API}/agent/intent`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request: text.slice(0, 500) }) })
      return response.ok ? await response.json() : null
    } catch { return null }
  }

  async function analyzeImage() {
    if (!image || !analysisConsent) return
    setBusy(true); setError(''); setImageAnalysis(null); setAnalysisApplied(false)
    try {
      const form = new FormData(); form.append('file', image); form.append('request', request)
      const response = await fetch(`${API}/reference-image/analyze`, { method: 'POST', body: form })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'Image analysis failed')
      setImageAnalysis(data)
    } catch (e) { setError(e instanceof Error ? e.message : 'Image analysis failed') }
    finally { setBusy(false) }
  }

  function applyImageAnalysis() {
    if (!imageAnalysis) return
    setCategory(imageAnalysis.category)
    setRequiredFeatures([...new Set([imageAnalysis.color, imageAnalysis.style, ...imageAnalysis.features].filter(Boolean))].join(', '))
    setDetailsEdited(true); setShowDetails(true)
    setAnalysisApplied(true); setAnalysisFor(request.trim())
  }

  async function review(action: 'approve' | 'reject'): Promise<Result | null> {
    if (!proposal) return null
    setBusy(true); setError('')
    try {
      const response = await fetch(`${API}/proposals/${proposal.proposal_id}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail ?? 'Review failed')
      setResult(data); setProposal({ ...proposal, policy_status: data.status })
      if (data.status === 'approved') { dismissCapture(cartItem?.candidate); setCartItem(null) }
      const mandatesResponse = await fetch(`${API}/mandates`)
      if (mandatesResponse.ok) {
        const rows: Mandate[] = await mandatesResponse.json()
        setMandate(rows.find(m => m.mandate_id === proposal.mandate_id) ?? mandate)
      }
      await refreshWallet()
      return data
    } catch (e) { setError(e instanceof Error ? e.message : 'Review failed'); return null }
    finally { setBusy(false) }
  }

  function openPayment() {
    if (!proposal) return
    setPayView({ kind: 'pay', request: { proposal_id: proposal.proposal_id, product_name: proposal.product.name, seller: proposal.product.seller, seller_label: proposal.product.allowlisted_site, price_paise: proposal.product.price_paise, selected_options: proposal.product.selected_options, reason_codes: proposal.reason_codes, policy_status: proposal.policy_status, simulation_only: proposal.product.simulation_only } })
  }

  return <main className="shell">
    <header><a className="brand" href="#/"><span className="mark">A</span><div><strong>ATLAS</strong><small>TRANSACTION ASSURANCE</small></div></a><div className="header-actions"><button className="pay-open" type="button" onClick={() => setPayView({ kind: 'wallet' })}>◆ ATLAS Pay</button><span className="mode"><i /> LOCAL SIMULATION</span></div></header>
    <CategoryBar active={browsing} />
    {browsing ? <CategoryPage key={browsing} api={API} category={browsing} onChoose={chooseBrowsed} /> : <>
    <section className="hero"><p className="eyebrow">SECURE AGENT COMMERCE · PROTOTYPE 0.3</p><h1>Give an agent a limit.<br/><em>Keep control of every payment.</em></h1><p className="sub">Set a mandate, describe what you need, then review the purchase proposal before any simulated payment.</p></section>
    <CategoryGrid api={API} />
    {wallet.find(a => a.account_type === 'customer') && <section className="wallet-strip"><div><span className="wallet-label">ATLAS SIMULATED UPI WALLET</span><b>{inr(wallet.find(a => a.account_type === 'customer')!.balance_paise)}</b><small>demo balance</small></div><div><span className="wallet-label">AVAILABLE</span><b>{inr(wallet.find(a => a.account_type === 'customer')!.available_paise)}</b><small>spendable fake money</small></div><div><span className="wallet-label">RESERVED</span><b>{inr(wallet.find(a => a.account_type === 'customer')!.reserved_paise)}</b><small>held by active mandates</small></div></section>}
    <section className="profile-panel"><div className="panel-head"><span className="step">LOCAL</span><div><h2>Optional ATLAS profile</h2><p>Saved separately from the payment database and encrypted for this Windows user.</p></div></div><p className="profile-boundary">These details stay in ATLAS. They are not automatically entered or sent to retailers. Sign in or create retailer accounts directly on the retailer’s own page; ATLAS never handles passwords, OTPs, Google tokens, or browser cookies.</p><form onSubmit={saveLocalProfile} className="profile-form"><label>NAME<input className="text-input" autoComplete="name" value={profile.full_name} onChange={e => setProfile({ ...profile, full_name: e.target.value })} maxLength={120}/></label><label>EMAIL<input className="text-input" type="email" autoComplete="email" value={profile.email} onChange={e => setProfile({ ...profile, email: e.target.value })} maxLength={254}/></label><label>PHONE<input className="text-input" type="tel" autoComplete="tel" value={profile.phone} onChange={e => setProfile({ ...profile, phone: e.target.value })} maxLength={40}/></label><label className="confirm-price"><input type="checkbox" checked={profileConsent} onChange={e => setProfileConsent(e.target.checked)} /> I consent to encrypt and save these details in the separate local ATLAS profile database.</label><div className="profile-actions"><button className="secondary" type="submit" disabled={!profileConsent}>Save profile</button>{profileSaved && <button className="text-button" type="button" onClick={deleteLocalProfile}>Delete profile</button>}<small>{profileMessage || (profileSaved ? 'Profile saved on this computer.' : 'No profile details are saved yet.')}</small></div></form></section>
    <div className="grid">
      <section className="panel"><div className="panel-head"><span className="step">01</span><div><h2>Authorize a mandate</h2><p>Set your fake-fund limits; trusted sellers from your current results are included, and you choose any unknown ones.</p></div></div>
        {!mandate || mandate.status !== 'active' ? <div className="mandate-setup"><label htmlFor="mandate-limit">TOTAL RESERVED MANDATE</label><div className="budget"><span>₹</span><input id="mandate-limit" type="number" min="1" max="20000" step="1" value={mandateLimit} onChange={e => setMandateLimit(e.target.value)} /><span className="currency">INR</span></div><label htmlFor="transaction-limit">MAXIMUM PER TRANSACTION</label><div className="budget"><span>₹</span><input id="transaction-limit" type="number" min="1" max="20000" step="1" value={transactionLimit} onChange={e => setTransactionLimit(e.target.value)} /><span className="currency">INR</span></div><p className="hint">ATLAS reserves fake funds for 30 days. Search first: trusted sellers in your current results are added automatically (plus Atlas Demo Store). Maximum available fake balance: ₹20,000.</p>{unknownSellers.length > 0 && <div className="unknown-sellers"><b>⚠ Sellers not on the ATLAS trusted list</b><p className="hint">Tick a seller only if you have checked it yourself. Unticked sellers cannot be paid.</p>{unknownSellers.map(host => <label key={host} className="confirm-price"><input type="checkbox" checked={allowedUnknown.includes(host)} onChange={e => setAllowedUnknown(list => e.target.checked ? [...list, host] : list.filter(h => h !== host))} /> Also allow {host}</label>)}</div>}<button className="primary" type="button" disabled={busy} onClick={requestMandate}>{busy ? 'Working…' : 'Request mandate in ATLAS Pay'} <span>→</span></button></div> : <div className="mandate-card"><div><span className="live-dot"/> ACTIVE SIMULATED MANDATE</div><strong>{inr(mandate.reserve_remaining_paise)} <small>reserved for future debits</small></strong><p>Spent: {inr(mandate.amount_spent_paise)} · Per transaction: {inr(mandate.max_per_transaction_paise)} · Seller: {mandate.approved_sellers.join(', ')} · Expires {new Date(mandate.expires_at).toLocaleDateString()}</p><small className="hint">Only these sellers can be paid. If you pick a listing from another seller, ATLAS will offer to replace this mandate to add it.</small><button className="text-button" type="button" disabled={busy} onClick={revokeMandate}>Revoke and release unused reserve</button></div>}
        <div className="panel-head subhead"><span className="step">02</span><div><h2>Find an item</h2><p>Describe what you want; the ATLAS agent searches shops across the web and recommends listings. It cannot buy.</p></div></div>
        <form onSubmit={e => { e.preventDefault(); if (!busy) searchLiveProducts() }}>
          <label>REFERENCE IMAGE <span className="optional">OPTIONAL · GEMINI VISION</span></label>
          <label className="upload">{image ? <><b>{image.name}</b><small>Click to change image</small></> : <><b>＋ Add a reference image</b><small>PNG, JPG or WebP · up to 5 MB</small></>}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { setImage(e.target.files?.[0] ?? null); setImageAnalysis(null); setAnalysisApplied(false); setAnalysisConsent(false) }} /></label>
          {image && <div className="vision-box"><label className="confirm-price"><input type="checkbox" checked={analysisConsent} onChange={e => setAnalysisConsent(e.target.checked)} /> I agree to send this image to Google Gemini for analysis. ATLAS does not store it; Google processes the request.</label><button className="secondary live-search" type="button" disabled={busy || !analysisConsent} onClick={analyzeImage}>{busy ? 'Analyzing…' : 'Analyze image'} <span>✦</span></button>{imageAnalysis && <div className="vision-result"><b>Image interpretation · {imageAnalysis.confidence} confidence</b><p>{imageAnalysis.visual_summary}</p><small>Category: {imageAnalysis.category} · Color: {imageAnalysis.color || 'not clear'} · Style: {imageAnalysis.style || 'not clear'}</small><p>Visible features: {imageAnalysis.features.join(', ') || 'none identified'}</p><button className="text-button" type="button" onClick={applyImageAnalysis}>{analysisApplied ? 'Suggestions applied — you can edit them below' : 'Apply suggestions to my request'}</button></div>}</div>}
          <label htmlFor="request">WHAT ARE YOU LOOKING FOR?</label><textarea id="request" value={request} placeholder="e.g. black wireless mouse under ₹1,500" onChange={e => { setRequest(e.target.value); setDetailsEdited(false) }} rows={3} />
          <p className="hint">Write it the way you would say it. ATLAS works out the product type, the features and your budget from your words.</p>
          {understood && <div className="understood"><small>ATLAS understood: <b>{CATEGORY_OPTIONS.find(([value]) => value === category)?.[1] ?? category}</b>{requiredFeatures.trim() && <> · {requiredFeatures}</>} · up to <b>₹{Number(budget).toLocaleString('en-IN')}</b>{understood.budgetGuessed && ' (no budget in your words, so ATLAS searched up to the wallet limit)'}</small><button className="text-button" type="button" onClick={() => setShowDetails(v => !v)}>{showDetails ? 'Hide details' : 'Not right? Edit'}</button></div>}
          {!understood && !showDetails && <button className="text-button" type="button" onClick={() => setShowDetails(true)}>Set product type, features and budget yourself</button>}
          {showDetails && <div className="details-edit">
          <label htmlFor="category">PRODUCT TYPE</label><select id="category" value={category} onChange={e => { setCategory(e.target.value); setDetailsEdited(true) }}>{CATEGORY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          <label htmlFor="features">MUST HAVE <span className="optional">COMMA SEPARATED</span></label><input className="text-input" id="features" value={requiredFeatures} onChange={e => { setRequiredFeatures(e.target.value); setDetailsEdited(true) }} placeholder="e.g. black, wireless" />
          <label htmlFor="budget">MAXIMUM FOR THIS PURCHASE</label><div className="budget"><span>₹</span><input id="budget" type="number" min="1" step="1" value={budget} onChange={e => { setBudget(e.target.value); setDetailsEdited(true) }} /><span className="currency">INR</span></div>
          <p className="hint">Your edits are used for the next search. Search and simulation use India retailer listings and Indian rupees (INR).</p>
          </div>}
          <button className="primary live-search" type="submit" disabled={busy}>{busy ? 'Agent is searching…' : 'Search shops for this item'} <span>✦</span></button><p className="hint">Next: pick a result below, then review the simulated purchase in step 03.</p>
          {agentRun && <div className="vision-result agent-box"><b>{agentRun.mode === 'llm' ? 'ATLAS AI picks' : 'Keyword ranking'} · {agentRun.picks.length} recommended</b><p>{agentRun.summary}</p>{aiStatus === 'working' && <small className="hint">✦ The AI is checking these results and may reorder them in a few seconds. You can already pick one.</small>}{aiStatus === 'unavailable' && <small className="hint">{aiNote || 'The AI was not available right now, so these results use keyword ranking.'}</small>}{agentRun.fallback_reason && <small className="hint">{agentRun.fallback_reason}</small>}<small>Searched: {agentRun.queries.join(' · ')}</small><small className="hint">The agent only recommends. Category, features, budget and seller are rechecked by ATLAS, and you approve any payment.</small></div>}
          {candidates.length > 0 && <div className="search-results"><b>Results from across the web · agent picks first</b><p>ATLAS searches the open web, removes look-alike and unsafe sites, and labels every seller as trusted or unknown. Search preview prices are unverified; one-click simulation is available for strong category matches with an INR amount in the preview. Final simulated payment still needs your approval.</p>{candidates.map((item, index) => <article className="search-result" key={item.candidate_id}><div className="rank-heading"><strong>#{index + 1} · Match {item.rank_score}/100{item.agent_reason ? ' · ✦ Agent pick' : ''}</strong><span className={item.category_match ? 'match-ok' : 'match-low'}>{item.category_match ? 'Category match' : 'Category unclear'}</span></div><a href={item.url} target="_blank" rel="noreferrer">{item.title} ↗</a><small><b className={item.seller_trust === 'unknown' ? 'allowlisted-badge seller-unknown' : 'allowlisted-badge'}>{item.seller_trust === 'unknown' ? '⚠ UNKNOWN SELLER' : `TRUSTED SELLER · ${item.allowlisted_site}`}</b> · {new URL(item.url).hostname} · {item.indicative_price_paise ? `${inr(item.indicative_price_paise)} preview` : 'INR preview price unavailable'}</small>{item.agent_reason && <p className="agent-reason"><b>Why the agent picked it:</b> {item.agent_reason}</p>}{item.seller_trust === 'unknown' && <p className="seller-warning">⚠ {item.seller_trust_reason || 'This seller is not on the ATLAS trusted list.'} Check the site before allowing it in a mandate. One-click simulation is off for unknown sellers.</p>}<p>{item.snippet}</p><ul>{item.ranking_reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>{item.missing_features.length > 0 && <small>Not found in listing: {item.missing_features.join(', ')}</small>}{(!mandate || mandate.status !== 'active') && <small className="hint">Create the simulated mandate first; trusted sellers in these results are included, and you can tick unknown ones.</small>}{mandate?.status === 'active' && !sellerAllowed(item.url) && sellerFixPrompt(item)}<div className="candidate-actions"><button className="text-button" type="button" onClick={() => { if (selectedCandidate?.candidate_id === item.candidate_id) return; setCartItem(null); setProposal(null); setSelectedCandidate(item); setRetailerPrice(''); setSelectedOptions(''); setPriceChecked(false) }}>{selectedCandidate?.candidate_id === item.candidate_id ? 'Selected listing' : 'Choose for manual review'}</button><button className="secondary" type="button" disabled={busy || item.seller_trust === 'unknown' || mandate?.status !== 'active' || !mandate?.approved_sellers.includes(new URL(item.url).hostname.toLowerCase()) || !item.category_match || item.rank_score < 80 || !item.indicative_price_paise || proposal?.product.source_candidate_id === item.candidate_id} onClick={() => createProposal(undefined, item)}>{busy ? 'Preparing…' : proposal?.product.source_candidate_id === item.candidate_id ? 'Simulation ready' : 'Buy · start simulation'} →</button></div></article>)}</div>}
          {selectedCandidate && <div className="selected-product" id="chosen-listing">
            {selectedCandidate.capture_source === 'extension' && <p className="capture-banner"><b>Added from {selectedCandidate.allowlisted_site} by the ATLAS extension.</b> The store's real cart was not used. {selectedCandidate.page_price_paise ? `Price read from the page: ${inr(selectedCandidate.page_price_paise)}${selectedCandidate.page_price_origin === 'user' ? ' (entered by you)' : ''}.` : 'No price could be read from the page; enter the price you saw.'} Check the details below, then add it to the ATLAS cart.</p>}
            <b>Selected listing: {selectedCandidate.title}</b>
            {selectedCandidate.capture_source === 'browse' && <p>{selectedCandidate.indicative_price_paise ? `ATLAS last saw this at ${inr(selectedCandidate.indicative_price_paise)}. ` : ''}Check today's price on the store page before you add it.</p>}
            <p>Open the seller's page in this browser. If sign-in is required, sign in directly with the retailer; ATLAS never receives or saves that password. Your browser may remember that retailer session for future visits. Then choose the exact option and confirm its price. ATLAS does not read or change the retailer cart.</p>
            <a className="source-link" href={selectedCandidate.url} target="_blank" rel="noreferrer">Open seller's product page ↗</a>
            <label htmlFor="selected-options">YOUR SELECTED COLOR, SIZE, MODEL OR VARIANT</label>
            <input className="text-input" id="selected-options" value={selectedOptions} onChange={e => { setSelectedOptions(e.target.value); setPriceChecked(false) }} placeholder="e.g. Core Black · UK 8" maxLength={160} />
            <label htmlFor="retailer-price">PRICE YOU CHECKED ON THE OFFICIAL PAGE (₹)</label>
            <input className="text-input" id="retailer-price" type="number" min="1" step="0.01" value={retailerPrice} onChange={e => { setRetailerPrice(e.target.value); setPriceChecked(false) }} />
            <label className="confirm-price"><input type="checkbox" checked={priceChecked} onChange={e => setPriceChecked(e.target.checked)} /> I verified this exact product, option, seller, availability and price on the official page.</label>
            <button className="secondary live-search" type="button" disabled={!selectedOptions.trim() || !retailerPrice || !priceChecked || busy} onClick={addToCart}>{cartItem?.candidate.candidate_id === selectedCandidate.candidate_id ? 'Update ATLAS cart item' : cartItem ? 'Replace ATLAS cart item' : 'Add confirmed item to ATLAS cart'} <span>＋</span></button>
            {mandate?.status === 'active' && !sellerAllowed(selectedCandidate.url) && sellerFixPrompt(selectedCandidate)}
          </div>}
          {cartItem && <div className="cart-card">
            <div className="cart-title"><b>ATLAS SIMULATION CART · 1 ITEM</b><button className="text-button" type="button" onClick={() => { dismissCapture(cartItem.candidate); setCartItem(null); setSelectedCandidate(null) }}>Remove</button></div>
            <h3>{cartItem.candidate.title}</h3>
            <p><a href={cartItem.candidate.url} target="_blank" rel="noreferrer">Open seller's product page ↗</a><br/><small>{cartItem.candidate.allowlisted_site} · {new URL(cartItem.candidate.url).hostname}</small></p>
            <div className="cart-options"><span>Your selected option</span><b>{cartItem.selected_options}</b></div>
            <strong>{inr(cartItem.price_paise)}</strong>
            <small className="cart-note">{cartItem.simulation_only ? 'Simulation only: this INR amount came from unverified search text and exact options were not selected. Review the listing and amount before approving.' : 'Price and variant were confirmed by you.'} This cart exists only in ATLAS; no retailer order or cart is changed.</small>
            <button className="primary" type="button" disabled={busy || mandate?.status !== 'active'} onClick={() => createProposal()}>{busy ? 'Checking mandate…' : 'Review simulated purchase'} <span>→</span></button>
          </div>}
          <div className="guardrail"><span>⌑</span><p><b>Intent-binding security check</b><br/>The backend checks category, each required feature, budget, seller, mandate status, and spending limits before payment review.</p></div>
          {!selectedCandidate && !cartItem && DEMO_CATEGORIES.has(category) && <div className="demo-path"><small className="hint">Testing ATLAS without a real listing? You can use a built-in demo {category} from Atlas Demo Store instead.</small><button className="text-button" type="button" disabled={busy || mandate?.status !== 'active'} onClick={() => createProposal()}>Use a demo item instead</button></div>}
        </form>
      </section>
      <section className="panel review-panel"><div className="panel-head"><span className="step">03</span><div><h2>Review simulated checkout</h2><p>ATLAS does not submit an order or payment to the retailer.</p></div></div>
        {!proposal && !result && <div className="empty"><div className="empty-icon">⌕</div><b>Your proposal will appear here</b><p>ATLAS will check the selected item against your mandate before you review it.</p></div>}
        {proposal && <div className="proposal"><div className="product-top"><div className="product-art">▱</div><div><span className="tag">{proposal.product.category}</span><h3>{proposal.product.name}</h3><p>{proposal.product.description}</p>{proposal.product.source_url && <a className="source-link" href={proposal.product.source_url} target="_blank" rel="noreferrer">View retailer listing ↗</a>}</div></div>{proposal.product.simulation_only && <div className="reason">SIMULATION ESTIMATE · INR from search preview, not verified store price · options not confirmed</div>}<div className="details"><div><span>Seller domain</span><b>{proposal.product.seller}{proposal.product.allowlisted_site ? ` · ${proposal.product.allowlisted_site} allowlisted` : ''}</b></div>{proposal.product.selected_options && <div><span>{proposal.product.simulation_only ? 'Options' : 'Your selected option'}</span><b>{proposal.product.selected_options}</b></div>}<div><span>{proposal.product.simulation_only ? 'Indicative simulation amount' : 'Price'}</span><b>{inr(proposal.product.price_paise)}</b></div><div><span>Required category</span><b>{proposal.intent.category}</b></div><div><span>Required features</span><b>{proposal.intent.required_features.join(', ') || 'None'}</b></div><div><span>Purchase ceiling</span><b>{inr(proposal.intent.max_price_paise)}</b></div><div><span>Policy status</span><b className={proposal.policy_status === 'blocked' ? 'bad' : 'good'}>{proposal.policy_status.replace('_', ' ')}</b></div></div><div className="reason">{proposal.reason_codes.join(' · ')}</div>
          {result ? <div className={`result ${result.status}`}><b>{result.status.replace('_', ' ')}</b><p>{result.message}</p>{result.simulated_transaction_id && <small>Reference: {result.simulated_transaction_id}</small>}</div> : proposal.policy_status === 'pending_review' ? <div className="actions"><button className="secondary" disabled={busy} onClick={() => review('reject')}>Reject checkout</button><button className="approve" disabled={busy} onClick={openPayment}>Pay with ATLAS Pay <span>→</span></button></div> : <div className="result blocked"><b>Blocked by ATLAS</b><p>This proposal cannot be approved under the current rules.</p>{proposal.reason_codes.includes('UNAPPROVED_SELLER') && (() => { const item = [...candidates, ...(cartItem ? [cartItem.candidate] : [])].find(c => c.candidate_id === proposal.product.source_candidate_id); return item ? sellerFixPrompt(item) : <p className="hint">This seller is not in your mandate. Search again, then replace the mandate from the listing to add the seller.</p> })()}<button className="text-button" type="button" onClick={openPayment}>See why in ATLAS Pay</button></div>}
        </div>}
        {error && <div className="error">{error}</div>}
      </section>
    </div>
    <section className="ledger-panel"><div className="panel-head"><span className="step">04</span><div><h2>Simulated payment ledger</h2><p>Fake-money reserve, debit, merchant credit, and release entries.</p></div></div>{ledger.length === 0 ? <p className="empty-ledger">Ledger entries appear when you create a simulated mandate or approve a purchase.</p> : <div className="ledger-list">{ledger.slice(0, 6).map(entry => <div className="ledger-row" key={entry.entry_id}><span><b>{entry.entry_type.replaceAll('_', ' ')}</b><small>{entry.owner_name} · {new Date(entry.created_at).toLocaleString()}</small></span><strong className={entry.balance_delta_paise < 0 ? 'ledger-out' : 'ledger-in'}>{ledgerAmount(entry)}</strong></div>)}</div>}</section>
    </>}
    {payView && <AtlasPay view={payView} wallet={wallet.find(a => a.account_type === 'customer')} ledger={ledger} mandate={mandate} onClose={() => setPayView(null)} onApproveMandate={createMandate} onPay={review} onRevoke={revokeMandate} />}
    {!browsing && <footer><span>ATLAS IS A STUDENT SECURITY TESTBED</span><span>Simulated UPI-like rail · Fake funds only · No NPCI connection</span></footer>}
  </main>
}