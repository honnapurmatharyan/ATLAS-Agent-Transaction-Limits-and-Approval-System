// The winter backdrop behind every page (scene.ts), and the light that follows the mouse across buttons.
import { useEffect, useRef } from 'react'
import { type SceneMode, startScene } from './scene'

let mode: SceneMode = 'login'
let apply: (mode: SceneMode) => void = () => undefined

export function setScene(next: SceneMode) {
  mode = next
  document.documentElement.dataset.scene = next
  apply(next)
}

/** Tells the button under the mouse where the light falls on it (--lx, --ly in keys.css). */
function shine(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  const key = (event.target as Element).closest?.<HTMLElement>('button,.button,.see')
  if (!key) return
  const box = key.getBoundingClientRect()
  key.style.setProperty('--lx', `${event.clientX - box.left}px`); key.style.setProperty('--ly', `${event.clientY - box.top}px`)
}

export function Backdrop() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let scene: ReturnType<typeof startScene> | undefined
    setScene(mode)
    document.addEventListener('pointermove', shine, { passive: true })
    // A phone may take the graphics away while another app is open. The scene starts again when they are back.
    const lost = (e: Event) => { e.preventDefault(); apply = () => undefined; scene?.stop(); scene = undefined }
    const start = () => { try {
      scene = startScene(canvas.current!, window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      apply = scene.setMode; apply(mode)
      if (import.meta.env.MODE === 'test') Object.assign(window, { sceneTest: scene }) // left out of the real build
    } catch { canvas.current?.remove() } } // without WebGL the plain dark sky in the CSS stays
    const el = canvas.current!
    el.addEventListener('webglcontextlost', lost); el.addEventListener('webglcontextrestored', start)
    start()
    return () => { el.removeEventListener('webglcontextlost', lost); el.removeEventListener('webglcontextrestored', start); document.removeEventListener('pointermove', shine); apply = () => undefined; scene?.stop() }
  }, [])
  return <div className="scene" aria-hidden="true"><canvas ref={canvas} /></div>
}