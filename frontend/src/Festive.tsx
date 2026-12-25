// The Christmas and New Year backdrop. One 3D scene sits behind every page, seen from a different place on each.
import { useEffect, useRef } from 'react'
import type { SceneMode } from './scene3d'

let mode: SceneMode = 'login'
let apply: (mode: SceneMode) => void = () => undefined

/** login: the full scene beside the form. home: the opening of the home page. page: a dim backdrop.
 *  about: the log cabin. */
export function setScene(next: SceneMode) {
  mode = next
  document.documentElement.dataset.scene = next
  apply(next)
  // The view jumps to its new place behind a short fade.
  document.querySelector('.scene canvas.ready')?.animate?.([{ opacity: .15 }, { opacity: 1 }], 700)
}

export function Backdrop() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let scene: { setMode(mode: SceneMode): void; stop(): void } | undefined, stopped = false
    setScene(mode)
    // Loaded separately, so the page itself never waits for it. Without WebGL the painted sky in the CSS stays.
    import('./scene3d').then(({ makeOrnaments, startScene }) => {
      if (stopped || !canvas.current) return
      scene = startScene(canvas.current, window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      apply = scene.setMode; apply(mode)
      canvas.current.classList.add('ready')
      window.setTimeout(makeOrnaments, 400)
      if (import.meta.env.MODE === 'test') Object.assign(window, { sceneTest: scene }) // left out of the real build
    }).catch(() => undefined)
    return () => { stopped = true; apply = () => undefined; scene?.stop() }
  }, [])
  return <><div className="scene" aria-hidden="true"><canvas ref={canvas} /></div><div className="snowfall" aria-hidden="true"><i /><i /></div></>
}
