import Select from './Select'
import { type FormEvent, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

export type BrowseItem = { item_id: string; name: string; url: string; seller: string; image_url?: string | null; indicative_price_paise?: number | null }
type CategoryData = { category: string; items: BrowseItem[]; fetched_at: string | null }

// Shop order: what people browse most comes first. Keys match backend/atlas/categories.py.
export const CATEGORIES: { key: string; label: string; icon: string }[] = [
  { key: 'phone', label: 'Phones', icon: 'M8 2h8a1.5 1.5 0 0 1 1.5 1.5v17A1.5 1.5 0 0 1 16 22H8a1.5 1.5 0 0 1-1.5-1.5v-17A1.5 1.5 0 0 1 8 2ZM11 19h2' },
  { key: 'laptop', label: 'Laptops', icon: 'M5 5h14v10H5zM2 19h20l-2-4H4z' },
  { key: 'headphones', label: 'Headphones', icon: 'M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z' },
  { key: 'watch', label: 'Watches', icon: 'M12 6a6 6 0 1 1 0 12 6 6 0 0 1 0-12ZM9 6l.6-4h4.8L15 6M9 18l.6 4h4.8l.6-4M12 9v3l2 1.5' },
  { key: 'shoes', label: 'Shoes', icon: 'M3 8v9h18v-2c0-2-2-2.5-4-3l-5-4-2 2c-2 1-5 1-7-2ZM3 14h18M11 10l1.5-1.5M13.5 12l1.5-1.5' },
  { key: 'backpack', label: 'Backpacks', icon: 'M6 10a6 6 0 0 1 12 0v11H6zM9.5 4.5V3h5v1.5M9 14h6v4H9zM9.5 10h5' },
  { key: 'tablet', label: 'Tablets', icon: 'M5 3h14v18H5zM11 18h2' },
  { key: 'speaker', label: 'Speakers', icon: 'M6 2h12v20H6zM12 11a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7ZM12 5.5v1' },
  { key: 'power bank', label: 'Power banks', icon: 'M6 3h12v18H6zM13 7l-3 5h4l-3 5' },
  { key: 'mouse', label: 'Mice', icon: 'M12 3a5.5 5.5 0 0 1 5.5 5.5v7a5.5 5.5 0 0 1-11 0v-7A5.5 5.5 0 0 1 12 3ZM12 6v4' },
  { key: 'keyboard', label: 'Keyboards', icon: 'M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10' },
  { key: 'monitor', label: 'Monitors', icon: 'M3 4h18v12H3zM12 16v4M8 20h8' },
]
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`
export const hashFor = (key: string) => `#/c/${key.replace(' ', '-')}`

export const productHash = (category: string, id: string) => `#/p/${category.replace(' ', '-')}/${id}`

/** category: the open category. product: the open product. listing: the page kept underneath a product,
 *  so going back returns to the same products at the same place. */
export type Route = { category: string | null; product: string | null; profile: boolean; about: boolean; cart: boolean; orders: boolean; money: boolean; track: string | null; bill: string | null; listing: string | null; scroll: number }

function readRoute(): Omit<Route, 'listing' | 'scroll'> {
  const [, kind, slug, id] = window.location.hash.match(/^#\/(c|p)\/([a-z-]+)(?:\/([0-9a-f]+))?$/) ?? []
  const category = CATEGORIES.find(c => c.key === slug?.replace('-', ' '))?.key ?? null
  return { category, product: category && kind === 'p' && id ? id : null, profile: window.location.hash === '#/profile', about: window.location.hash === '#/about', cart: window.location.hash === '#/cart', orders: /^#\/orders(\/|$)/.test(window.location.hash), bill: window.location.hash.match(/^#\/orders\/([\w-]+)$/)?.[1] ?? null, track: window.location.hash.match(/^#\/track\/([\w-]+)$/)?.[1] ?? null, money: window.location.hash === '#/money' }
}

/** The page in the address bar (#/c/laptop, #/p/laptop/<id>), so the browser's Back button works. */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => { const now = readRoute(); return { ...now, listing: now.product ? null : now.category, scroll: 0 } })
  useEffect(() => {
    window.history.scrollRestoration = 'manual'
    let left = 0 // where the list was when a product was opened
    const update = () => {
      const top = window.scrollY // read before the page changes
      setRoute(before => {
        const now = readRoute()
        if (now.product) { if (!before.product) left = top; return { ...now, listing: before.listing, scroll: 0 } }
        return { ...now, listing: now.category, scroll: before.product && before.listing === now.category ? left : 0 }
      })
    }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  return route
}

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
}

/** Store page titles carry sales text ("Buy … Online at …", "… Price in India"). Display only: the checks use the full title. */
export function tidy(title: string) {
  let short = title.replace(/[\u00bf\ufffd]/g, ' ').replace(/([a-z)])at (?=Reliance Digital|Tata CLiQ|Croma)/, '$1 at ').replace(/\s+/g, ' ').replace(/^\s*(?:amazon\.in\s*:\s*)?(?:buy\s+)?/i, '').replace(/\s*(?:[-|:,]\s*)?(?:Rs\.?\s?[\d,]+\s*)?(?:Price in India|Online at |Online in India|at Best Price|\bat Reliance Digital|- Buy |: Flipkart\.com).*$/i, '').replace(/[\s\-|:,]+$/, '')
  for (let before = ''; short !== before;) { before = short; short = short.replace(/(?:\s+Rs\.?\s?[\d,]*|\s+for Electronics|\s+Online|\s+Price)$/, '').replace(/[\s\-|:,]+$/, '') }
  return short.length >= 6 ? short : title
}

export const iconFor = (category: string) => (CATEGORIES.find(c => c.key === category) ?? CATEGORIES[0]).icon

/** The same store photo in a larger size, where the store's address format allows it. */
export const largePhoto = (url: string) => url.replace(/(flixcart\.com\/image)\/\d+\/\d+\//, '$1/1000/1000/').replace('/437Wx649H/', '/1348Wx2000H/').replace('_437Wx649H_', '_1348Wx2000H_')

const saved = new Map<string, Promise<BrowseItem[]>>()
/** A category's saved products, fetched once per visit. Never starts a search. */
export function loadSaved(api: string, category: string): Promise<BrowseItem[]> {
  const known = saved.get(category)
  if (known) return known
  const request = fetch(`${api}/browse/${encodeURIComponent(category)}?saved_only=true`).then(async r => { if (!r.ok) throw new Error('not loaded'); return (await r.json()).items as BrowseItem[] })
    .catch(() => { saved.delete(category); return [] })
  saved.set(category, request)
  return request
}

/** A store photo, or the category's icon when there is none or it does not load. */
export function Photo({ url, icon, lazy }: { url?: string | null; icon: string; lazy?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (!url || failed) return <span className="photo photo-icon"><Icon path={icon} /></span>
  return <span className="photo"><img src={url} alt="" loading={lazy ? 'lazy' : 'eager'} referrerPolicy="no-referrer" onError={() => setFailed(true)} /></span>
}

// Kept for the visit, so going back to a category is instant.
const opened = new Map<string, CategoryData>()

/** Random order, in place. */
export function shuffle<T>(list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

type Card = BrowseItem & { from: string }
type Section = { title: string | null; cards: Card[] }
const BATCH = 24
const priceOf = (item: BrowseItem) => item.indicative_price_paise ?? null

/** Random order, with every store spread evenly from top to bottom instead of in clumps. */
function shuffled(cards: Card[]): Card[] {
  const stores = new Map<string, Card[]>()
  for (const card of cards) stores.set(card.seller, [...(stores.get(card.seller) ?? []), card])
  const placed: { at: number; card: Card }[] = []
  for (const group of stores.values()) {
    shuffle(group).forEach((card, i) => placed.push({ at: (i + Math.random()) / group.length, card }))
  }
  return placed.sort((a, b) => a.at - b.at).map(p => p.card)
}

const ItemCard = memo(function ItemCard({ id, card, busy, locked, onAdd }: { id: string; card: Card; busy: boolean; locked: boolean; onAdd: (id: string, card: Card, now?: boolean) => void }) {
  const price = priceOf(card), page = productHash(card.from, card.item_id)
  return <li className="item-card">
    <a className="item-link" href={page} title={card.name}>
      <Photo url={card.image_url} icon={iconFor(card.from)} lazy />
      <h3>{tidy(card.name)}</h3>
    </a>
    <div className="item-body">
      <strong className={price ? undefined : 'no-price'}>{price ? rupees(price) : 'Price not known'}</strong>
      <small>{card.seller}</small>
      {!price ? <div className="buy-row"><a className="button quiet" href={card.url} target="_blank" rel="noreferrer" aria-label={`See ${tidy(card.name)} at the store`}>See at the store</a></div>
      : <div className="buy-row"><button className="button" type="button" disabled={locked} aria-label={`Add ${tidy(card.name)} to cart`} onClick={() => onAdd(id, card)}>{busy ? 'One moment…' : 'Add to cart'}</button>
        <button className="button quiet" type="button" disabled={locked} aria-label={`Buy ${tidy(card.name)} now`} onClick={() => onAdd(id, card, true)}>Buy now</button></div>}
    </div>
  </li>
})

export type Extras = { options?: string }
export type AddToCart = (category: string, item: BrowseItem, extras?: Extras) => Promise<void>

/** One saved product, shown inside ATLAS. Reads saved products only; it never searches. */
export function ProductPage({ api, category, id, back, onAdd, onBuy }: { api: string; category: string; id: string; back: string | null; onAdd: AddToCart; onBuy: AddToCart }) {
  const saved = opened.get(category)
  const [data, setData] = useState<CategoryData | null>(saved?.items.some(i => i.item_id === id) ? saved : null)
  const [error, setError] = useState('')
  const [options, setOptions] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (data) return
    fetch(`${api}/browse/${encodeURIComponent(category)}?saved_only=true`).then(async r => {
      if (!r.ok) throw new Error('This product could not be loaded.')
      setData(await r.json())
    }).catch(e => setError(e instanceof TypeError ? 'ATLAS is not running. Start it, then reload this page.' : e.message))
  }, [api, category, data])
  const item = data?.items.find(i => i.item_id === id)
  const parent = CATEGORIES.find(c => c.key === (back ?? category))!
  const known = item && priceOf(item)

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!item) return
    const buying = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'buy'
    setBusy(true)
    await (buying ? onBuy : onAdd)(category, item, { options: options.trim() || undefined })
    setBusy(false)
  }

  return <section className="product">
    <a href={hashFor(parent.key)}>Back to {parent.label.toLowerCase()}</a>
    {error && <p className="warning" role="alert">{error}</p>}
    {data && !item && <p>This product is no longer in the list.</p>}
    {item && <div className="checkout">
      <Photo url={item.image_url && largePhoto(item.image_url)} icon={iconFor(category)} />
      <form className="checkout-body confirm" onSubmit={add}>
        <div><h1>{tidy(item.name)}</h1><p className="note">{item.seller}</p></div>
        {known ? <div><p className="total">{rupees(known)}</p>{data?.fetched_at && <p className="note">Price seen {new Date(data.fetched_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}</p>}</div>
          : <><p className="no-price">Price not known</p><p>ATLAS only pays a price it has read itself, so it cannot buy this one for you.</p><a className="button" href={item.url} target="_blank" rel="noreferrer">See it at the store</a></>}
        {known && <><label>Color or size (optional)<input value={options} maxLength={160} onChange={e => setOptions(e.target.value)} /></label>
        <div className="buy-row"><button className="button" type="submit" disabled={busy}>{busy ? 'One moment…' : 'Add to cart'}</button><button className="button quiet" type="submit" value="buy" disabled={busy}>Buy now</button></div></>}
      </form>
    </div>}
  </section>
}

/** An endless page: this category, then saved products from the other categories, then both again reshuffled.
 *  Only opening a category for the first time can search the web. Scrolling never does. */
export function CategoryPage({ api, category, capPaise, onAdd, onBuy }: { api: string; category: string; /** The most the account in use can spend. */ capPaise: number; onAdd: AddToCart; onBuy: AddToCart }) {
  const info = CATEGORIES.find(c => c.key === category)!
  const [data, setData] = useState<CategoryData | null>(opened.get(category) ?? null)
  const [others, setOthers] = useState<Card[] | null>(null)
  const [sections, setSections] = useState<Section[]>([])
  const [shown, setShown] = useState(BATCH)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [sort, setSort] = useState('mixed')
  const [walletOnly, setWalletOnly] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const abort = new AbortController()
    setError('')
    fetch(`${api}/browse/${encodeURIComponent(category)}`, { signal: abort.signal }).then(async response => {
      const body: CategoryData = await response.json()
      if (!response.ok) throw new Error((body as unknown as { detail?: string }).detail ?? 'These products could not be loaded.')
      opened.set(category, body)
      setData(before => before?.fetched_at === body.fetched_at ? before : body) // unchanged: keep the order on screen
    }).catch(e => {
      if (abort.signal.aborted) return
      setError(e instanceof TypeError ? 'ATLAS is not running. Start it, then try again.' : e.message)
    })
    Promise.all(CATEGORIES.filter(c => c.key !== category).map(c =>
      fetch(`${api}/browse/${encodeURIComponent(c.key)}?saved_only=true`, { signal: abort.signal })
        .then(r => r.ok ? r.json() : { items: [] }).then((body: CategoryData) => body.items.map(item => ({ ...item, from: c.key })))
        .catch(() => [] as Card[]),
    )).then(lists => { if (!abort.signal.aborted) setOthers(lists.flat()) })
    return () => abort.abort()
  }, [api, category, attempt])

  const own = useMemo(() => (data?.items ?? []).map(item => ({ ...item, from: category })), [data, category])
  // Before painting, so the page never shows its heading without its products.
  useLayoutEffect(() => { setSections(own.length ? [{ title: null, cards: shuffled(own) }] : []); setShown(BATCH) }, [own])

  const fits = useCallback((card: Card) => !walletOnly || (priceOf(card) !== null && priceOf(card)! <= capPaise), [walletOnly, capPaise])
  const visible = useMemo(() => sections.map(section => {
    const cards = section.cards.filter(fits)
    if (sort !== 'mixed') cards.sort((a, b) => {
      const x = priceOf(a), y = priceOf(b)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1 // no price: always last
      return sort === 'low' ? x - y : y - x
    })
    return { ...section, cards }
  }), [sections, fits, sort])
  const total = visible.reduce((sum, section) => sum + section.cards.length, 0)

  // Nearly out of cards: add the other categories, or start again in a new order.
  useEffect(() => {
    if (!sections.length || others === null || total >= shown + BATCH) return
    if (!own.some(fits) && !others.some(fits)) return
    const turnOfOthers = sections.length % 2 === 1 && others.length > 0
    setSections(before => [...before, turnOfOthers
      ? { title: 'Other categories', cards: shuffled(others) }
      : { title: `More ${info.label.toLowerCase()}`, cards: shuffled(own) }])
  }, [sections, others, own, total, shown, fits, info.label])

  // Show the next batch well before the end of the page comes into view.
  useEffect(() => {
    if (!end.current || total <= shown) return
    const watcher = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) setShown(n => n + BATCH) }, { rootMargin: '1500px' })
    watcher.observe(end.current)
    return () => watcher.disconnect()
  }, [total, shown])

  // The parent makes a new function on every render; the cards must not redraw for that.
  const latest = useRef({ onAdd, onBuy })
  useEffect(() => { latest.current = { onAdd, onBuy } })
  const add = useCallback(async (id: string, card: Card, now = false) => {
    setAdding(id)
    await (now ? latest.current.onBuy : latest.current.onAdd)(card.from, card)
    setAdding(null)
  }, [])

  let left = shown
  return <section className="browse" aria-labelledby="browse-title">
    <div className="browse-head">
      <div><h1 id="browse-title">{info.label}</h1>
        {data?.fetched_at && <p>{data.items.length} products. Prices seen {new Date(data.fetched_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}.</p>}</div>
      {own.length > 0 && <div className="browse-tools">
        <label className="browse-check"><input type="checkbox" checked={walletOnly} onChange={e => { setWalletOnly(e.target.checked); setShown(BATCH) }} /> Under {rupees(capPaise)}</label>
        <Select className="browse-sort" label="Sort by" value={sort} options={[['mixed', 'Mixed'], ['low', 'Price: low to high'], ['high', 'Price: high to low']]} onChange={next => { setSort(next); setShown(BATCH) }} />
      </div>}
    </div>
    {!data && !error && <div className="item-grid" role="status" aria-label={`Loading ${info.label}`}>{Array.from({ length: 8 }, (_, i) => <div className="item-card item-loading" key={i} />)}</div>}
    {!data && error && <div className="browse-empty"><b>{info.label} could not be loaded</b><p>{error}</p><button className="button" type="button" onClick={() => setAttempt(n => n + 1)}>Try again</button></div>}
    {data && !own.some(fits) && <div className="browse-empty"><b>{walletOnly ? `No ${info.label.toLowerCase()} under ${rupees(capPaise)}` : `No ${info.label.toLowerCase()} to show right now`}</b><p>{walletOnly ? 'Untick the filter to see every product.' : 'Ask for a product in the chat instead.'}</p></div>}
    {visible.map((section, n) => {
      const cards = section.cards.slice(0, Math.max(0, left))
      left -= section.cards.length
      return cards.length > 0 && <div key={n}>
        {section.title && <h2 className="browse-next">{section.title}</h2>}
        <ul className="item-grid">{cards.map(card => {
          const id = `${n}-${card.item_id}`
          return <ItemCard key={id} id={id} card={card} busy={adding === id} locked={adding !== null} onAdd={add} />
        })}</ul>
      </div>
    })}
    <div ref={end} />
  </section>
}
