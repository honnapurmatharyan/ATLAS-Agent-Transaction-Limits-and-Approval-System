// The living winter backdrop. The pictures are drawn in advance (frontend/backdrop); here their candle, windows and fairy
// lights flicker, the view drifts a little, and snow falls. Scrolling the home page moves between three places.
const files = import.meta.glob<string>('./backdrop/*.webp', { eager: true, query: '?url', import: 'default' })
const file = (name: string) => files[`./backdrop/${name}.webp`]

/** login: beside the form. home: the opening of the home page. page: a dim backdrop. about: the cabin. */
export type SceneMode = 'login' | 'home' | 'page' | 'about'
type Place = 'lantern' | 'valley' | 'baubles'
const PLACE_OF: Record<string, Place> = { home: 'lantern', cabin: 'valley', baubles: 'baubles' }
type Picture = { base: WebGLTexture; light: WebGLTexture; mask: WebGLTexture; w: number; h: number }

const FULL = '#version 300 es\nout vec2 at; void main(){ vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; at = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0., 1.); }'
const PICTURE = `#version 300 es
precision highp float; in vec2 at; out vec4 color;
uniform sampler2D base, light, mask; uniform vec4 frame; uniform vec3 flicker; uniform float alpha;
void main(){
  vec2 u = (at - .5) * frame.xy + frame.zw;
  vec3 cold = texture(base, u).rgb, warm = texture(light, u).rgb * dot(texture(mask, u).rgb, flicker);
  color = vec4(1. - (1. - cold) * (1. - min(warm, 1.)), alpha);
}`
// Most flakes are small and sharp. A few are close to the lens, so large, soft and faint.
const FLAKES = `#version 300 es
uniform float time, scale; uniform vec2 drift; in vec4 r; out float soft, bright;
void main(){
  float close = step(.955, r.z), near = mix(r.z, 1., close), fall = mix(.022, .06, near) * (.8 + r.w * .4) * (1. + close * .9);
  float y = fract(r.y + time * fall), x = fract(r.x + time * .011 * (.4 + near) + sin(time * (.25 + r.w * .5) + r.y * 40.) * .008 + drift.x * near * .02);
  gl_Position = vec4(x * 2.1 - 1.05, 1.08 - y * 2.16, 0., 1.);
  gl_PointSize = scale * mix(mix(1.6, 4.6, r.z * r.z), 14. + r.w * 22., close);
  soft = close; bright = mix(mix(.25, .8, r.z), .085, close);
}`
const FLAKE = `#version 300 es
precision mediump float; in float soft, bright; out vec4 color;
void main(){ float d = length(gl_PointCoord - .5) * 2.; color = vec4(1., .985, .96, bright * smoothstep(1., mix(.1, .72, soft), d)); }`

export function startScene(canvas: HTMLCanvasElement, still: boolean) {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' })
  if (!context) throw new Error('no WebGL')
  const gl = context
  const program = (vertex: string, fragment: string) => {
    const p = gl.createProgram()
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(p, s) }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('backdrop shader')
    return (name: string) => name ? gl.getUniformLocation(p, name) : (gl.useProgram(p), null)
  }
  const picture = program(FULL, PICTURE), flakes = program(FLAKES, FLAKE)
  picture(''); ['base', 'light', 'mask'].forEach((name, i) => gl.uniform1i(picture(name), i))
  const COUNT = 420, seeds = new Float32Array(COUNT * 4).map(() => Math.random())
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

  // ---- Pictures, loaded when first needed and then kept
  const pictures = new Map<string, Picture | 'loading'>()
  let stopped = false, onReady: () => void = () => undefined
  const key = (place: Place) => `${place}-${canvas.width / canvas.height < .9 ? 'tall' : 'wide'}`
  const ready = (place: Place) => { const p = pictures.get(key(place)); return p === 'loading' ? undefined : p }
  async function load(name: string) {
    if (pictures.has(name)) return
    pictures.set(name, 'loading')
    try {
      const [base, light, mask] = await Promise.all(['base', 'light', 'mask'].map(async part => createImageBitmap(await (await fetch(file(`${name}-${part}`))).blob())))
      if (stopped) return
      const texture = (image: ImageBitmap) => {
        const t = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image)
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
        image.close(); return t
      }
      const w = base.width, h = base.height
      pictures.set(name, { base: texture(base), light: texture(light), mask: texture(mask), w, h })
      draw(); onReady()
    } catch { pictures.delete(name) }
  }

  // ---- Which place is shown, and how dim it is behind the products
  let mode: SceneMode = 'login', place: Place = 'lantern', before: Place | null = null, fade = 1, shown = '', time = 20
  const vistas = document.getElementsByClassName('vista') as HTMLCollectionOf<HTMLElement>, root = document.documentElement
  function follow(passed: number) {
    let next: Place = mode === 'about' ? 'valley' : 'lantern', light = 1, shade = 1
    if (mode === 'home') {
      const h = window.innerHeight
      let near = 1 - Math.min(1, window.scrollY / (h * .8))
      shade = near
      for (const el of vistas) {
        const box = el.getBoundingClientRect(), n = 1 - Math.min(1, Math.abs(box.top + box.height / 2 - h / 2) / (h * .8))
        if (n > near) { near = n; next = PLACE_OF[el.dataset.view!]; shade = el.textContent ? .8 : 0 }
      }
      if (near === 0) next = place
      const t = Math.min(1, Math.max(0, (near - .08) / .42)); light = .4 + .6 * t * t * (3 - 2 * t)
    }
    if (next !== place && fade >= 1) { before = place; place = next; fade = still ? 1 : 0; void load(key(place)) }
    if (ready(place)) fade = Math.min(1, fade + passed * 1.6)
    if (fade >= 1) before = null
    const look = `${(1 - light).toFixed(2)} ${shade.toFixed(2)}`
    if (look !== shown) { shown = look; const [dim, dark] = look.split(' '); root.style.setProperty('--dim', dim); root.style.setProperty('--shade', dark) }
  }

  // ---- Drawing
  let mouseX = 0, mouseY = 0, lookX = 0, lookY = 0
  const onMove = (e: PointerEvent) => { if (e.pointerType === 'mouse') { mouseX = e.clientX / window.innerWidth - .5; mouseY = e.clientY / window.innerHeight - .5 } }
  const wave = (a: number) => Math.sin(a) * .5 + Math.sin(a * 2.3 + 1.7) * .3 + Math.sin(a * 5.1 + .6) * .2
  function paint(which: Place, alpha: number) {
    const p = ready(which)
    if (!p) return
    const screen = canvas.width / canvas.height, image = p.w / p.h, zoom = 1.045 + Math.sin(time * .07) * .008
    // Fill the screen, then keep the subject clear of the text and panels.
    const sx = Math.min(1, screen / image) / zoom, sy = Math.min(1, image / screen) / zoom
    const place = (want: number, size: number) => Math.min(1 - size / 2, Math.max(size / 2, want))
    const x = place((screen < image * .9 && image > 1 ? .62 : .5) + lookX * .02, sx), y = place((mode === 'home' && which === 'lantern' ? image > 1 ? .56 : .66 : .5) + lookY * .014, sy)
    picture('')
    gl.uniform4f(picture('frame'), sx, sy, x, y); gl.uniform1f(picture('alpha'), alpha)
    if (still) gl.uniform3f(picture('flicker'), 1, 1, 1)
    else gl.uniform3f(picture('flicker'), which === 'lantern' ? .95 + wave(time * 3.1) * .1 : 1 + wave(time * .8) * .025, .9 + wave(time * .55) * .16, .9 + wave(time * .47 + 3) * .16)
    ;[p.base, p.light, p.mask].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t) })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  function draw() {
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(.043, .039, .039, 1); gl.clear(gl.COLOR_BUFFER_BIT)
    if (before) paint(before, 1)
    paint(place, before ? fade : 1)
    flakes(''); gl.uniform1f(flakes('time'), time); gl.uniform1f(flakes('scale'), canvas.height / 900); gl.uniform2f(flakes('drift'), -lookX, 0)
    gl.drawArrays(gl.POINTS, 0, COUNT)
  }
  function resize() {
    const w = window.innerWidth, h = window.innerHeight, ratio = Math.min(window.devicePixelRatio, 1.5, Math.max(.75, Math.sqrt(2_400_000 / (w * h))))
    canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio)
    void load(key(place)); draw()
  }

  let frame = 0, last = performance.now()
  function tick(at: number) {
    frame = requestAnimationFrame(tick)
    if (document.hidden || (mode === 'page' && at - last < 30)) return
    const passed = Math.min(.1, (at - last) / 1000)
    last = at; time += passed; follow(passed)
    lookX += (mouseX - lookX) * Math.min(1, passed * 1.6); lookY += (mouseY - lookY) * Math.min(1, passed * 1.6)
    draw()
  }
  const onScroll = () => { follow(1); draw() }
  resize(); follow(1)
  window.addEventListener('resize', resize); window.addEventListener('pointermove', onMove, { passive: true })
  if (still) window.addEventListener('scroll', onScroll, { passive: true })
  else frame = requestAnimationFrame(tick)
  // Fetch the other places once this one is there, so that reaching them by scrolling never waits.
  onReady = () => { const next = (['lantern', 'valley', 'baubles'] as const).find(p => !pictures.has(key(p))); if (next) window.setTimeout(() => { if (!stopped) void load(key(next)) }, 600) }

  return {
    setMode(next: SceneMode) { if (next === mode) return; mode = next; follow(0); draw() },
    /** Time to draw one frame, for checking speed. */
    measure() { const px = new Uint8Array(4), start = performance.now(); for (let i = 0; i < 20; i++) { draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px) } return { ms: (performance.now() - start) / 20, w: canvas.width, h: canvas.height, pictures: [...pictures.keys()] } },
    stop() { stopped = true; cancelAnimationFrame(frame); window.removeEventListener('resize', resize); window.removeEventListener('pointermove', onMove); window.removeEventListener('scroll', onScroll) },
  }
}