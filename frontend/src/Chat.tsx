// The shopping chat. It looks in the saved products first (instant, no search, no AI), and searches
// the web only when nothing saved fits or the user asks. The AI is used only when the user presses
// "Let AI choose", because free AI requests are limited. The chat finds products; it cannot pay.
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { type BrowseItem, Photo, iconFor, productHash, tidy } from './Browse'
import type { Need, SearchCandidate } from './App'
import { keepInside } from './depth'

type FoundItem = BrowseItem & { category: string }
type Reading = { category: string; brand: string | null; required_features: string[]; max_price_rupees: number | null; search_text: string }
type Found = Reading & { total: number; items: FoundItem[] }
type ImageAnalysis = { category: string; color: string; visual_summary: string }
type Message = {
  id: number
  from: 'you' | 'atlas'
  text: string
  items?: FoundItem[]
  web?: { candidates: SearchCandidate[]; need: Need; ai: 'offer' | 'working' | 'done' }
  searchWeb?: Reading & { request: string }
  photo?: File
  similar?: string
}

const EXAMPLES = ['Wireless mouse under ₹1,500', 'Black running shoes', 'Power bank 20000 mAh']
const SMALL_TALK = /^(hi+|hey+|hello|help|thanks?|thank you|ok(ay)?)[\s!.?]*$/i
const FIRST = 4
const price = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`

/** Says what was searched for, so the user can see and correct a misreading. */
function describe(reading: Reading, total: number, noun: [string, string] = ['match', 'matches']) {
  const words = reading.category === 'other' ? reading.search_text : [...reading.required_features, reading.category].join(' ')
  const limit = reading.max_price_rupees ? ` under ₹${reading.max_price_rupees.toLocaleString('en-IN')}` : ''
  return `${total} ${noun[total === 1 ? 0 : 1]}${words ? ` for ${words}` : ''}${limit}.`
}

export default function Chat({ api, home, hidden, walletRupees, canQuickBuy, asked, onChooseWeb, onQuickBuy }: {
  api: string
  /** The button is a small round one away from the home page, and gone where it would cover the way to pay. */
  home: boolean
  hidden: boolean
  walletRupees: number
  canQuickBuy: (item: SearchCandidate) => boolean
  /** A request typed on the home page. A new object is a new request. */
  asked: { text: string } | null
  onChooseWeb: (item: SearchCandidate, need: Need) => void
  onQuickBuy: (item: SearchCandidate, need: Need) => void
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState('')
  const [expanded, setExpanded] = useState<number[]>([])
  const last = useRef<Reading | null>(null)
  const nextId = useRef(1)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)

  useEffect(() => { if (open) input.current?.focus() }, [open])
  // Bring the newest exchange into view, starting at the user's own words.
  useEffect(() => {
    const mine = log.current?.querySelectorAll<HTMLElement>('.chat-you')
    const newest = mine?.[mine.length - 1]
    if (log.current && newest) log.current.scrollTo({ top: newest.offsetTop - 16 })
  }, [messages.length, busy, open])

  const answered = useRef(asked)
  useEffect(() => {
    if (!asked || answered.current === asked) return
    answered.current = asked
    setOpen(true); ask(asked.text)
  })

  const add = (message: Omit<Message, 'id'>) => setMessages(list => [...list, { ...message, id: nextId.current++ }])
  const change = (id: number, patch: Partial<Message>) => setMessages(list => list.map(m => m.id === id ? { ...m, ...patch } : m))
  function close() { setOpen(false); launcher.current?.focus() }

  async function call<T>(path: string, body: unknown): Promise<T> {
    let response: Response
    try {
      response = await fetch(`${api}${path}`, body instanceof FormData ? { method: 'POST', body } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    } catch { throw new Error('ATLAS is not running. Start it, then try again.') }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'That did not work. Try different words.')
    return data
  }

  async function ask(text: string) {
    const request = text.trim().slice(0, 400)
    if (!request || busy) return
    setDraft('')
    add({ from: 'you', text: request })
    if (request.length < 3 || SMALL_TALK.test(request)) {
      add({ from: 'atlas', text: 'Tell me what you want to buy, with a budget if you have one. For example: wireless mouse under ₹1,500.' })
      return
    }
    setBusy('Looking')
    try {
      const found = await call<Found>('/find', { request, previous: last.current })
      last.current = { category: found.category, brand: found.brand, required_features: found.required_features, max_price_rupees: found.max_price_rupees, search_text: found.search_text }
      if (found.items.length) add({ from: 'atlas', text: describe(found, found.total), items: found.items, searchWeb: { ...last.current, request } })
      else await searchWeb({ ...last.current, request })
    } catch (e) { add({ from: 'atlas', text: (e as Error).message }) }
    finally { setBusy('') }
  }

  async function searchWeb(from: Reading & { request: string }) {
    setBusy('Searching the web')
    try {
      let reading: Reading = from
      // Only a product type ATLAS does not know needs the fuller reading, which may use the AI.
      if (from.category === 'other') reading = { ...reading, ...await call<Reading>('/agent/intent', { request: from.search_text.length >= 3 ? from.search_text : from.request }), max_price_rupees: from.max_price_rupees }
      const need: Need = { request: from.request, category: reading.category, features: reading.required_features, budget_rupees: reading.max_price_rupees ?? walletRupees }
      const run = await call<{ candidates: SearchCandidate[] }>('/agent/search', { ...intent(need), request: (reading.search_text || from.request).slice(0, 500) })
      if (!run.candidates.length) add({ from: 'atlas', text: 'I found nothing that fits. Try fewer details or a higher budget.' })
      else add({ from: 'atlas', text: `${describe(reading, run.candidates.length, ['web result', 'web results'])} Prices are as the search saw them.`, web: { candidates: run.candidates, need, ai: 'offer' } })
    } catch (e) { add({ from: 'atlas', text: (e as Error).message }) }
    finally { setBusy('') }
  }

  const intent = (need: Need) => ({ request: need.request, category: need.category, required_features: need.features, max_price_paise: Math.round(need.budget_rupees * 100) })

  async function letAiChoose(message: Message) {
    const web = message.web!
    change(message.id, { web: { ...web, ai: 'working' } })
    try {
      const data = await call<{ mode: string; summary: string; fallback_reason?: string | null; picks: SearchCandidate[] }>('/agent/rerank', { ...intent(web.need), candidate_ids: web.candidates.map(c => c.candidate_id).slice(0, 30) })
      if (data.mode !== 'llm' || !data.picks.length) {
        change(message.id, { text: data.mode === 'llm' ? 'The AI found no clear best match.' : data.fallback_reason || 'The AI is not available right now.', web: { ...web, ai: 'done' } })
        return
      }
      const reasons = new Map(data.picks.map(p => [p.candidate_id, p.agent_reason]))
      const picked = data.picks.map(p => ({ ...(web.candidates.find(c => c.candidate_id === p.candidate_id) ?? p), agent_reason: p.agent_reason }))
      change(message.id, { text: data.summary, web: { ...web, candidates: [...picked, ...web.candidates.filter(c => !reasons.has(c.candidate_id))], ai: 'done' } })
    } catch (e) { change(message.id, { text: (e as Error).message, web: { ...web, ai: 'done' } }) }
  }

  // A photo goes to Google only after the user agrees, and its reading is shown before it is used.
  async function readPhoto(message: Message) {
    change(message.id, { photo: undefined })
    setBusy('Reading the photo')
    try {
      const form = new FormData(); form.append('file', message.photo!); form.append('request', '')
      const seen = await call<ImageAnalysis>('/reference-image/analyze', form)
      add({ from: 'atlas', text: seen.visual_summary, similar: [seen.color, seen.category === 'other' ? seen.visual_summary : seen.category].filter(Boolean).join(' ') })
    } catch (e) { add({ from: 'atlas', text: (e as Error).message }) }
    finally { setBusy('') }
  }

  const more = (message: Message, count: number) => count > FIRST && !expanded.includes(message.id)
    && <button className="link" type="button" onClick={() => setExpanded(list => [...list, message.id])}>Show {count - FIRST} more</button>
  const shown = <T,>(message: Message, list: T[]) => expanded.includes(message.id) ? list : list.slice(0, FIRST)

  return <>
    <button ref={launcher} className={home ? 'chat-open' : 'chat-open small'} type="button" aria-expanded={open} aria-controls="chat" hidden={open || hidden} onClick={() => setOpen(true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H10l-5 4v-4H4z" /></svg><span>Ask for a product</span>
    </button>
    {open && <section id="chat" className="chat" role="dialog" aria-label="Ask for a product" onKeyDown={e => { keepInside(e); if (e.key === 'Escape') close() }}>
      <div className="chat-head"><h2>What are you looking for?</h2><button className="icon-button" type="button" aria-label="Close chat" onClick={close}>×</button></div>
      <div className="chat-log" ref={log} role="log" aria-live="polite">
        {messages.length === 0 && <div className="chat-examples">{EXAMPLES.map(example => <button key={example} type="button" onClick={() => ask(example)}>{example}</button>)}</div>}
        {messages.map(message => message.from === 'you' ? <p className="chat-you" key={message.id}>{message.text}</p> : <div className="chat-atlas" key={message.id}>
          <p>{message.text}</p>
          {message.photo && <div className="chat-row"><button className="button" type="button" onClick={() => readPhoto(message)}>Send photo</button><button className="link" type="button" onClick={() => change(message.id, { photo: undefined, text: 'Photo not sent.' })}>Cancel</button></div>}
          {message.similar && <div className="chat-row"><button className="button" type="button" disabled={!!busy} onClick={() => ask(message.similar!)}>Find similar</button></div>}
          {message.items && <ul>{shown(message, message.items).map(item => <li key={item.item_id}>
            <a className="chat-item" href={productHash(item.category, item.item_id)} onClick={() => setOpen(false)}>
              <Photo url={item.image_url} icon={iconFor(item.category)} />
              <span><b>{tidy(item.name)}</b><span>{item.indicative_price_paise ? <strong>{price(item.indicative_price_paise)}</strong> : <small>Price not known</small>}<small>{item.seller}</small></span></span>
            </a>
          </li>)}</ul>}
          {message.web && <ul>{shown(message, message.web.candidates).map(item => <li className="chat-web" key={item.candidate_id}>
            <b>{tidy(item.title)}</b>
            {item.agent_reason && <p>{item.agent_reason}</p>}
            <div>{item.indicative_price_paise ? <strong>{price(item.indicative_price_paise)}</strong> : <small>Price not known</small>}<small>{item.allowlisted_site}</small></div>
            {item.seller_trust === 'unknown' && <p className="warning">Unknown seller</p>}
            <div className="chat-row">
              {item.one_product === false ? <a className="button quiet" href={item.url} target="_blank" rel="noreferrer">Open this list of products</a>
              : <button className="button" type="button" onClick={() => { (canQuickBuy(item) ? onQuickBuy : onChooseWeb)(item, message.web!.need); setOpen(false) }}>{item.indicative_price_paise ? 'Buy now' : 'Look closer'}</button>}
            </div>
          </li>)}</ul>}
          {(message.items || message.web) && <div className="chat-row">
            {more(message, (message.items ?? message.web!.candidates).length)}
            {message.searchWeb && <button className="link" type="button" disabled={!!busy} onClick={() => { const from = message.searchWeb!; change(message.id, { searchWeb: undefined }); searchWeb(from) }}>Search the web</button>}
            {message.web?.ai === 'offer' && <button className="link" type="button" onClick={() => letAiChoose(message)}>Let AI choose</button>}
            {message.web?.ai === 'working' && <small role="status">AI is choosing…</small>}
          </div>}
        </div>)}
        {busy && <p className="chat-busy" role="status">{busy}…</p>}
      </div>
      <form className="chat-form" onSubmit={(e: FormEvent) => { e.preventDefault(); ask(draft) }}>
        <label className="icon-button" title="Search with a photo"><span className="sr-only">Search with a photo</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h4l1.5-2h5L16 7h4v12H4zM12 10a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4Z" /></svg>
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => {
            const file = e.target.files?.[0]; e.target.value = ''
            if (!file) return
            add({ from: 'you', text: file.name })
            if (file.size > 5 * 1024 * 1024) add({ from: 'atlas', text: 'This photo is over 5 MB. Choose a smaller one.' })
            else add({ from: 'atlas', text: 'Send this photo to Google Gemini to see what it shows? ATLAS does not keep it.', photo: file })
          }} />
        </label>
        <input ref={input} aria-label="Describe a product" value={draft} maxLength={400} placeholder="Describe a product" onChange={e => setDraft(e.target.value)} />
        <button className="button" type="submit" disabled={!!busy || !draft.trim()}>Ask</button>
      </form>
    </section>}
  </>
}
