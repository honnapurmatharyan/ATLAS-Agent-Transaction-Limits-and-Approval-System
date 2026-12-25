// Movement shared by the pages: things that lean towards the mouse, and amounts that count to their new value.
import { type PointerEvent, useEffect, useRef, useState } from 'react'

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Leans the element towards the mouse and moves the light on it. Spread the result on the element. */
export function leaning(degrees: number) {
  return {
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (event.pointerType !== 'mouse' || calm()) return
      const el = event.currentTarget, box = el.getBoundingClientRect(), x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height
      el.style.setProperty('--ry', `${(x - .5) * 2 * degrees}deg`); el.style.setProperty('--rx', `${(.5 - y) * 2 * degrees}deg`)
      el.style.setProperty('--gx', `${x * 100}%`); el.style.setProperty('--gy', `${y * 100}%`)
    },
    onPointerLeave(event: PointerEvent<HTMLElement>) { for (const name of ['--rx', '--ry', '--gx', '--gy']) event.currentTarget.style.removeProperty(name) },
  }
}

/** The number on its way to a new value. */
export function useCount(value: number): number {
  const [shown, setShown] = useState(value)
  const now = useRef(value)
  useEffect(() => {
    const from = now.current, start = performance.now()
    if (from === value) return
    if (calm()) { now.current = value; setShown(value); return }
    let frame = requestAnimationFrame(function step(at) {
      const t = Math.min(1, Math.max(0, (at - start) / 650)), next = t === 1 ? value : Math.round((from + (value - from) * (1 - (1 - t) ** 3)) / 100) * 100
      now.current = next; setShown(next)
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])
  return shown
}

export const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100)