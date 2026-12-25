// A dropdown in the look of the site, in place of the browser's own. It works with the mouse, touch and keyboard.
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'

type Props = { label: string; value: string; options: [value: string, text: string][]; onChange: (value: string) => void; className?: string }

export default function Select({ label, value, options, onChange, className = '' }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const typed = useRef({ text: '', at: 0 }) // letters typed quickly one after another count as one word
  const chosen = Math.max(0, options.findIndex(([v]) => v === value))

  // The list goes in the browser's top layer, so no panel or window can cut it off.
  useEffect(() => {
    const ul = list.current!, key = button.current!
    if (!open) return
    ul.showPopover()
    const box = key.getBoundingClientRect(), below = window.innerHeight - box.bottom - 20, above = box.top - 20, up = below < Math.min(ul.scrollHeight, 220) && above > below
    ul.style.minWidth = `${box.width}px`; ul.style.maxHeight = `${Math.min(340, up ? above : below)}px`
    ul.style.left = `${Math.max(12, Math.min(box.left, window.innerWidth - ul.offsetWidth - 12))}px`
    ul.style.top = up ? `${box.top - ul.offsetHeight - 8}px` : `${box.bottom + 8}px`
    const close = (e: Event) => { if (!ul.contains(e.target as Node) && !key.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', close, true); window.addEventListener('scroll', close, true); window.addEventListener('resize', close)
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); if (ul.isConnected) ul.hidePopover() }
  }, [open])
  useEffect(() => { if (open) list.current?.children[at]?.scrollIntoView({ block: 'nearest' }) }, [open, at])

  function show() { button.current?.focus(); typed.current.text = ''; setAt(chosen); setOpen(true) } // some browsers do not focus a clicked button
  function find(key: string) {
    const now = Date.now(), before = now - typed.current.at < 900 ? typed.current.text : '', text = before + key.toLowerCase()
    typed.current = { text, at: now }
    const same = [...text].every(c => c === text[0]), word = same ? text[0] : text, from = same ? at + 1 : at // the same letter again goes to the next match
    for (let n = 0; n < options.length; n++) { const i = (from + n) % options.length; if (options[i][1].toLowerCase().startsWith(word)) return i }
    return -1
  }
  function pick(n: number) { setOpen(false); button.current?.focus(); if (options[n][0] !== value) onChange(options[n][0]) }
  function press(event: KeyboardEvent) {
    const { key } = event, last = options.length - 1
    if (!open) { if (key === 'ArrowDown' || key === 'ArrowUp') { event.preventDefault(); show() } return }
    if (key === 'Tab') { setOpen(false); return }
    const typing = typed.current.text && Date.now() - typed.current.at < 900
    const letter = key.length === 1 && (key !== ' ' || typing) && !event.ctrlKey && !event.metaKey && !event.altKey ? find(key) : -1
    const next = key === 'ArrowDown' ? Math.min(last, at + 1) : key === 'ArrowUp' ? Math.max(0, at - 1) : key === 'Home' ? 0 : key === 'End' ? last : letter
    if (next >= 0) { event.preventDefault(); setAt(next) }
    else if (key === 'Enter' || key === ' ') { event.preventDefault(); pick(at) }
    else if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false) }
  }

  return <div className={`select ${className}`}>
    <span id={`${id}l`}>{label}</span>
    <button ref={button} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}o`} aria-labelledby={`${id}l ${id}v`} aria-activedescendant={open ? `${id}${at}` : undefined} onClick={() => open ? setOpen(false) : show()} onKeyDown={press}>
      <span id={`${id}v`}>{options.find(([v]) => v === value)?.[1] ?? 'Choose'}</span><svg viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" /></svg>
    </button>
    <ul ref={list} id={`${id}o`} className="select-list" role="listbox" aria-labelledby={`${id}l`} popover="manual">
      {options.map(([v, text], n) => <li key={v} id={`${id}${n}`} role="option" aria-selected={v === value} className={n === at ? 'at' : undefined} onPointerMove={() => setAt(n)} onClick={() => pick(n)}>{text}</li>)}
    </ul>
  </div>
}