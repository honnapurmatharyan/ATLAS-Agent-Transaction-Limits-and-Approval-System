// The category menu: a small glass pill that stays on screen and opens into twelve glass dials,
// one for each category.
import { type CSSProperties, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CATEGORIES, hashFor, loadSaved } from './Browse'

function untilNewYear(): string {
  const today = new Date(), year = today.getFullYear()
  if (today.getMonth() === 0) return `Happy ${year}`
  const days = Math.round((new Date(year + 1, 0, 1).getTime() - new Date(year, today.getMonth(), today.getDate()).getTime()) / 86_400_000)
  return days > 31 ? '' : days === 1 ? `1 day to ${year + 1}` : `${days} days to ${year + 1}`
}

const ALL = 'M4.500 4.500h6v6h-6zM13.500 4.500h6v6h-6zM4.500 13.500h6v6h-6zM13.500 13.500h6v6h-6z'
const Glyph = ({ path }: { path: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>

// These stores photograph products on plain white, which sits cleanly under the glass.
const CLEAN = ['Flipkart', 'Tata CLiQ', 'Reliance Digital']
// Where the first of them has a styled or all-white photo, start further down the list.
const START: Record<string, number> = { watch: 3, 'power bank': 12, backpack: 1 }

export default function Island({ api, active, home }: { api: string; active: string | null; home: boolean }) {
  const [open, setOpen] = useState(false)
  const [photos, setPhotos] = useState<Record<string, string>>({})
  const nav = useRef<HTMLElement>(null)
  const leaving = useRef(0)
  const hovered = useRef(false)
  const here = CATEGORIES.find(c => c.key === active)
  const countdown = home && untilNewYear()

  useEffect(() => {
    let gone = false
    CATEGORIES.forEach(({ key }) => loadSaved(api, key).then(items => {
      const good = items.filter(i => i.image_url && i.indicative_price_paise)
      const clean = good.filter(i => CLEAN.includes(i.seller)), item = clean[START[key] ?? 0] ?? clean[0] ?? good[0]
      if (item && !gone) setPhotos(before => ({ ...before, [key]: item.image_url! }))
    }))
    return () => { gone = true }
  }, [api])
  // The open menu is wider than its place in the bar, so move it over where it would leave the screen.
  useLayoutEffect(() => {
    const el = nav.current!, box = el.parentElement!.getBoundingClientRect(), wide = window.innerWidth, half = Math.min(790, wide - 24) / 2, middle = box.left + box.width / 2
    el.style.setProperty('--shift', `${Math.max(half + 12, Math.min(wide - half - 12, middle)) - middle}px`)
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => { if (!nav.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); nav.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside); document.addEventListener('keydown', key)
    const turned = () => setOpen(false) // a phone turned sideways
    window.addEventListener('resize', turned)
    return () => { window.removeEventListener('resize', turned); document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); document.removeEventListener('keydown', key) }
  }, [open])
  useEffect(() => () => window.clearTimeout(leaving.current), [])

  // Hover opens it with a mouse. Touch and keyboard use the button.
  function hover(event: PointerEvent, inside: boolean) {
    if (event.pointerType !== 'mouse') return
    window.clearTimeout(leaving.current); hovered.current = inside
    if (inside) setOpen(true)
    else leaving.current = window.setTimeout(() => setOpen(false), 180)
  }
  // Light on the glass follows the mouse, and the glass leans towards it.
  function shine(event: PointerEvent) {
    const el = nav.current
    if (event.pointerType !== 'mouse' || !el) return
    const box = el.getBoundingClientRect(), x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height
    el.style.setProperty('--mx', `${x * 100}%`); el.style.setProperty('--my', `${y * 100}%`)
    el.style.setProperty('--tilt-y', `${(x - .5) * 5}deg`); el.style.setProperty('--tilt-x', `${(.5 - y) * 5}deg`)
  }
  return <div className="island-place"><nav ref={nav} className={open ? 'island open' : 'island'} aria-label="Shop by category" onPointerEnter={e => hover(e, true)} onPointerLeave={e => hover(e, false)} onPointerMove={shine}>
    <button type="button" aria-expanded={open} aria-controls="island-menu" onClick={() => setOpen(hovered.current || !open)}>
      <Glyph path={here?.icon ?? ALL} /><b>{here?.label ?? 'Categories'}</b>{countdown && <span>{countdown}</span>}
    </button>
    <div id="island-menu" className="island-menu" inert={!open} onClick={e => { if ((e.target as Element).closest('a')) setOpen(false) }}>
      <div className="dials">{CATEGORIES.map((c, n) => <a key={c.key} className="dial" href={hashFor(c.key)} style={{ '--n': n } as CSSProperties} aria-current={active === c.key ? 'page' : undefined}>
        <span className="lens">{photos[c.key] ? <img src={photos[c.key]} alt="" referrerPolicy="no-referrer" /> : <Glyph path={c.icon} />}</span>{c.label}
      </a>)}</div>
      <div className="island-links"><a href="#/" aria-current={home ? 'page' : undefined}>Home</a><a href="#/about">About ATLAS</a></div>
    </div>
  </nav></div>
}
