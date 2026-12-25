// The category menu: a small glass pill that stays at the top of every page and opens into all categories.
import { type PointerEvent, useEffect, useRef, useState } from 'react'
import { CATEGORIES, hashFor } from './Browse'

function untilNewYear(): string {
  const today = new Date(), year = today.getFullYear()
  if (today.getMonth() === 0) return `Happy ${year}`
  const days = Math.round((new Date(year + 1, 0, 1).getTime() - new Date(year, today.getMonth(), today.getDate()).getTime()) / 86_400_000)
  return days > 31 ? '' : days === 1 ? `1 day to ${year + 1}` : `${days} days to ${year + 1}`
}

const HOME = 'M4 11l8-7 8 7v9h-5v-6H9v6H4z'
const Glyph = ({ path }: { path: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>

export default function Island({ active, home }: { active: string | null; home: boolean }) {
  const [open, setOpen] = useState(false)
  const nav = useRef<HTMLElement>(null)
  const leaving = useRef(0)
  const hovered = useRef(false)
  const here = CATEGORIES.find(c => c.key === active)
  const countdown = untilNewYear()

  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => { if (!nav.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); nav.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); document.removeEventListener('keydown', key) }
  }, [open])
  useEffect(() => () => window.clearTimeout(leaving.current), [])

  // Hover opens it with a mouse. Touch and keyboard use the button.
  function hover(event: PointerEvent, inside: boolean) {
    if (event.pointerType !== 'mouse') return
    window.clearTimeout(leaving.current); hovered.current = inside
    if (inside) setOpen(true)
    else leaving.current = window.setTimeout(() => setOpen(false), 180)
  }

  return <div className="island-place"><nav ref={nav} className={open ? 'island open' : 'island'} aria-label="Shop by category" onPointerEnter={e => hover(e, true)} onPointerLeave={e => hover(e, false)}>
    <button type="button" aria-expanded={open} aria-controls="island-menu" onClick={() => setOpen(hovered.current || !open)}>
      <Glyph path={here?.icon ?? HOME} /><b>{here?.label ?? (home ? 'Shop' : 'Menu')}</b>{countdown && <span>{countdown}</span>}
    </button>
    <div id="island-menu" className="island-menu" inert={!open} onClick={e => { if ((e.target as Element).closest('a')) setOpen(false) }}>
      <a href="#/" aria-current={home ? 'page' : undefined}><Glyph path={HOME} />Home</a>
      {CATEGORIES.map(c => <a key={c.key} href={hashFor(c.key)} aria-current={active === c.key ? 'page' : undefined}><Glyph path={c.icon} />{c.label}</a>)}
    </div>
  </nav></div>
}
