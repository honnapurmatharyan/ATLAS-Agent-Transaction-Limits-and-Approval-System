// The living winter backdrop. The pictures are drawn in advance (frontend/backdrop); here their candle, windows and fairy
// lights flicker, the view drifts a little, snow falls, and fireworks go up behind the cabin. Scrolling the home page moves between three places.
// The gold year can be played with: light follows the mouse over the metal, a digit that is tapped shakes off its snow,
// and when all four are bare there are fireworks. New snow settles on them afterwards.
const files = import.meta.glob<string>('./backdrop/*.webp', { eager: true, query: '?url', import: 'default' })
const file = (name: string) => files[`./backdrop/${name}.webp`]

/** login: beside the form. home: the opening of the home page. page: a dim backdrop. about: the cabin. track: the cabin, dimmed. */
export type SceneMode = 'login' | 'home' | 'page' | 'about' | 'track'
type Place = 'lantern' | 'eve' | 'valley' | 'baubles'
const PLACE_OF: Record<string, Place> = { home: 'lantern', cabin: 'valley', baubles: 'baubles' }
type Picture = { base: WebGLTexture; light: WebGLTexture; mask: WebGLTexture; sky?: WebGLTexture; year?: [guide: WebGLTexture, bare: WebGLTexture, bareLight: WebGLTexture]; w: number; h: number }
type Box = [left: number, top: number, right: number, bottom: number]
/** Where the four digits stand in a picture, and the part of it that the year pictures cover (left, top, width, height). Printed by the renderer. */
const YEAR: Record<string, { boxes: Box[]; cut: number[] }> = {
  'eve-wide': { boxes: [[.3996, .2347, .4749, .4586], [.4832, .2608, .5678, .483], [.5721, .2649, .6488, .4918], [.6526, .2647, .727, .4818]], cut: [.36927, .19907, .38802, .32778] },
  'eve-tall': { boxes: [[.139, .2813, .3001, .4369], [.321, .2855, .5074, .4414], [.5258, .2904, .6884, .4503], [.7084, .3068, .8647, .4615]], cut: [.05, .24625, .90444, .25063] },
  'lantern-wide': { boxes: [[.3996, .4547, .4749, .6786], [.4832, .4808, .5678, .703], [.5721, .4849, .6488, .7118], [.6526, .4847, .727, .7018]], cut: [.36927, .41944, .38802, .32778] },
}

const FULL = '#version 300 es\nout vec2 at; void main(){ vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; at = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0., 1.); }'
const PICTURE = `#version 300 es
precision highp float; in vec2 at; out vec4 color;
uniform sampler2D base, light, mask; uniform vec4 frame; uniform vec3 flicker; uniform float alpha; uniform vec3 flash;
uniform sampler2D guide, bare, bareLight; uniform bool year; uniform float ratio; uniform vec4 cut, gone, hot, lean; uniform vec3 between, lamp; uniform vec2 stand;
void main(){
  vec2 u = (at - .5) * frame.xy + frame.zw; vec4 digit = vec4(0.); vec3 glow = vec3(0.); float up = 0.;
  if (year) {
    digit = u.x < between.x ? vec4(1,0,0,0) : u.x < between.y ? vec4(0,1,0,0) : u.x < between.z ? vec4(0,0,1,0) : vec4(0,0,0,1);
    up = (stand.y - u.y) / (stand.y - stand.x); // 0 at the foot, 1 at the top: a struck digit rocks on its foot
    u.x -= dot(lean, digit) * clamp(up, 0., 1.) * (1. - smoothstep(1.2, 1.7, up)) * smoothstep(cut.x, cut.x + .03, u.x) * (1. - smoothstep(cut.x + cut.z - .03, cut.x + cut.z, u.x));
  }
  vec3 cold = texture(base, u).rgb, warm = texture(light, u).rgb; vec2 c = (u - cut.xy) / cut.zw;
  if (year && c == clamp(c, 0., 1.)) {
    vec4 g = texture(guide, c); vec2 px = vec2(.006, .012);
    float inside = smoothstep(0., .08, min(min(c.x, 1. - c.x), min(c.y, 1. - c.y))), snow = 0.;
    if (dot(gone, digit) > 0. && up > .55) for (int i = 0; i < 9; i++) { float b = texture(guide, c + (vec2(i % 3, i / 3) - 1.) * px).b; snow = max(snow, smoothstep(.34, .44, b) * (1. - smoothstep(.6, .75, b))); }
    float off = snow * dot(gone, digit) * smoothstep(.55, .68, up); // the snow lies on the upper part only
    cold = mix(cold, texture(bare, c).rgb, off); warm = mix(warm, texture(bareLight, c).rgb, off);
    float gold = smoothstep(.6, .9, g.b), rest = smoothstep(.06, .12, g.b) * (1. - gold) * (1. - off) * inside, heat = dot(hot, digit);
    vec3 n = vec3(g.rg * 2. - 1., 0.); n.z = sqrt(max(0., 1. - dot(n.xy, n.xy))); n = normalize(n);
    vec3 to = vec3((lamp.x - u.x) * ratio, u.y - lamp.y, .075); // the light hangs a little in front of the digits
    float near = lamp.z * .022 / (.022 + dot(to.xy, to.xy)), s = max(0., dot(n, normalize(normalize(to) + vec3(0., 0., 1.))));
    glow = gold * near * vec3(1., .74, .38) * (pow(s, 90.) * .95 + pow(s, 12.) * .3) + rest * near * vec3(1., .78, .5) * max(0., dot(n, normalize(to))) * .2;
    glow += gold * heat * vec3(1., .62, .24) * (.1 + .5 * pow(1. - n.z, 1.5)); warm *= 1. + gold * heat * .8;
  }
  cold *= 1. + flash; warm *= dot(texture(mask, u).rgb, flicker);
  color = vec4(1. - (1. - cold) * (1. - min(warm, 1.)) * (1. - min(glow, 1.)), alpha);
}`
const FLAKES = `#version 300 es
uniform float time, scale; uniform vec2 drift; in vec4 r; out float bright;
void main(){
  float near = r.z, fall = mix(.022, .06, near) * (.8 + r.w * .4);
  float y = fract(r.y + time * fall), x = fract(r.x + time * .011 * (.4 + near) + sin(time * (.25 + r.w * .5) + r.y * 40.) * .008 + drift.x * near * .02);
  gl_Position = vec4(x * 2.1 - 1.05, 1.08 - y * 2.16, 0., 1.);
  gl_PointSize = scale * mix(1.6, 4.6, r.z * r.z);
  bright = mix(.25, .8, r.z);
}`
const FLAKE = `#version 300 es
precision mediump float; in float bright; out vec4 color;
void main(){ float d = length(gl_PointCoord - .5) * 2.; color = vec4(1., .985, .96, bright * smoothstep(1., .1, d)); }`

// Snow shaken off a digit: lumps that drop, and powder that drifts away.
const LUMPS = 46, POWDER = 90
const FALL = `#version 300 es
uniform vec4 from; uniform float age, scale, salt; out vec2 look;
float h(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  float s = float(gl_VertexID) + salt, a = h(s), b = h(s + 3.7), c = h(s + 9.1), side = a * 2. - 1.; vec2 p = from.xy + vec2(side * from.z * .8, 0.);
  if (gl_VertexID < ${LUMPS}) {
    float t = max(0., age - b * .12), drop = from.w * (c * .5 * t - 2.6 * t * t), floor_ = -from.w * (.98 + c * .1);
    p += vec2((side * .5 + b - .5) * from.z * min(t, .7), max(drop, floor_)); gl_PointSize = scale * mix(3., 9., c * c); look = vec2(.85 * (1. - smoothstep(.9, 1.6, age)), .35);
  } else {
    p += vec2((side * .9 + b - .5) * from.z * (1. - exp(-1.8 * age)) * 1.3, from.w * (c * .28 * (1. - exp(-4. * age)) - (.12 + b * .3) * age)); gl_PointSize = scale * mix(14., 60., c) * (.5 + age * .6); look = vec2(.13 * pow(max(0., 1. - age / 2.4), 1.6), 0.);
  }
  gl_Position = vec4(p, 0., 1.);
}`
const LUMP = `#version 300 es
precision mediump float; in vec2 look; out vec4 color;
void main(){ float d = length(gl_PointCoord - .5) * 2.; color = vec4(.93, .9, .87, look.x * smoothstep(1., look.y, d)); }`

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
// Fireworks over the year: across from its middle and up from its top (in heights of a digit), size, start, colour.
const PARTY = [[-.5, .55, .26, 0, 1, .74, .36], [.62, .62, .28, .45, 1, .88, .62], [.05, .75, .32, 1.1, .95, .26, .28], [-.85, .6, .24, 1.9, 1, .86, .6], [.9, .5, .24, 2.3, 1, .6, .32], [0, .7, .36, 3.1, 1, .8, .45]], PARTY_TIME = 6.2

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
  const picture = program(FULL, PICTURE), flakes = program(FLAKES, FLAKE), sparks = program(FIREWORK, SPARK), falling = program(FALL, LUMP)
  picture(''); ['base', 'light', 'mask', 'sky', 'guide', 'bare', 'bareLight'].forEach((name, i) => gl.uniform1i(picture(name), i))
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
      const fetched = (parts: string[]) => Promise.all(parts.filter(part => file(`${name}-${part}`)).map(async part => createImageBitmap(await (await fetch(file(`${name}-${part}`))).blob())))
      const [base, light, mask, sky] = await fetched(['base', 'light', 'mask', 'sky'])
      if (stopped) return
      const texture = (image: ImageBitmap) => {
        const t = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image)
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
        image.close(); return t
      }
      const w = base.width, h = base.height
      const made: Picture = { base: texture(base), light: texture(light), mask: texture(mask), sky: sky && texture(sky), w, h }
      pictures.set(name, made); draw()
      if (YEAR[name]) { const [guide, bare, bareLight] = await fetched(['guide', 'bare', 'barelight']); if (stopped) return; made.year = [texture(guide), texture(bare), texture(bareLight)]; draw() }
      onReady()
    } catch { if (pictures.get(name) === 'loading') pictures.delete(name) }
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
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    mouseX = e.clientX / canvas.clientWidth - .5; mouseY = e.clientY / canvas.clientHeight - .5; hasMouse = true
    over = digitAt(e); if (over >= 0) root.dataset.year = 'over'; else delete root.dataset.year
  }

  // ---- The year
  const gone = [0, 0, 0, 0], since = [0, 0, 0, 0], hot = [0, 0, 0, 0], lean = [0, 0, 0, 0], push = [0, 0, 0, 0], lampAt = [.56, .3, 0]
  const falls: { from: number[]; age: number; salt: number }[] = []
  let hasMouse = false, over = -1, party = -1, yearFrame: number[] | null = null
  const yearKey = () => key(place), playable = () => (mode === 'home' || mode === 'login') && yearFrame !== null && fade >= 1
  const across = (u: number) => ((u - yearFrame![2]) / yearFrame![0] + .5) * 2 - 1, upward = (v: number) => 1 - ((v - yearFrame![3]) / yearFrame![1] + .5) * 2
  /** The digit under the mouse or finger, if the scene is what is there and not a button or a panel. */
  function digitAt(e: MouseEvent) {
    const under = e.target as Element
    if (!playable() || !under.matches?.('.hero,.vista,.room,.page,.home,body,html')) return -1
    const u = (e.clientX / canvas.clientWidth - .5) * yearFrame![0] + yearFrame![2], v = (e.clientY / canvas.clientHeight - .5) * yearFrame![1] + yearFrame![3]
    return YEAR[yearKey()].boxes.findIndex(([l, t, r, b]) => u > l - .004 && u < r + .004 && v > t - .02 && v < b + .02)
  }
  function strike(e: MouseEvent) {
    const i = digitAt(e)
    if (i < 0) return
    const [l, t, r, b] = YEAR[yearKey()].boxes[i], middle = (l + r) / 2
    if (gone[i] < .5) { falls.push({ from: [across(middle), upward(t + (b - t) * .06), across(r) - across(middle), upward(t) - upward(b)], age: 0, salt: Math.random() * 500 }); if (falls.length > 8) falls.shift() }
    gone[i] = 1; since[i] = 0; hot[i] = 1
    if (still) { falls.length = 0; hot[i] = .4; draw(); return }
    push[i] = (e.clientX / canvas.clientWidth - .5) * yearFrame![0] + yearFrame![2] < middle ? .16 : -.16 // it rocks away from the finger
    if (party < 0 && gone.every(g => g > .5)) party = -.5
  }
  function playYear(passed: number) {
    for (let i = 0; i < 4; i++) {
      for (let left = passed; left > 0; left -= .008) { const step = Math.min(left, .008); push[i] += (-lean[i] * 420 - push[i] * 5.5) * step; lean[i] += push[i] * step } // small steps, so that a slow computer cannot make it swing wildly
      hot[i] += ((party >= 0 ? .55 + .25 * Math.sin(time * 5 + i * 1.6) : i === over ? .3 : 0) - hot[i]) * Math.min(1, passed * (hot[i] > .5 ? 1.6 : 5))
      since[i] += passed
      if (party < 0 && since[i] > 14 && gone[i] > 0) gone[i] = Math.max(0, gone[i] - passed / 16)
    }
    if (party !== -1) { party += passed; if (party > PARTY_TIME) { party = -1; since.fill(0) } }
    for (const f of falls) f.age += passed
    while (falls[0]?.age > 2.5) falls.shift()
    if (!yearFrame) return
    // Without a mouse the light wanders slowly along the digits by itself.
    const boxes = YEAR[yearKey()]?.boxes
    if (!boxes) return
    const [first, last] = [boxes[0], boxes[3]], idle = !hasMouse, x = idle ? (first[0] + last[2]) / 2 + Math.sin(time * .5) * (last[2] - first[0]) * .6 : mouseX * yearFrame[0] + yearFrame[2], y = idle ? (first[1] + last[3]) / 2 - .02 : mouseY * yearFrame[1] + yearFrame[3]
    const quick = Math.min(1, passed * (idle ? 2 : 9))
    lampAt[0] += (x - lampAt[0]) * quick; lampAt[1] += (y - lampAt[1]) * quick; lampAt[2] += ((idle ? .75 : 1) - lampAt[2]) * Math.min(1, passed * 2)
  }
  const wave = (a: number) => Math.sin(a) * .5 + Math.sin(a * 2.3 + 1.7) * .3 + Math.sin(a * 5.1 + .6) * .2
  function paint(which: Place, alpha: number) {
    const p = ready(which)
    if (!p) return
    const screen = canvas.width / canvas.height, image = p.w / p.h, zoom = 1.045 + Math.sin(time * .07) * .008
    // Fill the screen, then keep the subject clear of the text and panels.
    const sx = Math.min(1, screen / image) / zoom, sy = Math.min(1, image / screen) / zoom
    const keep = (want: number, size: number) => Math.min(1 - size / 2, Math.max(size / 2, want))
    const x = keep((image > 1 && which !== 'valley' && which !== 'baubles' ? which === 'eve' && screen < .9 ? .565 : mode === 'login' && which === 'lantern' && screen > 1.1 ? .44 : .62 : image > 1 && screen < image * .9 ? .62 : .5) + lookX * .02, sx), y = keep((which === 'eve' ? 0 : .5) + lookY * .014, sy)
    picture(''); gl.uniform3fv(picture('flash'), which === 'valley' || party >= 0 ? flash : [0, 0, 0])
    if (which === 'valley') view = [sx, sy, x, y]
    const name = key(which), play = Boolean(p.year) && mode !== 'page'
    if (which === place) yearFrame = play ? [sx, sy, x, y] : null
    gl.uniform1i(picture('year'), play ? 1 : 0)
    if (play) {
      const { boxes, cut } = YEAR[name]
      p.year!.forEach((t, i) => { gl.activeTexture(gl.TEXTURE4 + i); gl.bindTexture(gl.TEXTURE_2D, t) })
      gl.uniform1f(picture('ratio'), image); gl.uniform4fv(picture('cut'), cut); gl.uniform4fv(picture('gone'), gone); gl.uniform4fv(picture('hot'), hot); gl.uniform3fv(picture('lamp'), lampAt)
      gl.uniform4fv(picture('lean'), lean.map(a => a / image * 1.1))
      gl.uniform3fv(picture('between'), [0, 1, 2].map(i => (boxes[i][2] + boxes[i + 1][0]) / 2)); gl.uniform2f(picture('stand'), boxes[0][1], boxes[3][3])
    }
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
    if (party >= 0) return celebrate()
    const sky = ready('valley')?.sky
    if (mode !== 'home' || alpha <= 0 || !sky) return () => undefined
    const up = SHOW.map(b => ({ b, age: ((still ? 6.4 : time) - b[3] + CYCLE) % CYCLE })).filter(({ age }) => age < 2.8)
    for (const { b, age } of up) for (let i = 0; i < 3; i++) flash[i] += b[4 + i] * Math.exp(-age * 3) * .5 * alpha
    const narrow = canvas.width < canvas.height
    return () => bursts(sky, view, 1, up.map(({ b, age }) => ({ at: [narrow ? (b[0] - .2) * 1.3 : b[0], narrow ? b[1] - .25 : b[1], b[2] * (narrow ? .7 : 1), b[3] * 91 + 3], tint: [b[4] * alpha, b[5] * alpha, b[6] * alpha], age })))
  }
  function bursts(sky: WebGLTexture, frame: number[], size: number, list: { at: number[]; tint: number[]; age: number }[]) {
    sparks(''); gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
    gl.uniform1f(sparks('scale'), canvas.height / 900 * size); gl.uniform1f(sparks('aspect'), canvas.width / canvas.height)
    gl.uniform1i(sparks('sky'), 3); gl.uniform4fv(sparks('frame'), frame); gl.uniform2f(sparks('screen'), canvas.width, canvas.height); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, sky)
    for (const { at, tint, age } of list) { gl.uniform4fv(sparks('burst'), at); gl.uniform3fv(sparks('tint'), tint); gl.uniform1f(sparks('age'), age); gl.drawArrays(gl.POINTS, 0, SPARKS * TAIL + 1) }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  }
  /** The fireworks over the year, once all four digits have been tapped. */
  function celebrate() {
    const up = PARTY.map(b => ({ b, age: party - b[3] })).filter(({ age }) => age >= 0 && age < 2.8)
    for (const { b, age } of up) for (let i = 0; i < 3; i++) flash[i] += b[4 + i] * Math.exp(-age * 3) * .55
    return () => {
      const sky = ready(place)?.sky, boxes = YEAR[yearKey()]?.boxes
      if (!sky || !boxes || !yearFrame) return
      const middle = across((boxes[0][0] + boxes[3][2]) / 2), half = across(boxes[3][2]) - middle, top = upward(boxes[0][1]), tall = top - upward(boxes[0][3])
      bursts(sky, yearFrame, 1.15, up.map(({ b, age }) => ({ at: [middle + b[0] * half, Math.min(.72, top + b[1] * tall), b[2], b[3] * 91 + 8], tint: [b[4], b[5], b[6]], age })))
    }
  }
  function snowfalls() {
    if (!falls.length) return
    falling(''); gl.uniform1f(falling('scale'), canvas.height / 900)
    for (const { from, age, salt } of falls) { gl.uniform4fv(falling('from'), from); gl.uniform1f(falling('age'), age); gl.uniform1f(falling('salt'), salt); gl.drawArrays(gl.POINTS, 0, LUMPS + POWDER) }
  }
  function draw() {
    const shownValley = place === 'valley' ? (before ? fade : 1) : before === 'valley' ? 1 - fade : 0, burst = fireworks(shownValley)
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(.043, .039, .039, 1); gl.clear(gl.COLOR_BUFFER_BIT)
    if (before) paint(before, 1)
    paint(place, before ? fade : 1)
    burst(); snowfalls()
    flakes(''); gl.uniform1f(flakes('time'), time); gl.uniform1f(flakes('scale'), canvas.height / 900); gl.uniform2f(flakes('drift'), -lookX, 0)
    gl.drawArrays(gl.POINTS, 0, COUNT)
  }
  let detail = 1
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(window.devicePixelRatio, 1.5, Math.max(.75, Math.sqrt(2_400_000 / (w * h)))) * detail, wide = Math.round(w * ratio), high = Math.round(h * ratio)
    if (!w || (canvas.width === wide && canvas.height === high)) return
    canvas.width = wide; canvas.height = high
    void load(key(place)); draw()
  }

  // On a phone the slow snow needs only 30 pictures a second, which saves the battery. The year moves at full speed. If the phone
  // still cannot keep up, the scene is drawn with fewer pixels.
  const touch = window.matchMedia('(pointer: coarse)').matches
  let frame = 0, last = performance.now(), slow = 0
  function tick(at: number) {
    frame = requestAnimationFrame(tick)
    const calm = mode === 'page' || mode === 'track' || (touch && party < 0 && !falls.length && fade >= 1 && hot.every(h => h < .05))
    if (document.hidden || at - last < (calm ? 30 : 12)) return
    if (touch) { slow = at - last > 55 && at - last < 400 ? slow + 1 : Math.max(0, slow - .5); if (slow > 25 && detail > .6) { slow = 0; detail *= .8; resize() } }
    const passed = Math.min(.1, (at - last) / 1000)
    last = at; time += passed; follow(passed); playYear(passed)
    lookX += (mouseX - lookX) * Math.min(1, passed * 1.6); lookY += (mouseY - lookY) * Math.min(1, passed * 1.6)
    draw()
  }
  const onScroll = () => { follow(1); draw() }
  resize(); follow(1)
  window.addEventListener('resize', resize); window.addEventListener('pointermove', onMove, { passive: true }); document.addEventListener('click', strike)
  if (still) window.addEventListener('scroll', onScroll, { passive: true })
  else frame = requestAnimationFrame(tick)
  // Fetch the other places once this one is there, so that reaching them by scrolling never waits.
  onReady = () => { const next = (['eve', 'valley', 'baubles', 'lantern'] as const).find(p => !pictures.has(key(p))); if (next) window.setTimeout(() => { if (!stopped) void load(key(next)) }, 600) }

  return {
    setMode(next: SceneMode) { if (next === mode) return; mode = next; follow(0); draw() },
    /** For checking: lets this much time pass at once. */
    run(seconds: number) { for (let t = 0; t < seconds; t += 1 / 60) { time += 1 / 60; playYear(1 / 60) } draw() },
    /** For checking how the year looks at one moment. */
    pose(set: { gone?: number[]; hot?: number[]; lamp?: number[]; party?: number; lean?: number[]; fall?: number }) {
      set.gone?.forEach((v, i) => { gone[i] = v }); set.hot?.forEach((v, i) => { hot[i] = v }); set.lean?.forEach((v, i) => { lean[i] = v }); set.lamp?.forEach((v, i) => { lampAt[i] = v }); party = set.party ?? -1; falls.length = 0
      if (set.fall !== undefined && yearFrame) { const [l, t, r, b] = YEAR[yearKey()].boxes[1]; falls.push({ from: [across((l + r) / 2), upward(t + (b - t) * .06), across(r) - across((l + r) / 2), upward(t) - upward(b)], age: set.fall, salt: 5 }) }
      draw()
    },
    /** Time to draw one frame, for checking speed. */
    measure() { const px = new Uint8Array(4), start = performance.now(); for (let i = 0; i < 20; i++) { draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px) } return { ms: (performance.now() - start) / 20, w: canvas.width, h: canvas.height, pictures: [...pictures.keys()] } },
    stop() { stopped = true; cancelAnimationFrame(frame); window.removeEventListener('resize', resize); window.removeEventListener('pointermove', onMove); document.removeEventListener('click', strike); window.removeEventListener('scroll', onScroll) },
  }
}