// The home page's products: dense groups by category and price, with two rows that scroll sideways.
import { type PointerEvent, useEffect, useState } from 'react'
import { type BrowseItem, CATEGORIES, hashFor, iconFor, largePhoto, loadSaved, Photo, productHash, shuffle, tidy } from './Browse'

type Pick = BrowseItem & { from: string }
type Stock = Record<string, Pick[]>
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`
const priceOf = (p: Pick) => p.indicative_price_paise ?? 0
const labelOf = (key: string) => CATEGORIES.find(c => c.key === key)!.label

/** One product from each category in turn, so a mixed group is never all one thing. */
function mixed(stock: Stock, keys: string[], count: number, max: number, min = 0): Pick[] {
  const lists = keys.map(k => (stock[k] ?? []).filter(p => priceOf(p) <= max * 100 && priceOf(p) >= min * 100)), out: Pick[] = []
  for (let i = 0; out.length < count && lists.some(l => l.length > i); i++) for (const list of lists) if (list[i] && out.length < count) out.push(list[i])
  return out
}

function Item({ item, large }: { item: Pick; large?: boolean }) {
  return <a className="pick" href={productHash(item.from, item.item_id)} title={tidy(item.name)}>
    <Photo url={large && item.image_url ? largePhoto(item.image_url) : item.image_url} icon={iconFor(item.from)} lazy />
    <span>{tidy(item.name)}</span><b>{rupees(priceOf(item))}</b>
  </a>
}

function Cluster({ title, items, all, wide }: { title: string; items: Pick[]; all?: string; wide?: boolean }) {
  if (items.length < 3) return null
  return <section className={wide ? 'cluster wide' : 'cluster'}>
    <h2>{title}</h2>
    <div className="picks">{items.slice(0, wide ? 5 : 4).map((p, i) => <Item key={p.item_id} item={p} large={wide && !i} />)}</div>
    {all && <a className="see" href={hashFor(all)}>See all {labelOf(all).toLowerCase()}</a>}
  </section>
}

function Strip({ title, items }: { title: string; items: Pick[] }) {
  if (items.length < 5) return null
  return <section className="strip"><i className="bulbs" /><h2>{title}</h2><div className="strip-row" tabIndex={0} role="group" aria-label={title}>{items.map(p => <Item key={p.item_id} item={p} />)}</div></section>
}

/** An opening in the page through which the 3D scene shows one of its places (scene3d.ts). */
const Vista = ({ view, children }: { view: 'cabin' | 'baubles' | 'home'; children?: string }) => <div className="vista" data-view={view}>{children && <p>{children}</p>}</div>

/** Leans the group under the mouse towards it. */
function lean(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  const card = (event.target as Element).closest<HTMLElement>('.cluster')
  if (!card) return
  const box = card.getBoundingClientRect()
  card.style.setProperty('--ry', `${((event.clientX - box.left) / box.width - .5) * 5}deg`)
  card.style.setProperty('--rx', `${(.5 - (event.clientY - box.top) / box.height) * 5}deg`)
}

export default function Clusters({ api }: { api: string }) {
  const [stock, setStock] = useState<Stock | null>(null)
  useEffect(() => {
    // Reads saved products only; it never starts a search.
    Promise.all(CATEGORIES.map(async ({ key }): Promise<[string, Pick[]]> => {
      const items = await loadSaved(api, key)
      return [key, shuffle(items.filter(i => i.image_url && i.indicative_price_paise).map(i => ({ ...i, from: key })))]
    })).then(rows => setStock(Object.fromEntries(rows)))
  }, [api])
  if (!stock) return <div className="clusters" aria-hidden="true">{Array.from({ length: 4 }, (_, i) => <div className="cluster waiting" key={i} />)}</div>

  const every = CATEGORIES.map(c => c.key)
  const of = (key: string, title: string, wide?: boolean) => <Cluster title={title} items={stock[key] ?? []} all={key} wide={wide} />
  return <div onPointerMove={lean}>
    <div className="clusters">
      <Cluster title="Gifts under ₹1,000" items={mixed(stock, ['headphones', 'watch', 'backpack', 'speaker', 'mouse'], 4, 1000)} />
      {of('headphones', 'Headphones')}{of('phone', 'Phones')}{of('watch', 'Watches')}
    </div>
    <Strip title="Small surprises under ₹2,000" items={mixed(stock, ['speaker', 'power bank', 'shoes', 'watch', 'mouse', 'keyboard', 'backpack', 'headphones'], 24, 2000)} />
    <Vista view="cabin" />
    <div className="clusters">
      {of('laptop', 'Laptops', true)}{of('speaker', 'Speakers for the party')}{of('shoes', 'Shoes')}
      {of('tablet', 'Tablets')}{of('backpack', 'Backpacks')}{of('power bank', 'Power banks')}
      <Cluster title="Gifts under ₹5,000" items={mixed(stock, ['watch', 'headphones', 'shoes', 'speaker', 'keyboard'], 4, 5000, 2000)} />
    </div>
    <Strip title="Start 2027 with something new" items={mixed(stock, every, 24, 10_000_000, 5000)} />
    <Vista view="baubles" />
    <div className="clusters">{of('mouse', 'Mice')}{of('keyboard', 'Keyboards')}{of('monitor', 'Monitors', true)}</div>
    <Vista view="home">See you in 2027.</Vista>
  </div>
}
