// The living winter backdrop. The pictures are drawn in advance (frontend/backdrop); here their candle, windows and fairy
// lights flicker, the view drifts a little, snow falls, and fireworks go up behind the cabin. Scrolling the home page moves between three places.
const files = import.meta.glob<string>('./backdrop/*.webp', { eager: true, query: '?url', import: 'default' })
const file = (name: string) => files[`./backdrop/${name}.webp`]

/** login: beside the form. home: the opening of the home page. page: a dim backdrop. about: the cabin. track: the cabin, dimmed. */
export type SceneMode = 'login' | 'home' | 'page' | 'about' | 'track'
type Place = 'lantern' | 'eve' | 'valley' | 'baubles'
const PLACE_OF: Record<string, Place> = { home: 'lantern', cabin: 'valley', baubles: 'baubles' }
type Picture = { base: WebGLTexture; light: WebGLTexture; mask: WebGLTexture; sky?: WebGLTexture; w: number; h: number }

const FULL = '#version 300 es\nout vec2 at; void main(){ vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; at = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0., 1.); }'
const PICTURE = `#version 300 es
precision highp float; in vec2 at; out vec4 color;
uniform sampler2D base, light, mask; uniform vec4 frame; uniform vec3 flicker; uniform float alpha; uniform vec3 flash;
void main(){
  vec2 u = (at - .5) * frame.xy + frame.zw;
  vec3 cold = texture(base, u).rgb * (1. + flash), warm = texture(light, u).rgb * dot(texture(mask, u).rgb, flicker);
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

// Fireworks: sparks fly out fast, slow down in the air, sink and burn away. Each drags a tail of its earlier places.
const SPARKS = 170, TAIL = 14
const FIREWORK = `#version 300 es
uniform vec4 burst; uniform vec3 tint; uniform float age, scale, aspect; out vec4 glow; out vec3 where;
float h(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  if (gl_VertexID == ${SPARKS * TAIL}) { // the smoke and haze around the burst, lit up by it
    gl_Position = vec4(burst.xy, 0., 1.); gl_PointSize = scale * 1500. * burst.z; glow = vec4(tint, .2 * exp(-age * 2.4)); where = vec3(burst.xy * .5 + .5, 1.); return;
  }
  float id = float(gl_VertexID), spark = floor(id / ${TAIL}.), k = mod(id, ${TAIL}.) / ${TAIL}., t = age - k * .3, s = burst.w + spark;
  float up = h(s) * 2. - 1., turn = h(s + 7.1) * 6.2832, life = 1.7 + h(s + 3.3) * 1.1;
  vec3 way = vec3(sqrt(1. - up * up) * vec2(cos(turn), sin(turn)), up) * (.86 + h(s + 5.7) * .2);
  float out_ = (1. - exp(-2.6 * max(t, 0.))) * burst.z;
  vec2 p = burst.xy + vec2(way.x / aspect, way.y) * out_ + vec2(.006 / aspect * t * t, -.03 * t * t);
  float left = clamp(1. - age / life, 0., 1.), blink = age > .9 ? .45 + .55 * step(.4, h(s + floor(age * 22.))) : 1.;
  gl_Position = vec4(p, 0., 1.); gl_PointSize = scale * (k == 0. ? 4.2 : mix(3.3, 1.4, k)); where = vec3(p * .5 + .5, 0.);
  vec3 c = mix(tint, vec3(1., .95, .85), clamp(1. - age * 1.6, 0., 1.) + (k == 0. ? .35 : 0.));
  glow = vec4(c, t < 0. ? 0. : pow(left, 1.4) * blink * (k == 0. ? 1. : (.75 * (1. - k) * (1. - k))));
}`
const SPARK = `#version 300 es
precision highp float; in vec4 glow; in vec3 where; out vec4 color; uniform sampler2D sky; uniform vec4 frame; uniform vec2 screen;
void main(){
  float d = length(gl_PointCoord - .5) * 2., haze = where.z; vec2 at = gl_FragCoord.xy / screen; at.y = 1. - at.y;
  float open = texture(sky, (at - .5) * frame.xy + frame.zw).r; // trees and the cabin stand in front
  color = vec4(glow.rgb, glow.a * open * mix(smoothstep(1., .3, d), pow(max(0., 1. - d), 2.), haze));
}`
// Where in the sky (across and up, from -1 to 1), how large, when in the cycle, and the colour.
const SHOW = [[.16, .42, .36, 0, 1, .7, .32], [.46, .5, .28, 1.3, 1, .87, .62], [-.3, .48, .28, 2.5, .95, .3, .3], [.2, .44, .38, 5.2, 1, .76, .4], [-.24, .42, .3, 5.8, 1, .5, .36], [.5, .44, .26, 7.4, 1, .9, .7]], CYCLE = 10.5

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
  const picture = program(FULL, PICTURE), flakes = program(FLAKES, FLAKE), sparks = program(FIREWORK, SPARK)
  picture(''); ['base', 'light', 'mask'].forEach((name, i) => gl.uniform1i(picture(name), i))
  const COUNT = 420, seeds = new Float32Array(COUNT * 4).map(() => Math.random())
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

  // ---- Pictures, loaded when first needed and then kept
  const pictures = new Map<string, Picture | 'loading'>()
  let stopped = false, onReady: () => void = () => undefined
  const key = (place: Place) => canvas.width / canvas.height < (place === 'eve' ? .68 : .9) ? `${place === 'lantern' ? 'eve' : place}-tall` : `${place}-wide` // on a phone the form covers the lower half, so the numbers stand higher
  const ready = (place: Place) => { const p = pictures.get(key(place)); return p === 'loading' ? undefined : p }
  async function load(name: string) {
    if (pictures.has(name)) return
    pictures.set(name, 'loading')
    try {
      const [base, light, mask, sky] = await Promise.all(['base', 'light', 'mask', 'sky'].filter(part => file(`${name}-${part}`)).map(async part => createImageBitmap(await (await fetch(file(`${name}-${part}`))).blob())))
      if (stopped) return
      const texture = (image: ImageBitmap) => {
        const t = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image)
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
        image.close(); return t
      }
      const w = base.width, h = base.height
      pictures.set(name, { base: texture(base), light: texture(light), mask: texture(mask), sky: sky && texture(sky), w, h })
      draw(); onReady()
    } catch { pictures.delete(name) }
  }

  // ---- Which place is shown, and how dim it is behind the products
  let mode: SceneMode = 'login', place: Place = 'lantern', before: Place | null = null, fade = 1, shown = '', time = 20
  const vistas = document.getElementsByClassName('vista') as HTMLCollectionOf<HTMLElement>, root = document.documentElement
  function follow(passed: number) {
    let next: Place = mode === 'about' || mode === 'track' ? 'valley' : mode === 'home' ? 'eve' : 'lantern', light = 1, shade = 1
    if (mode === 'home') {
      const h = window.innerHeight
      let near = 1 - Math.min(1, window.scrollY / (h * .8))
      shade = near // keeps the bar at the top readable over the lights
      for (const el of vistas) {
        const box = el.getBoundingClientRect(), n = 1 - Math.min(1, Math.abs(box.top + box.height / 2 - h / 2) / (h * .8))
        if (n > near) { near = n; next = PLACE_OF[el.dataset.view!]; shade = 0 }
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
    const x = place((image > 1 && which !== 'valley' && which !== 'baubles' ? which === 'eve' && screen < .9 ? .565 : mode === 'login' && which === 'lantern' && screen > 1.1 ? .44 : .62 : image > 1 && screen < image * .9 ? .62 : .5) + lookX * .02, sx), y = place((which === 'eve' ? 0 : .5) + lookY * .014, sy)
    picture(''); gl.uniform3fv(picture('flash'), which === 'valley' ? flash : [0, 0, 0])
    if (which === 'valley') view = [sx, sy, x, y]
    gl.uniform4f(picture('frame'), sx, sy, x, y); gl.uniform1f(picture('alpha'), alpha)
    if (still) gl.uniform3f(picture('flicker'), 1, 1, 1)
    else gl.uniform3f(picture('flicker'), which === 'lantern' || which === 'eve' ? .95 + wave(time * 3.1) * .1 : 1 + wave(time * .8) * .025, .9 + wave(time * .55) * .16, .9 + wave(time * .47 + 3) * .16)
    ;[p.base, p.light, p.mask].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t) })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  // Each burst lights up the snow a little for a moment.
  const flash = [0, 0, 0]
  let view = [1, 1, .5, .5]
  function fireworks(alpha: number) {
    flash.fill(0)
    const sky = ready('valley')?.sky
    if (mode !== 'home' || alpha <= 0 || !sky) return () => undefined
    const up = SHOW.map(b => ({ b, age: ((still ? 6.4 : time) - b[3] + CYCLE) % CYCLE })).filter(({ age }) => age < 2.8)
    for (const { b, age } of up) for (let i = 0; i < 3; i++) flash[i] += b[4 + i] * Math.exp(-age * 3) * .5 * alpha
    return () => {
      sparks(''); gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      gl.uniform1f(sparks('scale'), canvas.height / 900); gl.uniform1f(sparks('aspect'), canvas.width / canvas.height)
      gl.uniform1i(sparks('sky'), 3); gl.uniform4f(sparks('frame'), view[0], view[1], view[2], view[3]); gl.uniform2f(sparks('screen'), canvas.width, canvas.height); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, sky)
      const narrow = canvas.width < canvas.height
      up.forEach(({ b, age }) => {
        gl.uniform4f(sparks('burst'), narrow ? (b[0] - .2) * 1.3 : b[0], narrow ? b[1] - .25 : b[1], b[2] * (narrow ? .7 : 1), b[3] * 91 + 3); gl.uniform3f(sparks('tint'), b[4] * alpha, b[5] * alpha, b[6] * alpha); gl.uniform1f(sparks('age'), age)
        gl.drawArrays(gl.POINTS, 0, SPARKS * TAIL + 1)
      })
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    }
  }
  function draw() {
    const shownValley = place === 'valley' ? (before ? fade : 1) : before === 'valley' ? 1 - fade : 0, burst = fireworks(shownValley)
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(.043, .039, .039, 1); gl.clear(gl.COLOR_BUFFER_BIT)
    if (before) paint(before, 1)
    paint(place, before ? fade : 1)
    burst()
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
    if (document.hidden || ((mode === 'page' || mode === 'track') && at - last < 30)) return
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
  onReady = () => { const next = (['eve', 'valley', 'baubles', 'lantern'] as const).find(p => !pictures.has(key(p))); if (next) window.setTimeout(() => { if (!stopped) void load(key(next)) }, 600) }

  return {
    setMode(next: SceneMode) { if (next === mode) return; mode = next; follow(0); draw() },
    /** Time to draw one frame, for checking speed. */
    measure() { const px = new Uint8Array(4), start = performance.now(); for (let i = 0; i < 20; i++) { draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px) } return { ms: (performance.now() - start) / 20, w: canvas.width, h: canvas.height, pictures: [...pictures.keys()] } },
    stop() { stopped = true; cancelAnimationFrame(frame); window.removeEventListener('resize', resize); window.removeEventListener('pointermove', onMove); window.removeEventListener('scroll', onScroll) },
  }
}