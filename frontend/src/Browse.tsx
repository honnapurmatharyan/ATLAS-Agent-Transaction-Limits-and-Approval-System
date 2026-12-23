import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

export type BrowseItem = { item_id: string; name: string; url: string; seller: string; image_url?: string | null; indicative_price_paise?: number | null }
type CategoryData = { category: string; items: BrowseItem[]; fetched_at: string | null }
type Cover = { category: string; item_count: number; image_url: string | null }

// Shop order: what people browse most comes first. Keys match backend/atlas/categories.py.
const CATEGORIES: { key: string; label: string; blurb: string; icon: string }[] = [
  { key: 'phone', label: 'Phones', blurb: '5G phones', icon: 'M8 2h8a1.5 1.5 0 0 1 1.5 1.5v17A1.5 1.5 0 0 1 16 22H8a1.5 1.5 0 0 1-1.5-1.5v-17A1.5 1.5 0 0 1 8 2ZM11 19h2' },
  { key: 'laptop', label: 'Laptops', blurb: 'Work and study', icon: 'M5 5h14v10H5zM2 19h20l-2-4H4z' },
  { key: 'headphones', label: 'Headphones', blurb: 'Over-ear and buds', icon: 'M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z' },
  { key: 'watch', label: 'Watches', blurb: 'Smart and classic', icon: 'M12 6a6 6 0 1 1 0 12 6 6 0 0 1 0-12ZM9 6l.6-4h4.8L15 6M9 18l.6 4h4.8l.6-4M12 9v3l2 1.5' },
  { key: 'shoes', label: 'Shoes', blurb: 'Running and casual', icon: 'M3 8v9h18v-2c0-2-2-2.5-4-3l-5-4-2 2c-2 1-5 1-7-2ZM3 14h18M11 10l1.5-1.5M13.5 12l1.5-1.5' },
  { key: 'backpack', label: 'Backpacks', blurb: 'College and travel', icon: 'M6 10a6 6 0 0 1 12 0v11H6zM9.5 4.5V3h5v1.5M9 14h6v4H9zM9.5 10h5' },
  { key: 'tablet', label: 'Tablets', blurb: 'Android and iPad', icon: 'M5 3h14v18H5zM11 18h2' },
  { key: 'speaker', label: 'Speakers', blurb: 'Portable Bluetooth', icon: 'M6 2h12v20H6zM12 11a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7ZM12 5.5v1' },
  { key: 'power bank', label: 'Power banks', blurb: '10,000 mAh and up', icon: 'M6 3h12v18H6zM13 7l-3 5h4l-3 5' },
  { key: 'mouse', label: 'Mice', blurb: 'Wireless and wired', icon: 'M12 3a5.5 5.5 0 0 1 5.5 5.5v7a5.5 5.5 0 0 1-11 0v-7A5.5 5.5 0 0 1 12 3ZM12 6v4' },
  { key: 'keyboard', label: 'Keyboards', blurb: 'Wireless and gaming', icon: 'M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10' },
  { key: 'monitor', label: 'Monitors', blurb: '24 and 27 inch', icon: 'M3 4h18v12H3zM12 16v4M8 20h8' },
]
const WALLET_PAISE = 2_000_000
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`
const hashFor = (key: string) => `#/c/${key.replace(' ', '-')}`

function routeCategory(): string | null {
  const slug = window.location.hash.match(/^#\/c\/([a-z-]+)$/)?.[1]?.replace('-', ' ')
  return CATEGORIES.some(c => c.key === slug) ? slug! : null
}

/** The category in the address bar (#/c/laptop), so the browser's Back button works. */
export function useBrowseCategory() {
  const [category, setCategory] = useState(routeCategory)
  useEffect(() => {
    const update = () => setCategory(routeCategory())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  return category
}

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
}

/** A store photo, or the category's icon when there is none or it does not load. */
function Photo({ url, icon, lazy }: { url?: string | null; icon: string; lazy?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (!url || failed) return <span className="photo photo-icon"><Icon path={icon} /></span>
  return <span className="photo"><img src={url} alt="" loading={lazy ? 'lazy' : 'eager'} referrerPolicy="no-referrer" onError={() => setFailed(true)} /></span>
}

export function CategoryBar({ active }: { active: string | null }) {
  const bar = useRef<HTMLElement>(null)
  useEffect(() => {
    // On a phone the bar scrolls sideways: keep the open category in view.
    const link = bar.current?.querySelector<HTMLElement>('[aria-current]')
    if (bar.current && link) bar.current.scrollLeft = link.offsetLeft - (bar.current.clientWidth - link.offsetWidth) / 2
  }, [active])
  return <nav ref={bar} className="cat-bar" aria-label="Shop by category">
    <a href="#/" aria-current={active === null ? 'page' : undefined}>Home</a>
    {CATEGORIES.map(c => <a key={c.key} href={hashFor(c.key)} aria-current={active === c.key ? 'page' : undefined}>{c.label}</a>)}
  </nav>
}

export function CategoryGrid({ api }: { api: string }) {
  const [covers, setCovers] = useState<Record<string, Cover>>({})
  useEffect(() => {
    // Reads saved products only; it never starts a search.
    fetch(`${api}/browse`).then(r => r.ok ? r.json() : []).then((rows: Cover[]) => setCovers(Object.fromEntries(rows.map(r => [r.category, r])))).catch(() => undefined)
  }, [api])
  return <section className="cat-section" aria-labelledby="cat-title">
    <h2 id="cat-title">Shop by category</h2>
    <p>Just looking? Browse real products from trusted Indian stores.</p>
    <div className="cat-grid">{CATEGORIES.map(c => <a className="cat-tile" key={c.key} href={hashFor(c.key)}>
      <Photo key={covers[c.key]?.image_url ?? 'icon'} url={covers[c.key]?.image_url} icon={c.icon} />
      <span className="cat-text"><b>{c.label}</b><small>{c.blurb}</small></span>
    </a>)}</div>
  </section>
}

// Kept for the visit, so going back to a category is instant.
const opened = new Map<string, CategoryData>()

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
    for (let i = group.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [group[i], group[j]] = [group[j], group[i]]
    }
    group.forEach((card, i) => placed.push({ at: (i + Math.random()) / group.length, card }))
  }
  return placed.sort((a, b) => a.at - b.at).map(p => p.card)
}

const ItemCard = memo(function ItemCard({ id, card, busy, locked, onChoose }: { id: string; card: Card; busy: boolean; locked: boolean; onChoose: (id: string, card: Card) => void }) {
  const price = priceOf(card)
  return <li className="item-card">
    <Photo url={card.image_url} icon={CATEGORIES.find(c => c.key === card.from)!.icon} lazy />
    <div className="item-body">
      <h3 title={card.name}>{card.name}</h3>
      <strong>{price ? rupees(price) : 'See price at store'}</strong>
      <small>{card.seller}{(price ?? 0) > WALLET_PAISE && ' · over the demo wallet'}</small>
      <div className="item-actions">
        <button className="primary" type="button" disabled={locked} aria-label={`Choose ${card.name}`} onClick={() => onChoose(id, card)}>{busy ? 'Opening…' : 'Choose'}</button>
        <a href={card.url} target="_blank" rel="noreferrer" aria-label={`View ${card.name} at ${card.seller}`}>View at store ↗</a>
      </div>
    </div>
  </li>
})

/** An endless page: this category, then saved products from the other categories, then both again reshuffled.
 *  Only opening a category for the first time can search the web. Scrolling never does. */
export function CategoryPage({ api, category, onChoose }: { api: string; category: string; onChoose: (category: string, item: BrowseItem) => Promise<string | null> }) {
  const info = CATEGORIES.find(c => c.key === category)!
  const [data, setData] = useState<CategoryData | null>(opened.get(category) ?? null)
  const [others, setOthers] = useState<Card[] | null>(null)
  const [sections, setSections] = useState<Section[]>([])
  const [shown, setShown] = useState(BATCH)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [sort, setSort] = useState('mixed')
  const [walletOnly, setWalletOnly] = useState(false)
  const [choosing, setChoosing] = useState<string | null>(null)
  const [chooseError, setChooseError] = useState('')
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

  const fits = useCallback((card: Card) => !walletOnly || (priceOf(card) !== null && priceOf(card)! <= WALLET_PAISE), [walletOnly])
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
      ? { title: 'More from other categories', cards: shuffled(others) }
      : { title: `${info.label} again, in a new order`, cards: shuffled(own) }])
  }, [sections, others, own, total, shown, fits, info.label])

  // Show the next batch well before the end of the page comes into view.
  useEffect(() => {
    if (!end.current || total <= shown) return
    const watcher = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) setShown(n => n + BATCH) }, { rootMargin: '1500px' })
    watcher.observe(end.current)
    return () => watcher.disconnect()
  }, [total, shown])

  const choose = useCallback(async (id: string, card: Card) => {
    setChoosing(id); setChooseError('')
    const problem = await onChoose(card.from, card)
    if (problem) { setChooseError(problem); setChoosing(null) }
  }, [onChoose])

  let left = shown
  return <section className="browse" aria-labelledby="browse-title">
    <div className="browse-head">
      <div><h1 id="browse-title">{info.label}</h1>
        <p>{data?.fetched_at ? `${data.items.length} products from ${new Set(data.items.map(i => i.seller)).size} trusted stores. Prices were seen on ${new Date(data.fetched_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })} and can change.` : info.blurb}<br />Want something specific? <a href="#/search">Describe it and ATLAS will search the web</a></p></div>
      {own.length > 0 && <div className="browse-tools">
        <label className="browse-check"><input type="checkbox" checked={walletOnly} onChange={e => { setWalletOnly(e.target.checked); setShown(BATCH) }} /> Within ₹20,000 demo wallet</label>
        <label className="browse-sort">Sort by <select value={sort} onChange={e => { setSort(e.target.value); setShown(BATCH) }}><option value="mixed">Mixed</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option></select></label>
      </div>}
    </div>
    {chooseError && <p className="browse-note" role="alert">{chooseError}</p>}
    {!data && !error && <div className="item-grid" role="status" aria-label={`Loading ${info.label}`}>{Array.from({ length: 8 }, (_, i) => <div className="item-card item-loading" key={i} />)}</div>}
    {!data && error && <div className="browse-empty"><b>{info.label} could not be loaded</b><p>{error}</p><button className="secondary" type="button" onClick={() => setAttempt(n => n + 1)}>Try again</button></div>}
    {data && !own.some(fits) && <div className="browse-empty"><b>{walletOnly ? `No ${info.label.toLowerCase()} here fit the ₹20,000 demo wallet` : `No ${info.label.toLowerCase()} to show right now`}</b><p>{walletOnly ? 'Untick the filter to see every product.' : 'Describe what you want in the search box on the home page instead.'}</p></div>}
    {visible.map((section, n) => {
      const cards = section.cards.slice(0, Math.max(0, left))
      left -= section.cards.length
      return cards.length > 0 && <div key={n}>
        {section.title && <h2 className="browse-next">{section.title}</h2>}
        <ul className="item-grid">{cards.map(card => {
          const id = `${n}-${card.item_id}`
          return <ItemCard key={id} id={id} card={card} busy={choosing === id} locked={choosing !== null} onChoose={choose} />
        })}</ul>
      </div>
    })}
    <div ref={end} />
  </section>
}
