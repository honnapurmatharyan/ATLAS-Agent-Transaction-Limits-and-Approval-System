// The category menu: a small glass pill that stays on screen and opens into a shelf of snow globes,
// one for each category, beside a product from the category being looked at.
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from 'react'
import { type BrowseItem, CATEGORIES, hashFor, largePhoto, loadSaved, productHash, tidy } from './Browse'

function untilNewYear(): string {
  const today = new Date(), year = today.getFullYear()
  if (today.getMonth() === 0) return `Happy ${year}`
  const days = Math.round((new Date(year + 1, 0, 1).getTime() - new Date(year, today.getMonth(), today.getDate()).getTime()) / 86_400_000)
  return days > 31 ? '' : days === 1 ? `1 day to ${year + 1}` : `${days} days to ${year + 1}`
}

const HOME = 'M4 11l8-7 8 7v9h-5v-6H9v6H4z'
const Glyph = ({ path }: { path: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>

type Shelf = { item: BrowseItem; count: number }
// These stores photograph products on plain white, which sits cleanly inside a globe.
const CLEAN = ['Flipkart', 'Tata CLiQ', 'Reliance Digital']
// Where the first of them has a styled or all-white photo, start further down the list.
const START: Record<string, number> = { watch: 3, 'power bank': 12, backpack: 1 }

export default function Island({ api, active, home, label }: { api: string; active: string | null; home: boolean; label: string }) {
  const [open, setOpen] = useState(false)
  const [shelves, setShelves] = useState<Record<string, Shelf>>({})
  const [look, setLook] = useState(0)
  const nav = useRef<HTMLElement>(null)
  const leaving = useRef(0)
  const hovered = useRef(false)
  const chosen = useRef(false) // the person is pointing at a globe, so stop moving on by itself
  const here = CATEGORIES.find(c => c.key === active)
  const countdown = untilNewYear()

  useEffect(() => {
    let gone = false
    CATEGORIES.forEach(({ key }) => loadSaved(api, key).then(items => {
      const good = items.filter(i => i.image_url && i.indicative_price_paise)
      const clean = good.filter(i => CLEAN.includes(i.seller)), item = clean[START[key] ?? 0] ?? clean[0] ?? good[0]
      if (item && !gone) setShelves(before => ({ ...before, [key]: { item, count: items.length } }))
    }))
    return () => { gone = true }
  }, [api])
  useEffect(() => {
    if (!open) return
    chosen.current = false
    const outside = (e: Event) => { if (!nav.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); nav.current?.querySelector('button')?.focus() } }
    const turn = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : window.setInterval(() => { if (!chosen.current) setLook(l => (l + 1) % CATEGORIES.length) }, 2200)
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside); document.addEventListener('keydown', key)
    return () => { window.clearInterval(turn); document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); document.removeEventListener('keydown', key) }
  }, [open])
  useEffect(() => () => window.clearTimeout(leaving.current), [])

  // Hover opens it with a mouse. Touch and keyboard use the button.
  function hover(event: PointerEvent, inside: boolean) {
    if (event.pointerType !== 'mouse') return
    window.clearTimeout(leaving.current); hovered.current = inside
    if (inside) setOpen(true)
    else { chosen.current = false; leaving.current = window.setTimeout(() => setOpen(false), 180) }
  }
  // Light on the glass follows the mouse, and the glass leans towards it.
  function shine(event: PointerEvent) {
    const el = nav.current
    if (event.pointerType !== 'mouse' || !el) return
    const box = el.getBoundingClientRect(), x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height
    el.style.setProperty('--mx', `${x * 100}%`); el.style.setProperty('--my', `${y * 100}%`)
    el.style.setProperty('--tilt-y', `${(x - .5) * 5}deg`); el.style.setProperty('--tilt-x', `${(.5 - y) * 5}deg`)
  }
  const at = (n: number) => { chosen.current = true; setLook(n) }

  const now = CATEGORIES[look], shelf = shelves[now.key]
  return <div className="island-place"><nav ref={nav} className={open ? 'island open' : 'island'} aria-label="Shop by category" onPointerEnter={e => hover(e, true)} onPointerLeave={e => hover(e, false)} onPointerMove={shine}>
    <button type="button" aria-expanded={open} aria-controls="island-menu" onClick={() => setOpen(hovered.current || !open)}>
      <Glyph path={here?.icon ?? HOME} /><b>{here?.label ?? label}</b>{countdown && <span>{countdown}</span>}
    </button>
    <div id="island-menu" className="island-menu" inert={!open} onClick={e => { if ((e.target as Element).closest('a')) setOpen(false) }}>
      <div className="globes">{CATEGORIES.map((c, n) => <a key={c.key} className={n === look ? 'globe lit' : 'globe'} href={hashFor(c.key)} style={{ '--n': n } as CSSProperties} aria-current={active === c.key ? 'page' : undefined} onPointerEnter={() => at(n)} onFocus={() => at(n)}>
        <span className="ball">{shelves[c.key] ? <img src={shelves[c.key].item.image_url!} alt="" referrerPolicy="no-referrer" /> : <Glyph path={c.icon} />}<i /></span>{c.label}
      </a>)}</div>
      {shelf && <a className="peek" href={productHash(now.key, shelf.item.item_id)} key={now.key}>
        <span className="peek-photo"><img src={largePhoto(shelf.item.image_url!)} alt="" referrerPolicy="no-referrer" /></span>
        <span>{tidy(shelf.item.name)}</span><b>₹{Math.round(shelf.item.indicative_price_paise! / 100).toLocaleString('en-IN')}</b><small>{shelf.count} {now.label.toLowerCase()}</small>
      </a>}
      <div className="island-links"><a href="#/" aria-current={home ? 'page' : undefined}>Home</a><a href="#/about">About ATLAS</a></div>
    </div>
  </nav></div>
}
