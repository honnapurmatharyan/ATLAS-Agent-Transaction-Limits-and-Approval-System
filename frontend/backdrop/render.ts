// Draws the winter pictures used behind ATLAS. This runs only when the pictures are made (see README.md); it is not part
// of the site. Every picture is the average of hundreds of drawings with a slightly different lens position, moon and
// piece of sky, which gives the soft shadows, natural light and focus of a photograph.
//
//   /backdrop/?shot=lantern&w=2200&h=1240&n=300     shots: lantern, eve, valley, baubles. "eve" is the lantern scene again, framed higher
//   to leave room for products below it.
//
// Each shot gives three pictures: "base" (moon and sky), "light" (everything lit by the flame, windows and fairy lights)
// and a small "mask", whose red, green and blue say how much of that light comes from the flame or windows and from two
// sets of fairy lights, so that the site can let them flicker separately.
//
// Two more runs of "lantern" and "eve" make the year playable. Both are cut down to the part around the digits:
//   &only=guide&n=24   "guide": which way each surface faces (red, green) and what it is (blue: gold 1, snow on a digit .5,
//                      other near things .25, the ground .12), and "sky": white where fireworks can be seen
//   &only=bare         "bare" and "barelight": base and light again, without the snow on the digits
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { ImprovedNoise } from 'three/examples/jsm/math/ImprovedNoise.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const query = new URLSearchParams(location.search), num = (k: string, d: number) => Number(query.get(k) ?? d)
const shot = query.get('shot') ?? 'lantern', W = num('w', 960), H = num('h', 540), N = num('n', 40), SAVE = query.get('save')
const tall = H > W, ONLY = query.get('only')

// ---- Small tools
let seed = 7
const rand = (a = 1, b = 0) => { seed = (seed * 16807) % 2147483647; return b + (a - b) * (seed / 2147483647) }
const perlin = new ImprovedNoise(), noise = (x: number, y: number, z = 0) => perlin.noise(x, y, z)
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b) } return r }

const canvas = document.createElement('canvas'); document.body.append(canvas)
const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
renderer.setSize(W, H, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.BasicShadowMap
renderer.outputColorSpace = THREE.LinearSRGBColorSpace
const scene = new THREE.Scene()
const WARM = [new THREE.Color(), new THREE.Color(1, .47, .15), new THREE.Color(1, .56, .24), new THREE.Color(1, .56, .24)]
const FLAME = 1, SET_A = 2, SET_B = 3

/** Makes a surface sparkle like ice crystals wherever light falls on it. */
function sparkle(m: THREE.MeshStandardMaterial, amount: number, cell: number) {
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <project_vertex>', '#include <project_vertex>\nvec4 at4 = vec4(transformed, 1.);\n#ifdef USE_INSTANCING\nat4 = instanceMatrix * at4;\n#endif\nvAt = (modelMatrix * at4).xyz;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nfloat h13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }')
      .replace('#include <opaque_fragment>', `float glint = h13(floor(vAt * ${(1 / cell).toFixed(1)}));\noutgoingLight += reflectedLight.directDiffuse * smoothstep(${(1 - amount).toFixed(5)}, 1., glint) * 9.;\n#include <opaque_fragment>`)
  }
  return m
}
const snow = sparkle(new THREE.MeshStandardMaterial({ color: '#f1f4f8', roughness: .85 }), .004, .0022)
const treeSnow = new THREE.MeshStandardMaterial({ color: '#eef2f7', roughness: .9 })
const needleMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .62, side: THREE.DoubleSide })
const barkMat = new THREE.MeshStandardMaterial({ color: '#33261d', roughness: .95 })

function add(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = scene) {
  const mesh = new THREE.Mesh(geometry, material); mesh.position.set(x, y, z); mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh); return mesh
}

// ---- Fir
/** One fir branch along +x with needles, and the snow lying on it. */
function bough(length: number, perMetre: number, needle: number, thick: number, load: number, fine: boolean) {
  const at: number[] = [], normal: number[] = [], color: number[] = [], snowParts: THREE.BufferGeometry[] = []
  const c = new THREE.Color(), white = new THREE.Color('#e9eef4')
  const twig = (from: THREE.Vector3, dir: THREE.Vector3, len: number, sag: number) => {
    const point = (t: number) => from.clone().addScaledVector(dir, t * len).add(V(0, -sag * t * t * len, 0))
    const side = V(0, 1, 0).cross(dir).normalize(), up = dir.clone().cross(side).normalize()
    // stem
    for (const [u, w] of [[side, up], [up, side]]) {
      const r = .0035 * (fine ? 1 : 2), a = point(0), b = point(1)
      for (const p of [a.clone().addScaledVector(u, r), a.clone().addScaledVector(u, -r), b]) { at.push(p.x, p.y, p.z); normal.push(w.x, w.y, w.z); c.set('#3a2a1e').toArray(color, color.length) }
    }
    const n = Math.round(len * perMetre)
    for (let i = 0; i < n; i++) {
      const t = (i + rand()) / n, a = rand(6.283), base = point(t)
      const out = side.clone().multiplyScalar(Math.cos(a) * 1.25).addScaledVector(up, Math.sin(a) * .75 + .18).normalize()
      const way = out.clone().addScaledVector(dir, rand(.95, .5)).normalize(), l = needle * rand(1.15, .75) * (t > .9 ? .8 : 1)
      const tip = base.clone().addScaledVector(way, l), across = way.clone().cross(V(rand(1, -1), rand(1, -1), rand(1, -1))).normalize().multiplyScalar(thick / 2)
      const mid = base.clone().addScaledVector(way, l * .5), n3 = across.clone().cross(way).normalize()
      if (n3.dot(out) < 0) n3.negate()
      n3.addScaledVector(out, .5).normalize()
      const green = c.clone().setHSL(.36 + rand(.035, -.045), .36 + rand(.14, -.1), .1 + rand(.07) + (t > .85 ? .04 : 0))
      const frost = Math.max(0, out.y * .7 + rand(.5, -.35)) * load
      const g2 = green.clone().lerp(white, Math.min(.9, frost * .55)), g3 = green.clone().lerp(white, Math.min(.95, frost))
      const quad: [THREE.Vector3, THREE.Color][] = [[base, green], [mid.clone().add(across), g2], [mid.clone().sub(across), g2], [mid.clone().sub(across), g2], [mid.clone().add(across), g2], [tip, g3]]
      for (const [p, k] of quad) { at.push(p.x, p.y, p.z); normal.push(n3.x, n3.y, n3.z); k.toArray(color, color.length) }
    }
    // snow resting on top, in uneven lumps
    if (load > .3 && len > (fine ? .07 : .13)) {
      const o = rand(99), segs = Math.max(4, Math.round(len / (fine ? .012 : .075))), round = fine ? 10 : 5
      const g = new THREE.CylinderGeometry(1, 1, 1, round, segs, false), p = g.attributes.position
      for (let i = 0; i < p.count; i++) {
        const t = p.getY(i) + .5, centre = point(.12 + t * .86), an = Math.atan2(p.getX(i), p.getZ(i)), cap = Math.hypot(p.getX(i), p.getZ(i))
        const lump = Math.max(0, .55 + noise(t * len * 16, o) * 1.1 + noise(t * len * 45, o, an) * .3) * Math.pow(Math.sin(Math.min(1, t * 1.02 + .02) * Math.PI), .35)
        const r = needle * (fine ? .42 : .85) * load * (fine ? Math.max(0, lump - .35) * 1.3 : lump) * cap
        centre.addScaledVector(side, Math.sin(an) * r * 1.15).addScaledVector(up, needle * (fine ? .1 : .22) + Math.cos(an) * r * (Math.cos(an) > 0 ? .75 : .25))
        p.setXYZ(i, centre.x, centre.y, centre.z)
      }
      g.computeVertexNormals(); g.deleteAttribute('uv'); snowParts.push(g)
    }
  }
  twig(V(), V(1, 0, 0), length, .12)
  const step = fine ? .042 : .06
  for (let x = length * .08; x < length * .97; x += step * rand(1.2, .8)) for (const s of [-1, 1]) {
    const t = x / length, len = (Math.pow(1 - t, .75) * .42 + .05) * length * rand(1.1, .75) * Math.min(1, .45 + t * 3)
    const from = V(x, -.12 * t * t * length, 0), dir = V(.75, rand(.06, -.1), s * rand(1, .75)).normalize()
    twig(from, dir, len, .16)
    if (len > .16) for (let k = .3; k < .85; k += fine ? .16 : .24) for (const q of [-1, 1]) {
      const d = dir.clone().applyAxisAngle(V(0, 1, 0), q * rand(.85, .6)); d.y -= .05
      twig(from.clone().addScaledVector(dir, k * len).add(V(0, -.16 * k * k * len, 0)), d.normalize(), len * (1 - k) * rand(.65, .45), .15)
    }
  }
  const green = new THREE.BufferGeometry()
  green.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); green.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); green.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  return { length, green, snow: snowParts.length ? mergeGeometries(snowParts) : null }
}
type Bough = ReturnType<typeof bough>

type Tree = { x: number; y: number; z: number; h: number; w?: number; n?: number }
/** Firs made of many copies of a few branches. */
function firs(trees: Tree[], kinds: Bough[]) {
  const place = new THREE.Object3D(); place.rotation.order = 'YXZ'
  for (const { x, y, z, h, w = .3, n = 150 } of trees) {
    const put = kinds.map(() => [] as THREE.Matrix4[])
    const trunk = new THREE.CylinderGeometry(h * .004, h * .016, h, 8).translate(0, h / 2, 0); add(trunk, barkMat, x, y, z).userData.kind = 0
    const lean = rand(6.28), thin = rand(9)
    for (let i = 0; i < n; i++) {
      const t = Math.pow((i + .5) / n, 1.25), az = i * 2.39996 + rand(.5, -.5)
      const reach = h * w * (Math.pow(1 - t, .82) + .025) * rand(1.12, .72) * (1 + noise(az * .8, t * 9, thin) * .35)
      const k = kinds.reduce((best, b, j) => Math.abs(Math.log(b.length / reach)) < Math.abs(Math.log(kinds[best].length / reach)) ? j : best, 0)
      place.position.set(x, y + h * (.05 + t * .94), z)
      place.rotation.set(rand(.25, -.25), az + lean, THREE.MathUtils.lerp(-.42, .55, Math.pow(t, 1.4)) + rand(.12, -.12))
      place.scale.setScalar(reach / kinds[k].length); place.updateMatrix(); put[k].push(place.matrix.clone())
    }
    kinds.forEach((kind, k) => {
      if (!put[k].length) return
      for (const [g, m] of [[kind.green, needleMat], [kind.snow, treeSnow]] as const) {
        if (!g) continue
        const mesh = new THREE.InstancedMesh(g, m, put[k].length); put[k].forEach((q, i) => mesh.setMatrixAt(i, q)); mesh.userData.kind = 0
        mesh.castShadow = mesh.receiveShadow = true; mesh.computeBoundingSphere(); scene.add(mesh)
      }
    })
  }
}

// ---- Lights. Each belongs to one set and is only on while that set is drawn.
const lamps: { set: number; light: THREE.Light }[] = [], bulbs: { set: number; mesh: THREE.Mesh | THREE.InstancedMesh }[] = []
function bulbsAt(points: THREE.Vector3[], set: number, r: number, glow: number) {
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshBasicMaterial({ color: WARM[set].clone().multiplyScalar(glow) }), points.length)
  points.forEach((p, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p)))
  mesh.frustumCulled = false; scene.add(mesh); bulbs.push({ set, mesh })
}
function lamp(p: THREE.Vector3, set: number, power: number, distance = 0, shadow = false) {
  const light = new THREE.PointLight(WARM[set], power, distance, 2); light.position.copy(p)
  if (shadow) { light.castShadow = true; light.shadow.mapSize.set(1024, 1024); light.shadow.camera.near = .01; light.shadow.camera.far = 2.5; light.shadow.bias = -.004; light.shadow.normalBias = .003 }
  scene.add(light); lamps.push({ set, light }); return light
}
function treeLights({ x, y, z, h, w = .3 }: Tree, turns: number, count: number, r: number, glow: number) {
  const sets: THREE.Vector3[][] = [[], []]
  for (let i = 0; i < count; i++) {
    const t = Math.pow(i / count, .85), a = t * turns * 6.283 + rand(.34, -.34), reach = h * w * (Math.pow(1 - t, .82) + .02) * rand(1.04, .8)
    sets[i % 2].push(V(x + Math.cos(a) * reach, y + h * (.06 + t * .92) - reach * .22 * (1 - t) + rand(.02, -.02) * h, z + Math.sin(a) * reach))
  }
  sets.forEach((points, s) => {
    bulbsAt(points, SET_A + s, r, glow)
    for (let i = 0; i < 5; i++) { const p = points[Math.floor((i + .5) / 5 * points.length)]; lamp(V(x + (p.x - x) * 1.15, p.y, z + Math.abs(p.z - z) * 1.1 + .1), SET_A + s, h * h * .0042, h * .7) }
  })
}

// ---- Things
const glossy: THREE.MeshStandardMaterial[] = []
const shiny = (o: THREE.MeshPhysicalMaterialParameters) => { const m = new THREE.MeshPhysicalMaterial(o); glossy.push(m); return m }
const brass = shiny({ color: '#c79a55', metalness: 1, roughness: .24 })
const iron = shiny({ color: '#16161a', metalness: .75, roughness: .42 })
const digitParts: THREE.Mesh[] = [], digitSnow: THREE.Mesh[] = []
const string = new THREE.MeshStandardMaterial({ color: '#8b6f41', roughness: .7 })

function bauble(r: number, material: THREE.Material, bands = false) {
  const g = new THREE.Group()
  add(new THREE.SphereGeometry(r, 96, 64), material, 0, 0, 0, g)
  const cap = [[.0, .205], [.2, .2], [.215, .19], [.215, .02], [0, .02]].map(([x, y]) => new THREE.Vector2(x * r, y * r))
  const crown = new THREE.LatheGeometry(cap.reverse(), 40), p = crown.attributes.position
  for (let i = 0; i < p.count; i++) if (p.getY(i) < r * .1) { const a = Math.atan2(p.getZ(i), p.getX(i)), k = 1 + Math.sin(a * 12) * .06; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k) }
  crown.computeVertexNormals(); add(crown, brass, 0, r * .955, 0, g)
  add(new THREE.TorusGeometry(r * .1, r * .016, 12, 40), brass, 0, r * 1.25, 0, g)
  if (bands) for (const y of [.16, -.16]) add(new THREE.TorusGeometry(r * Math.sqrt(1 - y * y) * 1.001, r * .009, 10, 128).rotateX(Math.PI / 2), brass, 0, y * r, 0, g)
  return g
}
const wineGlass = shiny({ color: '#7d0a1d', metalness: .6, roughness: .07, clearcoat: 1, clearcoatRoughness: .02 })
const goldSatin = shiny({ color: '#b98d4c', metalness: 1, roughness: .3 })
const blackGlass = shiny({ color: '#0b0a0c', metalness: .3, roughness: .1, clearcoat: 1, clearcoatRoughness: .03 })

/** A lump of settled snow. */
function drift(w: number, h: number, d: number, rough = 1) {
  const g = new THREE.SphereGeometry(1, 60, 40), p = g.attributes.position, o = rand(50)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + (noise(x * 1.7 + o, y * 1.7, z * 1.7) * .3 + noise(x * 6, y * 6 + o, z * 6) * .07) * rough
    p.setXYZ(i, Math.sign(x) * Math.pow(Math.abs(x), .8) * w * k, Math.max(y, -.25) * h * k, Math.sign(z) * Math.pow(Math.abs(z), .8) * d * k)
  }
  g.computeVertexNormals(); return g
}

function lantern(x: number, y: number, z: number, turn: number) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = turn; scene.add(g)
  const s = .078, h = .2
  const box = (w: number, hh: number, d: number, yy: number, xx = 0, zz = 0) => add(new RoundedBoxGeometry(w, hh, d, 4, Math.min(w, hh, d) * .3), iron, xx, yy, zz, g)
  box(s * 2.5, .012, s * 2.5, .008); box(s * 2.25, .016, s * 2.25, .022)
  for (const a of [-1, 1]) for (const b of [-1, 1]) box(.011, h, .011, .03 + h / 2, a * s, b * s)
  for (const yy of [.036, .03 + h - .004]) for (const a of [-1, 1]) { box(s * 2, .009, .009, yy, 0, a * s); box(.009, .009, s * 2, yy, a * s, 0) }
  for (const a of [-1, 1]) { box(.0045, h, .0045, .03 + h / 2, 0, a * s); box(.0045, h, .0045, .03 + h / 2, a * s, 0) }
  box(s * 2.5, .011, s * 2.5, .035 + h)
  const roof = (r1: number, r2: number, hh: number, yy: number) => { const c = new THREE.CylinderGeometry(r1, r2, hh, 4, 1).rotateY(Math.PI / 4).toNonIndexed(); c.computeVertexNormals(); add(c, iron, 0, yy, 0, g) }
  roof(.042, s * 1.72, .058, .07 + h); roof(.036, .036, .03, .113 + h); roof(.006, .056, .026, .141 + h)
  const ring = add(new THREE.TorusGeometry(.036, .0032, 12, 60), iron, 0, .186 + h, 0, g); ring.rotation.y = .5
  const pane = shiny({ color: '#fff', metalness: 0, roughness: .03, transparent: true, opacity: .1 })
  for (const a of [-1, 1]) for (const [px, pz, ry] of [[0, a * s, 0], [a * s, 0, Math.PI / 2]]) { const m = add(new THREE.PlaneGeometry(s * 1.95, h), pane, px, .03 + h / 2, pz, g); m.rotation.y = ry; m.castShadow = false }
  // snow on the roof
  const cap = (w: number, y0: number, y1: number, inner: number, thick: number) => {
    const c = new THREE.PlaneGeometry(2, 2, 90, 90).rotateX(-Math.PI / 2), p = c.attributes.position, o = rand(40)
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = p.getZ(i), m = Math.max(Math.abs(u), Math.abs(v)), wob = 1 + noise(u * 2.4 + o, v * 2.4) * .1, slope = y0 + (y1 - y0) * (1 - Math.max(0, m - inner) / (1 - inner))
      const full = thick * (.75 + noise(u * 3 + o, v * 3, 1) * .7 + noise(u * 9, v * 9, o) * .15) * Math.pow(Math.max(0, 1 - Math.pow(m, 7)), .5)
      p.setXYZ(i, u * w * wob, slope + Math.max(0, full) - (m > .97 ? .004 : 0), v * w * wob)
    }
    c.computeVertexNormals(); add(c, snow, 0, 0, 0, g)
  }
  cap(s * 1.2, .044 + h, .098 + h, .34, .019); cap(.041, .129 + h, .153 + h, .1, .009)
  // candle
  const wax = new THREE.MeshStandardMaterial({ color: '#efe2c8', roughness: .55 })
  wax.onBeforeCompile = c => { // light shines through the top of the wax
    c.uniforms.lit = waxLit
    c.vertexShader = c.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position.y;')
    c.fragmentShader = c.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;\nuniform float lit;').replace('#include <opaque_fragment>', 'outgoingLight += lit * vec3(1., .5, .19) * exp((vH - .045) * 38.) * 1.5;\n#include <opaque_fragment>')
  }
  add(new THREE.LatheGeometry([[0, .036], [.022, .037], [.028, .043], [.031, .045], [.0325, .04], [.0325, -.045], [0, -.045]].reverse().map(([a, b]) => new THREE.Vector2(a, b)), 48), wax, 0, .077, 0, g)
  add(new THREE.CylinderGeometry(.0009, .0009, .012, 6), iron, 0, .12, 0, g)
  const flame = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [.0045, .003], [.0066, .009], [.006, .016], [.0035, .026], [.0012, .034], [0, .038]].map(([a, b]) => new THREE.Vector2(a, b)), 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 17, 7) }))
  flame.position.set(0, .122, 0); g.add(flame); bulbs.push({ set: FLAME, mesh: flame })
  g.updateMatrixWorld()
  return g.localToWorld(V(0, .142, 0))
}
const waxLit = { value: 0 }

/** The year in brushed gold numerals, standing in the snow. Each digit is drawn as if with a broad pen. */
function year(width: number, x: number, z: number, turn: number, height: (x: number, z: number) => number) {
  const satin = shiny({ color: '#b9935a', metalness: 1, roughness: .2 })
  const pen = (points: THREE.Vector2[], thin: number, thick: number) => {
    const left: THREE.Vector2[] = [], right: THREE.Vector2[] = []
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)], d = b.clone().sub(a).normalize()
      const w = (thin + (thick - thin) * Math.pow(Math.abs(d.y * .94 + d.x * -.34), 1.3)) / 2
      left.push(new THREE.Vector2(p.x - d.y * w, p.y + d.x * w)); right.push(new THREE.Vector2(p.x + d.y * w, p.y - d.x * w))
    })
    return [left, right]
  }
  const ring = (n: number, f: (a: number) => THREE.Vector2, from: number, to: number) => Array.from({ length: n + 1 }, (_, i) => f(from + (to - from) * i / n))
  const bar = (x0: number, y0: number, x1: number, y1: number) => new THREE.Shape([new THREE.Vector2(x0, y0), new THREE.Vector2(x1, y0), new THREE.Vector2(x1, y1), new THREE.Vector2(x0, y1)])
  const closed = ([l, r]: THREE.Vector2[][]) => new THREE.Shape([...l, ...[...r].reverse()])
  const two = () => {
    const bow = ring(40, a => new THREE.Vector2(.31 + Math.cos(a) * .235, .69 + Math.sin(a) * .245), 2.85, -.5), end = bow[bow.length - 1]
    const tail = new THREE.CubicBezierCurve(end, new THREE.Vector2(.45, .43), new THREE.Vector2(.22, .22), new THREE.Vector2(.075, .06)).getPoints(24).slice(1)
    return { shapes: [closed(pen([...bow, ...tail], .07, .135)), bar(.03, 0, .62, .095)], w: .64 }
  }
  const zero = () => {
    const outer = new THREE.Shape(ring(72, a => new THREE.Vector2(.36 + Math.cos(a) * .35, .475 + Math.sin(a) * .49), 0, 6.2832).slice(0, -1)), inner = new THREE.Path(ring(72, a => new THREE.Vector2(.36 + Math.cos(a) * .215, .475 + Math.sin(a) * .415), 6.2832, 0).slice(0, -1))
    outer.holes.push(inner); return { shapes: [outer], w: .72 }
  }
  const seven = () => ({ shapes: [bar(.03, .85, .6, .945), closed(pen(new THREE.QuadraticBezierCurve(new THREE.Vector2(.555, .9), new THREE.Vector2(.36, .55), new THREE.Vector2(.21, 0)).getPoints(24), .1, .125))], w: .6 })
  const digits = [two(), zero(), two(), seven()], gap = .1, whole = digits.reduce((sum, d) => sum + d.w, gap * 3), k = width / whole, depth = .3
  const group = new THREE.Group(); group.position.set(x, 0, z); group.rotation.y = turn; scene.add(group); group.updateMatrixWorld()
  let at = -whole / 2
  digits.forEach(({ shapes, w }, n) => {
    const g = new THREE.Group(), foot = group.localToWorld(V((at + w / 2) * k, 0, 0))
    g.position.set((at + w / 2) * k, height(foot.x, foot.z) - .003, 0); g.rotation.set(-.03 + n * .012, [.05, -.04, .03, -.06][n], [.012, -.014, .008, .016][n]); g.scale.setScalar(k); group.add(g)
    const solid = mergeGeometries(shapes.map(s => new THREE.ExtrudeGeometry(s, { depth, bevelThickness: .022, bevelSize: .018, bevelSegments: 5, curveSegments: 24 }).translate(-w / 2, 0, -depth / 2)))
    const metal = add(solid, satin, 0, 0, 0, g); metal.userData.kind = 1; digitParts.push(metal)
    // Snow that settled on top, thick where the metal is level and none where it is steep
    const lines = shapes.map(s => s.getPoints(24)), top = (u: number) => { let best = -9; for (const l of lines) for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; if ((a.x - u) * (b.x - u) <= 0 && a.x !== b.x) best = Math.max(best, a.y + (b.y - a.y) * (u - a.x) / (b.x - a.x)) } return best }
    const cap = new THREE.PlaneGeometry(1, 1, 150, 48).rotateX(-Math.PI / 2), p = cap.attributes.position, o = rand(40), deep: number[] = []
    const surface = (u: number) => [top(u - .005), top(u), top(u + .005)].sort((a, b) => a - b)[1]
    for (let i = 0; i < p.count; i++) {
      const u = (p.getX(i) + .5) * w, v = p.getZ(i) * 2, y = surface(u), slope = (surface(u + .014) - surface(u - .014)) / .028
      const level = y < 0 ? 0 : THREE.MathUtils.smoothstep(1.2 - Math.abs(slope) + noise(u * 9, o) * .5, 0, 1), ends = THREE.MathUtils.smoothstep(Math.min(u, w - u), 0, .07)
      const thick = level * ends * (.075 + noise(u * 5 + o, v * 1.2) * .055 + noise(u * 13, v * 3, o) * .016) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(v), 2.3)))
      deep.push(level * ends); p.setXYZ(i, u - w / 2, (y < 0 ? .5 : y) + thick + .016 - Math.pow(Math.abs(v), 6) * .02 - (1 - level * ends) * .045, v * (depth / 2 + .032 + noise(u * 7, o, v) * .014))
    }
    // Where the outline drops away there is nothing for snow to lie on, so leave those pieces out
    const ix = cap.index!, keep: number[] = []
    for (let i = 0; i < ix.count; i += 3) { const t = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)], ys = t.map(q => p.getY(q)); if (Math.max(...ys) - Math.min(...ys) < .07 && Math.min(...t.map(q => deep[q])) > .3) keep.push(...t) }
    cap.setIndex(keep); cap.computeVertexNormals(); const settled = add(cap, snow, 0, 0, 0, g); settled.userData.kind = .5; settled.visible = ONLY !== 'bare'; digitSnow.push(settled)
    at += w + gap
  })
}

/** A string of tiny lights lying on the snow. */
function wire(from: number, to: number, count: number, z: (x: number) => number, height: (x: number, z: number) => number) {
  const p = (x: number) => V(x, height(x, z(x)) + .004, z(x)), sets: THREE.Vector3[][] = [[], []]
  add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 80 }, (_, i) => p(from + (to - from) * i / 79))), 400, .0008, 5), brass)
  for (let i = 0; i < count; i++) sets[i % 2].push(p(from + (to - from) * (i + .5) / count).add(V(0, .003, 0)))
  sets.forEach((points, s) => { bulbsAt(points, SET_A + s, .0028, 26); for (let i = 0; i < 4; i++) lamp(points[Math.floor((i + .5) / 4 * points.length)].clone().add(V(0, .035, .05)), SET_A + s, .0075, .9) })
}

/** Snowy ground whose detail gets finer towards the camera. */
function ground(height: (x: number, z: number) => number, near: number, far: number, wide: number, cols: number, rows: number) {
  const g = new THREE.PlaneGeometry(1, 1, cols, rows), p = g.attributes.position
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const t = j / rows, z = near - (near - far) * Math.pow(t, 2.6), u = i / cols * 2 - 1, x = u * (wide + (near - z) * .75), k = j * (cols + 1) + i
    p.setXYZ(k, x, height(x, z), z)
  }
  g.computeVertexNormals(); const n = g.attributes.normal
  if (n.getY(Math.floor(n.count / 2)) < 0) { const ix = g.index!; for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i); ix.setX(i, ix.getX(i + 2)); ix.setX(i + 2, a) } g.computeVertexNormals() }
  add(g, snow).userData.kind = .12
}

// ---- The three pictures
type Shot = { eye: THREE.Vector3; look: THREE.Vector3; fov: number; focus: number; lens: number; moon: THREE.Vector3; moonlight: number; sky: number; haze: string; fog: number; span: number; mirror: THREE.Vector3; exposure: number; warm: number; shiftX?: number; shiftY?: number }
let setup: Shot

const blurred = shot !== 'valley', eve = shot === 'eve'
const MID = blurred ? [bough(1.1, 80, .042, .008, 1.1, false), bough(.5, 100, .036, .007, 1.1, false)] : [bough(1.1, 120, .036, .006, 1.1, false), bough(.5, 140, .032, .005, 1.1, false)]
const farKinds = () => blurred ? [bough(1.1, 34, .06, .016, 1.5, false), bough(.5, 42, .055, .015, 1.4, false)] : [bough(1.1, 16, .085, .034, 1.5, false)]

if (shot === 'lantern' || eve) {
  const LX = tall ? 0 : .64, LZ = tall ? -.34 : 0, NX = tall ? 0 : .125
  const height = (x: number, z: number) => {
    const d = Math.hypot(x - LX, z - LZ), far = THREE.MathUtils.smoothstep(-z, 2, 10)
    return noise(x * .55 + 3, z * .55) * .16 * Math.min(1, d) + noise(x * 2.1, z * 2.1, 4) * .035 * Math.min(1, d * 2) + noise(x * 9, z * 9, 2) * .006 + noise(x * 31, z * 31, 7) * .0022 + noise(x * 90, z * 90, 3) * .0008 * (1 - far)
      + far * .25 * (1 + noise(x * .2, z * .2, 8)) - Math.exp(-d * d * 60) * .012 + (tall ? THREE.MathUtils.smoothstep(-z, .08, .34) * .11 : 0)
  }
  ground(height, 2, -40, 1.6, 640, 520)
  const flame = lantern(LX, height(LX, LZ) - .006, LZ, .5)
  lamp(flame, FLAME, tall ? .4 : .5, 0, true)
  const rest = (dx: number, z: number, r: number, m: THREE.Material, sink: number, tilt: number, bands = false) => { const b = bauble(r, m, bands); b.position.set(LX + dx, height(LX + dx, z) + r * (1 - sink), z); b.rotation.set(tilt * .6, tilt * 2, tilt); scene.add(b) }
  if (tall) { rest(.3, .1, .036, wineGlass, .3, -1.0); rest(-.31, .13, .03, blackGlass, .3, 1.1, true) } else { rest(.17, .15, .038, wineGlass, .3, -1.0); rest(.235, .05, .03, goldSatin, .35, .9); rest(-.13, .19, .032, blackGlass, .3, 1.1, true) }
  year(tall ? .56 : .64, NX, tall ? .02 : -.02, tall ? 0 : .1, height)
  wire(NX - (tall ? .36 : .5), NX + (tall ? .36 : .36), tall ? 22 : 28, x => (tall ? .15 : .13) + Math.sin(x * 11) * .022 + Math.sin(x * 23 + 1) * .01, height)
  lamp(V(NX - .35, .5, .6), SET_A, .03); lamp(V(NX + .3, .12, .9), SET_B, .012) // a soft glow from beside the camera, so that the gold is not a silhouette
  // a cut fir branch in the snow
  const cut = bough(.42, 900, .021, .0013, .45, true)
  for (const [x, z, ry, rz, k] of tall ? [[.2, .16, -.3, .05, .7], [-.2, .18, 3.4, .03, .7]] : [[.08, .19, -.3, .05, .7], [.14, -.04, -.1, .12, .7], [-.86, -.1, 3.3, .04, .9]]) {
    const g = new THREE.Group(); g.position.set(LX + x, height(LX + x, z) + .02, z); g.rotation.set(0, ry, rz); g.scale.setScalar(k); scene.add(g)
    add(cut.green, needleMat, 0, 0, 0, g); if (cut.snow) add(cut.snow, treeSnow, 0, 0, 0, g)
  }
  const at = (x: number, z: number, h: number, n?: number): Tree => ({ x, z, y: height(x, z) - .1, h, n })
  const near = [at(2.5, -4.6, 3.9, 230), at(-2.6, -6, 4.6, 230), at(.45, -8.2, 5.2, 210)]
  firs(near, MID)
  firs([at(-5.6, -8, 5.5), at(5.4, -7.6, 6), at(-1.6, -12, 6.5), at(3.2, -12, 7), at(-7.5, -13, 8), at(8, -13, 8), at(-4.4, -16, 8.5), at(1.2, -17, 9), at(6, -18, 9), at(-10, -19, 10), at(11, -20, 10)], farKinds())
  near.forEach((t, i) => treeLights(t, 9, [120, 140, 130][i], .026, 6.5))
  setup = { eye: V(0, .25, 2.3), look: V(0, tall ? .33 : .2, 0), fov: tall ? 34 : 27, focus: 2.28, lens: .026, moon: V(-.75, .55, -.65), moonlight: .55, sky: .034, haze: '#0f1116', fog: .035, span: 13, mirror: V(NX, .14, .22), exposure: 2.1, warm: 1, shiftX: 0, shiftY: eve ? (tall ? -.3 : -.22) : 0 }
} else if (shot === 'valley') {
  const height = (x: number, z: number) => {
    const d = Math.abs(x - Math.sin(z * .06) * 3), side = THREE.MathUtils.smoothstep(d, 2, 22)
    return side * 3.2 + noise(x * .08, z * .08) * 1.6 * side + noise(x * .4, z * .4, 3) * .16 + noise(x * 1.6, z * 1.6, 5) * .04 + noise(x * 7, z * 7, 6) * .008 + THREE.MathUtils.smoothstep(-z, 45, 150) * 14
  }
  ground(height, 6, -190, 12, 600, 560)
  const HX = tall ? 1 : 4.6, HZ = -37, house = new THREE.Group(); house.position.set(HX, height(HX, HZ) - .15, HZ); house.rotation.y = -.5; scene.add(house)
  const kept = seed
  // Old, weathered logs: greyish, with grain and cracks along their length, and no two quite the same colour.
  const grain = document.createElement('canvas'); grain.width = 256; grain.height = 512
  const pen = grain.getContext('2d')!; pen.fillStyle = '#b5aca2'; pen.fillRect(0, 0, 256, 512)
  for (let i = 0; i < 900; i++) { const v = rand(255, 40); pen.fillStyle = `rgba(${v},${v * .94},${v * .87},${rand(.32, .06)})`; pen.fillRect(rand(256), rand(512, -200), rand(3, .6), rand(420, 60)) }
  const bark = new THREE.CanvasTexture(grain); bark.colorSpace = THREE.SRGBColorSpace; bark.wrapS = bark.wrapT = THREE.RepeatWrapping; bark.repeat.set(2, 1); bark.anisotropy = 8
  const logs = ['#6b6058', '#574e47', '#7a6e63', '#4b443f', '#62564c'].map(color => new THREE.MeshStandardMaterial({ color, map: bark, bumpMap: bark, bumpScale: 3, roughness: .92 })), dark = new THREE.MeshStandardMaterial({ color: '#3a302a', map: bark, roughness: .9 })
  const wood = () => logs[Math.floor(rand(logs.length - .01))]
  const w = 6.6, d = 5, hh = 2.5, pitch = .78, peak = Math.tan(pitch) * w / 2
  for (let i = 0; i < 11; i++) for (const s of [-1, 1]) { add(new THREE.CylinderGeometry(.13, .13, w + .5, 12).rotateZ(Math.PI / 2), wood(), 0, .13 + i * .235, s * d / 2, house); add(new THREE.CylinderGeometry(.13, .13, d + .5, 12).rotateX(Math.PI / 2), wood(), s * w / 2, .25 + i * .235, 0, house) }
  add(new THREE.BoxGeometry(w - .1, hh, d - .1), dark, 0, hh / 2, 0, house)
  add(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, peak)]), { depth: d, bevelEnabled: false }), wood(), 0, hh, -d / 2, house)
  for (let y = .1; y < peak - .25; y += .235) for (const s of [-1, 1]) add(new THREE.CylinderGeometry(.13, .13, w * (1 - y / peak) + .1, 12).rotateZ(Math.PI / 2), wood(), 0, hh + y, s * (d / 2 - .02), house)
  const slope = w / 2 / Math.cos(pitch) + .7
  for (const s of [-1, 1]) {
    const side = new THREE.Group(); side.position.set(0, hh + peak + .1, 0); side.rotation.z = -s * pitch; house.add(side)
    add(new THREE.BoxGeometry(slope, .12, d + 1.3), dark, s * slope / 2, 0, 0, side)
    const cover = new RoundedBoxGeometry(slope + .25, .5, d + 1.6, 12, .24), p = cover.attributes.position
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + noise(p.getX(i) * .9, p.getZ(i) * .9, s) * .16)
    cover.computeVertexNormals(); add(cover, treeSnow, s * slope / 2, .3, 0, side)
  }
  add(new THREE.BoxGeometry(.8, 2.4, .8), new THREE.MeshStandardMaterial({ color: '#4c4340', roughness: .95 }), 1.7, hh + peak + .1, -.8, house); add(drift(.52, .22, .52), treeSnow, 1.7, hh + peak + 1.35, -.8, house)
  house.updateMatrixWorld()
  const windowAt = (x: number, y: number, z: number, ry: number, ww: number, wh: number) => {
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; house.add(g)
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 2.6, .95) })); g.add(glow); bulbs.push({ set: FLAME, mesh: glow })
    for (const [a, b, c, e] of [[ww + .2, .1, 0, wh / 2], [ww + .2, .1, 0, -wh / 2], [.1, wh, ww / 2, 0], [.1, wh, -ww / 2, 0], [.06, wh, 0, 0], [ww, .06, 0, 0]]) add(new THREE.BoxGeometry(a, b, .12), dark, c, e, .03, g)
    g.updateMatrixWorld(); lamp(g.localToWorld(V(0, -.1, .9)), FLAME, 9, 16)
  }
  for (const x of [-1.9, 1.9]) windowAt(x, 1.35, d / 2 + .17, 0, 1.05, 1.05)
  windowAt(0, hh + .95, d / 2 + .14, 0, .8, .8); windowAt(-w / 2 - .17, 1.35, 0, -Math.PI / 2, 1.05, 1.05)
  add(new THREE.BoxGeometry(1.05, 2, .12), dark, 0, 1, d / 2 + .15, house)
  seed = kept // so the forest stays the same whatever the cabin looks like
  const at = (x: number, z: number, h: number, n = 230): Tree => ({ x, z, y: height(x, z) - .3, h, w: rand(.27, .21), n })
  const trees = [at(-7.5, -17, 11, 330), at(9.5, -19, 12, 330), at(-4.5, -29, 9, 300), at(13, -31, 14, 300), at(-12, -26, 14, 300), at(HX + 6.5, -44, 13), at(HX - 7, -45, 11)]
  firs(trees, MID)
  const wood2: Tree[] = []
  for (let i = 0; i < 105; i++) { const z = -rand(150, 46), s = rand() > .5 ? 1 : -1, x = Math.sin(z * .06) * 3 + s * (rand(1) * (12 - z * .55) + (z > -60 ? 9 : 1.5)); wood2.push(at(x, z, rand(17, 9), 95)) }
  firs(wood2, farKinds())
  treeLights({ ...trees[2], h: 9, w: .262 }, 10, 260, .024, 16)
  setup = { eye: V(0, height(0, 5) + 1.75, 5), look: V(0, 3.2, -30), fov: tall ? 40 : 27, focus: 34, lens: .03, moon: V(.8, .55, -.1), moonlight: 1.7, sky: .085, haze: '#171a21', fog: .0125, span: 48, mirror: V(HX, 4, HZ + 8), exposure: 2, warm: 1, shiftY: tall ? .13 : .2 }
} else {
  const branch = [bough(.75, 1500, .024, .0017, .85, true), bough(.5, 1500, .023, .0017, .8, true)]
  const hang = (i: number, x: number, y: number, z: number, ry: number, rz: number, k = 1) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.set(rand(.3, -.3), ry, rz); g.scale.setScalar(k); scene.add(g); add(branch[i].green, needleMat, 0, 0, 0, g); add(branch[i].snow!, sparkle(treeSnow.clone(), .003, .0015), 0, 0, 0, g) }
  const sx = tall ? .5 : 1
  for (let i = 0; i < (tall ? 7 : 13); i++) { const x = (-.85 + i * .145) * sx * (tall ? 2 : 1); hang(i % 2, x - .25, .255 + noise(i * .7, 2) * .05 + rand(.03, -.02), -.06 + rand(.07, -.1), rand(.35, -.35) + (i % 3 === 0 ? Math.PI : 0) - .15, rand(.02, -.2), rand(1.1, .85)) }
  const list: [number, number, number, number, THREE.Material, boolean][] = tall
    ? [[-.11, -.03, .02, .062, wineGlass, false], [.09, -.1, -.03, .05, goldSatin, false], [-.02, -.2, -.1, .042, blackGlass, true]]
    : [[-.46, -.02, -.02, .058, goldSatin, false], [-.22, -.065, .03, .072, wineGlass, false], [.02, -.01, -.06, .048, blackGlass, true], [.25, -.055, .02, .066, goldSatin, false], [.5, -.02, -.03, .06, wineGlass, true]]
  for (const [x, y, z0, r, m, bands] of list) { const z = z0 - .09; const b = bauble(r, m, bands); b.position.set(x, y, z); b.rotation.y = rand(3); scene.add(b); const len = (tall ? .9 : .24) - (y + r * 1.3); /* on a tall picture the threads leave through the top */ add(new THREE.CylinderGeometry(tall ? .0005 : .0007, tall ? .0005 : .0007, len, 6), string, x, y + r * 1.33 + len / 2, z) }
  const height = (x: number, z: number) => -1.15 + noise(x * .4, z * .4) * .25
  ground(height, 1, -45, 2, 240, 200)
  const at = (x: number, z: number, h: number): Tree => ({ x, z, y: height(x, z) - .1, h })
  const mids = [at(-2.1, -4.6, 3.8), at(1.9, -4.2, 3.6), at(.1, -6.5, 4.8), at(-4.6, -7, 5), at(4.6, -7, 5.2)]
  firs([...mids, at(-7, -11, 7), at(7, -11, 7), at(-2.4, -11, 7), at(2.7, -12, 7.5), at(0, -16, 9), at(-6, -17, 9), at(6, -17, 9)], farKinds())
  mids.forEach(t => treeLights(t, 7, 84, .024, 6.5))
  lamp(V(-.7, .35, .75), SET_A, .32); lamp(V(.75, .2, .7), SET_B, .3)
  setup = { eye: V(0, .02, 1.05), look: V(0, .05, 0), fov: tall ? 34 : 27, focus: 1.11, lens: .012, moon: V(-.6, .62, .42), moonlight: .75, sky: .05, haze: '#0f1116', fog: .035, span: 9, mirror: V(0, -.03, .02), exposure: 2.1, warm: 1 }
}

// ---- Light from the sky and the moon
const c = setup, haze = new THREE.Color(c.haze)
const directional = () => { const l = new THREE.DirectionalLight('#fff', 1), s = l.shadow.camera; l.castShadow = true; l.shadow.mapSize.set(3072, 3072); s.left = s.bottom = -c.span; s.right = s.top = c.span; s.near = 1; s.far = c.span * 6; l.shadow.bias = -.0006; l.shadow.normalBias = c.span * .0009; scene.add(l, l.target); return l }
const moon = directional(), sky = directional()
moon.color.set('#dfe4ec'); sky.color.set('#c3cad8')
const centre = shot === 'valley' ? V(0, 2, -26) : shot === 'lantern' || eve ? V(0, 0, -5) : V(0, 0, -3)
const dome = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { haze: { value: haze }, moonAt: { value: c.moon.clone().normalize() } },
  vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: 'varying vec3 d; uniform vec3 haze, moonAt; void main(){ vec3 n = normalize(d); float up = clamp(n.y, 0., 1.); gl_FragColor = vec4(mix(haze, vec3(.0026, .0028, .0038), pow(up, .42)) + vec3(.72, .78, .9) * .045 * pow(max(dot(n, moonAt), 0.), 7.), 0.); }' }))
dome.position.copy(c.eye); scene.add(dome)
const fog = new THREE.FogExp2(0, c.fog); scene.fog = fog

const camera = new THREE.PerspectiveCamera(c.fov, W / H, .05, 400), cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
const eyes = new THREE.CubeCamera(.03, 300, cube); eyes.position.copy(c.mirror); scene.add(eyes)
const pmrem = new THREE.PMREMGenerator(renderer)

function setPass(pass: number) {
  moon.visible = sky.visible = dome.visible = pass === 0
  fog.color.copy(pass === 0 ? haze : new THREE.Color(0))
  waxLit.value = pass === FLAME ? 1 : 0
  for (const l of lamps) l.light.visible = l.set === pass
  for (const b of bulbs) { const m = b.mesh.material as THREE.MeshBasicMaterial; m.userData.on ??= m.color.clone(); m.color.copy(b.set === pass ? m.userData.on : new THREE.Color(0)); if (b.set !== 0) b.mesh.visible = b.set === pass }
  const all: THREE.Object3D[] = []; scene.traverse(o => { if (o instanceof THREE.Mesh && glossy.includes(o.material as THREE.MeshStandardMaterial)) all.push(o) })
  if (pass === 0) aim(1)
  for (const o of all) o.visible = false
  eyes.update(renderer, scene)
  for (const o of all) o.visible = true
  const env = pmrem.fromCubemap(cube.texture).texture
  for (const m of glossy) { m.envMap = env; m.envMapIntensity = 1.6; m.needsUpdate = true }
}

function aim(i: number) {
  const put = (l: THREE.DirectionalLight, d: THREE.Vector3) => { l.target.position.copy(centre); l.position.copy(centre).addScaledVector(d.normalize(), c.span * 3); l.target.updateMatrixWorld() }
  const soft = .035
  put(moon, c.moon.clone().normalize().add(V((halton(i, 11) - .5) * soft, (halton(i, 13) - .5) * soft, (halton(i, 17) - .5) * soft))); moon.intensity = c.moonlight
  const y = .04 + .96 * halton(i, 5), a = halton(i, 7) * 6.2832, r = Math.sqrt(1 - y * y)
  put(sky, V(Math.cos(a) * r, y, Math.sin(a) * r)); sky.intensity = c.sky * 6.2832
}

// ---- Averaging
const target = (type: THREE.TextureDataType, w = W, h = H) => new THREE.WebGLRenderTarget(w, h, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
const one = target(THREE.HalfFloatType), flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), sheet = new THREE.Scene(); sheet.add(quad)
const pass = (fragment: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms, vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `varying vec2 u; ${fragment}` })
const sum = pass('uniform sampler2D a, b; void main(){ gl_FragColor = texture2D(a, u) + min(texture2D(b, u), vec4(60.)); }', { a: { value: null }, b: { value: one.texture } })
const run = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => { quad.material = m; renderer.setRenderTarget(to); renderer.render(sheet, flat) }
const px = new Uint8Array(4), gl = renderer.getContext()
const note = document.getElementById('note')!

let tris = 0
const GUIDE = -1
/** Paints every surface with the way it faces and what it is, instead of its colour. */
function setGuide() {
  const made = new Map<number, THREE.Material>()
  const paint = (kind: number) => {
    const m = made.get(kind) ?? (kind === 0 ? new THREE.MeshBasicMaterial({ color: new THREE.Color(.5, .5, 0), fog: false, side: THREE.DoubleSide }) : new THREE.MeshNormalMaterial({ side: THREE.DoubleSide }))
    if (kind !== 0) m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('normalize( normal ) * 0.5 + 0.5, diffuseColor.a', `normalize(normal).xy * .5 + .5, ${kind.toFixed(2)}, 1.`) }
    m.customProgramCacheKey = () => `guide${kind}`
    made.set(kind, m); return m
  }
  const lit = new Set<THREE.Object3D>(bulbs.map(b => b.mesh))
  scene.traverse(o => { if (lit.has(o)) o.visible = false; else if (o instanceof THREE.Mesh) o.material = paint(o === dome ? 0 : o.userData.kind ?? .25) })
}

async function gather(p: number, n: number) {
  if (p === GUIDE) setGuide(); else setPass(p)
  let a = target(THREE.FloatType), b = target(THREE.FloatType)
  renderer.setRenderTarget(a); renderer.setClearColor(0, 0); renderer.clear()
  const right = V(), up = V(), look = c.look.clone().sub(c.eye).normalize()
  camera.position.copy(c.eye); camera.lookAt(c.look); camera.updateMatrixWorld(); right.setFromMatrixColumn(camera.matrixWorld, 0); up.setFromMatrixColumn(camera.matrixWorld, 1)
  for (let i = 1; i <= n; i++) {
    if (p === 0) aim(i)
    const r = Math.sqrt(halton(i, 2)) * c.lens, t = halton(i, 3) * 6.2832, dx = Math.cos(t) * r, dy = Math.sin(t) * r
    camera.position.copy(c.eye).addScaledVector(right, dx).addScaledVector(up, dy)
    camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(c.eye, c.eye.clone().add(look), V(0, 1, 0)))
    // The lens moves but the plane in focus stays still.
    const near = camera.near, h = Math.tan(c.fov * Math.PI / 360) * near, w = h * W / H, kx = -dx * near / c.focus + ((halton(i, 19) - .5) / W + (c.shiftX ?? 0)) * 2 * w, ky = -dy * near / c.focus + ((halton(i, 23) - .5) / H + (c.shiftY ?? 0)) * 2 * h
    camera.projectionMatrix.makePerspective(-w + kx, w + kx, h + ky, -h + ky, near, camera.far); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    renderer.setRenderTarget(one); renderer.setClearColor(0, 1); renderer.render(scene, camera); tris = renderer.info.render.triangles; if (gl.isContextLost()) throw new Error(`context lost at ${p} ${i}, ${tris}`)
    sum.uniforms.a.value = a.texture; run(sum, b); [a, b] = [b, a]
    { renderer.setRenderTarget(one); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.HALF_FLOAT, new Uint16Array(4)); note.textContent = `${shot} ${p} ${i}/${n}, ${Math.round(tris / 1e5) / 10} M triangles${gl.isContextLost() ? ', context lost' : ''}`; await new Promise(r => setTimeout(r, 60)) } // leaves the computer usable meanwhile
  }
  b.dispose()
  if (p === GUIDE) { const plain = target(THREE.HalfFloatType); run(pass('uniform sampler2D a; uniform float k; void main(){ gl_FragColor = texture2D(a, u) * k; }', { a: { value: a.texture }, k: { value: 1 / n } }), plain); return plain.texture }
  // Glare: bright spots spill a little light around them, as in a real lens.
  const blur = 'uniform sampler2D a; uniform vec2 d; void main(){ vec4 s = vec4(0.); float w = 0.; for (int i = -24; i <= 24; i++) { float k = exp(-float(i * i) / 180.); s += texture2D(a, u + d * float(i)) * k; w += k; } gl_FragColor = s / w; }'
  const glares: THREE.Texture[] = []
  let from: THREE.Texture = a.texture
  for (const size of [2, 6, 18]) {
    const w = Math.ceil(W / size), h = Math.ceil(H / size), x = target(THREE.HalfFloatType, w, h), y = target(THREE.HalfFloatType, w, h)
    const m = pass(blur, { a: { value: from }, d: { value: new THREE.Vector2(.6 / w, 0) } })
    if (from === a.texture) { const scaled = pass('uniform sampler2D a; uniform float k; void main(){ gl_FragColor = texture2D(a, u) * k; }', { a: { value: from }, k: { value: 1 / n } }), s = target(THREE.HalfFloatType); run(scaled, s); m.uniforms.a.value = s.texture }
    run(m, x); const m2 = pass(blur, { a: { value: x.texture }, d: { value: new THREE.Vector2(0, .6 / h) } }); run(m2, y); glares.push(y.texture); from = y.texture
  }
  const joined = target(THREE.HalfFloatType)
  run(pass('uniform sampler2D a, g1, g2, g3; uniform float k; void main(){ gl_FragColor = vec4(texture2D(a, u).rgb * k * .9 + texture2D(g1, u).rgb * .05 + texture2D(g2, u).rgb * .045 + texture2D(g3, u).rgb * .04, texture2D(a, u).a * k); }', { a: { value: a.texture }, g1: { value: glares[0] }, g2: { value: glares[1] }, g3: { value: glares[2] }, k: { value: 1 / n } }), joined)
  a.dispose()
  return joined.texture
}

const film = `
  vec3 aces(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
  vec3 srgb(vec3 x){ return mix(x * 12.92, 1.055 * pow(max(x, 0.), vec3(1. / 2.4)) - .055, step(.0031308, x)); }`
async function save(name: string) {
  const blob = await new Promise<Blob>(done => canvas.toBlob(b => done(b!), 'image/webp', name.includes('light') ? .86 : .84))
  if (SAVE) await fetch(`${SAVE}/${name}.webp`, { method: 'POST', body: blob })
  return blob.size
}

/** Where each digit stands in the picture (left, top, right, bottom, from 0 to 1), and the part around them that is kept. */
function digitBoxes() {
  const look = c.look.clone().sub(c.eye).normalize(), eye = new THREE.PerspectiveCamera(c.fov, W / H, .05, 400)
  eye.position.copy(c.eye); eye.lookAt(c.eye.clone().add(look)); eye.updateMatrixWorld()
  const round = (v: number) => Math.round(v * 1e4) / 1e4
  const boxes = digitParts.map((m, i) => {
    let box = [9, 9, -9, -9]
    for (const part of [m, digitSnow[i]]) { part.updateWorldMatrix(true, false); const p = part.geometry.attributes.position, used = part.geometry.index ? [...part.geometry.index.array] : [...Array(p.count).keys()]
      for (const k of used) { const v = V().fromBufferAttribute(p, k).applyMatrix4(part.matrixWorld).project(eye), x = v.x * .5 + .5 - (c.shiftX ?? 0), y = .5 - v.y * .5 + (c.shiftY ?? 0); box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] } }
    return box.map(round)
  })
  const px = Math.max(.03, .05 * H / W), all = [Math.min(...boxes.map(b => b[0])) - px, Math.min(...boxes.map(b => b[1])) - .035, Math.max(...boxes.map(b => b[2])) + px, Math.max(...boxes.map(b => b[3])) + .035]
  // Whole pixels, so that the pieces lie exactly over the pictures.
  const cut = [Math.floor(all[0] * W), Math.floor(all[1] * H), Math.ceil(all[2] * W), Math.ceil(all[3] * H)]
  return { boxes, cut }
}

async function main() {
  await new Promise(r => setTimeout(r, 200))
  const start = performance.now(), size = tall ? 'tall' : 'wide'
  const done = async (text: string) => { note.textContent = `done in ${Math.round((performance.now() - start) / 1000)} s ${text}`; document.title = 'done'; if (SAVE) await fetch(`${SAVE}/${shot}-${size}.txt`, { method: 'POST', body: note.textContent }) }
  if (ONLY) {
    const { boxes, cut: [x0, y0, x1, y1] } = digitBoxes(), out: Record<string, number> = {}
    const piece = async (name: string, fragment: string, uniforms: Record<string, THREE.IUniform>) => {
      renderer.setSize(x1 - x0, y1 - y0, false)
      run(pass(`${film} uniform vec4 cut; vec2 at(){ return cut.xy + u * cut.zw; } ${fragment}`, { ...uniforms, cut: { value: new THREE.Vector4(x0 / W, 1 - y1 / H, (x1 - x0) / W, (y1 - y0) / H) } }), null)
      out[name] = await save(`${shot}-${size}-${name}`)
    }
    if (ONLY === 'guide') {
      const a = { value: await gather(GUIDE, N) }
      await piece('guide', 'uniform sampler2D a; void main(){ gl_FragColor = vec4(texture2D(a, at()).rgb, 1.); }', { a })
      renderer.setSize(Math.round(W / 2), Math.round(H / 2), false)
      run(pass('uniform sampler2D a; void main(){ gl_FragColor = vec4(vec3(1. - smoothstep(.15, .23, texture2D(a, u).b)), 1.); }', { a }), null); out.sky = await save(`${shot}-${size}-sky`)
    } else {
      const s = { value: await gather(0, N) }, e = { value: c.exposure }
      await piece('bare', 'uniform sampler2D s; uniform float e; void main(){ gl_FragColor = vec4(srgb(aces(texture2D(s, at()).rgb * e)), 1.); }', { s, e })
      const f = { value: await gather(FLAME, Math.ceil(N * .6)) }, a = { value: await gather(SET_A, Math.ceil(N * .8)) }, b = { value: await gather(SET_B, Math.ceil(N * .8)) }
      await piece('barelight', 'uniform sampler2D f, a, b; uniform float e; void main(){ gl_FragColor = vec4(srgb(aces((texture2D(f, at()).rgb + texture2D(a, at()).rgb + texture2D(b, at()).rgb) * e)), 1.); }', { f, a, b, e })
    }
    return done(JSON.stringify({ boxes, cut: [x0 / W, y0 / H, (x1 - x0) / W, (y1 - y0) / H].map(v => Math.round(v * 1e5) / 1e5), out }))
  }
  const base = await gather(0, N), flame = await gather(FLAME, Math.ceil(N * .6)), a = await gather(SET_A, Math.ceil(N * .8)), b = await gather(SET_B, Math.ceil(N * .8))
  const out: Record<string, number> = {}
  run(pass(`${film} uniform sampler2D a; uniform float e; void main(){ gl_FragColor = vec4(srgb(aces(texture2D(a, u).rgb * e)), 1.); }`, { a: { value: base }, e: { value: c.exposure } }), null)
  out.base = await save(`${shot}-${size}-base`)
  const lights = { f: { value: flame }, a: { value: a }, b: { value: b }, s: { value: base }, e: { value: c.exposure } }
  const warm = `${film} uniform sampler2D s, f, a, b; uniform float e; vec3 w(){ return srgb(aces((texture2D(f, u).rgb + texture2D(a, u).rgb + texture2D(b, u).rgb) * e)); }`
  run(pass(`${warm} void main(){ gl_FragColor = vec4(w(), 1.); }`, lights), null)
  out.light = await save(`${shot}-${size}-light`)
  // Shown together for checking, as the site mixes them.
  run(pass(`${warm} void main(){ vec3 k = srgb(aces(texture2D(s, u).rgb * e)); gl_FragColor = vec4(1. - (1. - k) * (1. - w()), 1.); }`, lights), null)
  out.check = await save(`check-${shot}-${size}`)
  renderer.setSize(Math.round(W / 4), Math.round(H / 4), false)
  run(pass(`uniform sampler2D f, a, b; void main(){ vec3 w = vec3(texture2D(f, u).r, texture2D(a, u).r, texture2D(b, u).r) + .0004; gl_FragColor = vec4(w / (w.x + w.y + w.z), 1.); }`, lights), null)
  out.mask = await save(`${shot}-${size}-mask`)
  if (shot === 'valley') { // white where there is open sky, for the fireworks
    renderer.setSize(Math.round(W / 2), Math.round(H / 2), false)
    run(pass('uniform sampler2D a; void main(){ gl_FragColor = vec4(vec3(1. - texture2D(a, u).a), 1.); }', { a: { value: base } }), null)
    out.sky = await save(`${shot}-${size}-sky`)
  }
  note.textContent = `done in ${Math.round((performance.now() - start) / 1000)} s ${JSON.stringify(out)}`
  document.title = 'done'; if (SAVE) await fetch(`${SAVE}/${shot}-${size}.txt`, { method: 'POST', body: note.textContent + ` ${Math.round(tris / 1e5) / 10} M triangles, ${gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL)}` })
}
void px
main().catch(e => { note.textContent = `failed ${e?.stack ?? e}`; document.title = 'failed'; if (SAVE) void fetch(`${SAVE}/${shot}-${tall ? 'tall' : 'wide'}.txt`, { method: 'POST', body: note.textContent }) })