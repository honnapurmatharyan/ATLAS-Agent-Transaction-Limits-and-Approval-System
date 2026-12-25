// The winter night behind ATLAS: a snowman, trees, presents, "2027" in gold balloons, falling snow and
// fireworks. Everything is made here from simple shapes; nothing is downloaded.
//
// Speed: the ground, trees, presents and the snowman's body never move, so they are drawn once and kept as a flat
// picture for each place. Each frame only copies that picture and draws the few things that move in front of it.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type SceneMode = 'login' | 'home' | 'page' | 'about'
/** Places to look at. They stand far apart in one snowy world; scrolling the home page moves between them. */
type View = 'login' | 'home' | 'cabin' | 'porch' | 'baubles'
const PLACE: Record<View, number> = { login: 0, home: 0, cabin: 60, porch: 60, baubles: 120 }

const STILL = 0, MOVING = 1, SKY = 2, SPARKS = 3 // layers
const GOLD = '#e2b558', WINE = '#8c1c33', SNOW = '#f3ede8'
const LIGHTS = ['#ffcf70', '#ff5a5f', '#fff1d0', '#5fd08a']

// The same "random" numbers every time, so the picture is always the one that was designed.
let seed = 7
const rand = (from = 0, to = 1) => { seed = (seed * 16807) % 2147483647; return from + (to - from) * (seed / 2147483647) }

const groundAt = (x: number, z: number) => {
  const far = Math.max(0, -z - 3)
  return Math.sin(x * .55 + 1) * .1 + Math.cos(z * .6 + x * .25) * .09 + far * .1 + Math.sin(x * .3 + z * .2) * far * .07
}

/** Round glowing or snowy dots, drawn in one go. `move` is GLSL that may change `p` (position), `size` and `glow`. */
function dots(points: { at: number[]; size: number; color: string; phase: number }[], move: string, additive: boolean, soft: number) {
  const g = new THREE.BufferGeometry(), c = new THREE.Color()
  g.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(p => p.at), 3))
  g.setAttribute('tint', new THREE.Float32BufferAttribute(points.flatMap(p => c.set(p.color).toArray()), 3))
  g.setAttribute('info', new THREE.Float32BufferAttribute(points.flatMap(p => [p.size, p.phase]), 2))
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { time: { value: 0 }, scale: { value: 1 } },
    vertexShader: `attribute vec3 tint; attribute vec2 info; uniform float time, scale; varying vec3 vTint; varying float vGlow;
      void main(){ vec3 p = position; float size = info.x, phase = info.y, glow = 1.; ${move}
        vec4 view = modelViewMatrix * vec4(p, 1.); vTint = tint; vGlow = glow;
        gl_PointSize = size * scale / -view.z; gl_Position = projectionMatrix * view; }`,
    fragmentShader: `varying vec3 vTint; varying float vGlow;
      void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = pow(max(0., 1. - d), ${soft.toFixed(1)}) * vGlow;
        if (a < .004) discard; gl_FragColor = vec4(vTint, a); }`,
  })
  const mesh = new THREE.Points(g, m)
  mesh.frustumCulled = false
  return mesh
}

/** A tree of drooping, ragged tiers with snow lying on them. */
function treeGeometry(height: number, detail: number) {
  const tiers = 6, parts: THREE.BufferGeometry[] = []
  const green = new THREE.Color('#2f6a4a'), dark = new THREE.Color('#123024'), snow = new THREE.Color(SNOW), mix = new THREE.Color()
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1), radius = height * (.33 - .25 * t), tall = height * .3
    const cone = new THREE.ConeGeometry(radius, tall, detail, 7, true).toNonIndexed()
    const p = cone.attributes.position, colors: number[] = [], turn = rand(0, 6)
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k), a = Math.atan2(z, x), low = .5 - y / tall
      const ragged = 1 + low * (.13 * Math.sin(a * 9 + turn) + .06 * Math.sin(a * 17 + turn * 2))
      p.setXYZ(k, x * ragged, y - low * low * tall * .22 + low * .05 * height * Math.sin(a * 9 + turn) * .5 + height * (.17 + .14 * i), z * ragged)
      const lying = Math.sin(a * 5 + turn * 3) * .5 + Math.sin(a * 11 + low * 9) * .35 + (low > .72 ? .5 : -.35)
      mix.copy(dark).lerp(green, low).lerp(snow, THREE.MathUtils.smoothstep(lying, .35, .75) * .9)
      colors.push(mix.r, mix.g, mix.b)
    }
    cone.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    parts.push(cone)
  }
  const all = mergeGeometries(parts)!
  all.computeVertexNormals()
  return all
}

const DIGITS: Record<string, [number, number][]> = {
  2: [[-.42, .5], [-.3, .78], [0, .9], [.32, .76], [.4, .45], [.2, .08], [-.12, -.34], [-.42, -.74], [-.4, -.84], [-.1, -.85], [.45, -.85]],
  0: [[0, .9], [.34, .66], [.45, 0], [.34, -.66], [0, -.9], [-.34, -.66], [-.45, 0], [-.34, .66]],
  7: [[-.44, .84], [0, .85], [.36, .85], [.42, .74], [.28, .4], [.04, -.2], [-.14, -.86]],
}

/** A shiny glass bauble on a gold cap, its string ending at the origin. */
function bauble(color: string, r: number, drop: number, env: THREE.Texture | null, gold: THREE.Material) {
  const g = new THREE.Group()
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number) => { const m = new THREE.Mesh(geometry, material); m.position.y = y; g.add(m); return m }
  add(new THREE.SphereGeometry(r, 36, 24), new THREE.MeshStandardMaterial({ color, metalness: .85, roughness: .13, envMap: env, envMapIntensity: 1.35 }), -drop - r)
  add(new THREE.TorusGeometry(r * 1.002, r * .022, 6, 48).rotateX(Math.PI / 2), gold, -drop - r)
  for (const y of [.36, -.36]) add(new THREE.TorusGeometry(r * .935, r * .012, 5, 48).rotateX(Math.PI / 2), gold, -drop - r + r * y)
  add(new THREE.CylinderGeometry(r * .17, r * .2, r * .2, 20), gold, -drop + r * .04)
  add(new THREE.TorusGeometry(r * .09, r * .022, 8, 20), gold, -drop + r * .2)
  if (drop > .3) add(new THREE.CylinderGeometry(.008, .008, drop - r * .28, 5), gold, -(drop - r * .28) / 2)
  return g
}

function candyCane(size: number) {
  const curve = new THREE.CatmullRomCurve3([[0, -1], [0, -.3], [0, .35], [.07, .62], [.28, .76], [.49, .62], [.54, .38]].map(([x, y]) => new THREE.Vector3(x * size, y * size, 0)))
  const tube = new THREE.TubeGeometry(curve, 110, .105 * size, 12), colors: number[] = [], c = new THREE.Color()
  for (let i = 0; i <= 110; i++) for (let j = 0; j <= 12; j++) c.set(Math.sin((i / 110 * 9 + j / 12) * Math.PI * 2) > .1 ? '#b3122c' : '#fff6ee').toArray(colors, colors.length)
  tube.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const g = new THREE.Group(), material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .22 })
  g.add(new THREE.Mesh(tube, material))
  for (const t of [0, 1]) { const end = new THREE.Mesh(new THREE.SphereGeometry(.105 * size, 16, 12), new THREE.MeshStandardMaterial({ color: t ? '#b3122c' : '#fff6ee', roughness: .22 })); end.position.copy(curve.getPoint(t)); g.add(end) }
  return g
}

function starShape(outer: number, inner: number, depth: number) {
  const star = new THREE.Shape()
  for (let i = 0; i < 10; i++) { const r = i % 2 ? inner : outer, a = i * Math.PI / 5; star[i ? 'lineTo' : 'moveTo'](Math.sin(a) * r, Math.cos(a) * r) }
  return new THREE.ExtrudeGeometry(star, { depth, bevelEnabled: true, bevelSize: outer * .08, bevelThickness: outer * .12, bevelSegments: 3 })
}

/** Small ornaments for the page itself, photographed once from 3D models and handed to the CSS as pictures. */
export function makeOrnaments() {
  const canvas = document.createElement('canvas'), px = 176
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setSize(px, px, false); renderer.toneMapping = THREE.ACESFilmicToneMapping
  const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(new RoomEnvironment(), .03).texture
  const gold = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: .22 })
  const camera = new THREE.PerspectiveCamera(20, 1, .1, 20); camera.position.z = 6.4
  const globe = new THREE.Group()
  globe.add(new THREE.Mesh(new THREE.SphereGeometry(.78, 48, 32), new THREE.MeshPhysicalMaterial({ color: '#8c1c33', metalness: .55, roughness: .2, clearcoat: 1 })))
  for (let i = 0; i < 4; i++) globe.add(new THREE.Mesh(new THREE.TorusGeometry(.79, .022, 10, 64).rotateY(i * Math.PI / 4), gold))
  for (const [y, r] of [[0, .79], [.42, .67], [-.42, .67]]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(r, .02, 10, 64).rotateX(Math.PI / 2), gold); ring.position.y = y; globe.add(ring) }
  const orbit = new THREE.Mesh(new THREE.TorusGeometry(1.0, .045, 14, 80).rotateX(1.25), gold); globe.add(orbit)
  globe.rotation.set(.35, .5, -.41)
  const star = new THREE.Mesh(starShape(.95, .42, .12), gold); star.rotation.set(-.15, .4, .1)
  const cane = candyCane(1); cane.position.x = -.25; cane.rotation.z = .12
  const put = (g: THREE.Object3D) => { g.position.y = 1; return g }
  const models: Record<string, THREE.Object3D> = { gold: put(bauble('#d9a441', .8, .22, null, gold)), wine: put(bauble('#a3142f', .8, .22, null, gold)), green: put(bauble('#1c7a4e', .8, .22, null, gold)), cane, star, globe }
  const scene = new THREE.Scene(), key = new THREE.DirectionalLight('#fff', 2.5)
  scene.environment = env; key.position.set(-2, 3, 4); scene.add(key)
  for (const [name, model] of Object.entries(models)) {
    scene.add(model); renderer.render(scene, camera); scene.remove(model)
    document.documentElement.style.setProperty(`--${name}-ornament`, `url(${canvas.toDataURL('image/webp', .92)})`)
  }
  document.documentElement.classList.add('ornaments')
  env.dispose(); pmrem.dispose(); renderer.dispose(); renderer.forceContextLoss()
}

export function startScene(canvas: HTMLCanvasElement, still: boolean) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: false, powerPreference: 'high-performance' })
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.autoClear = false
  let most = Math.min(window.devicePixelRatio, 1.25), ratio = 1

  seed = 7
  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog('#4a1526', 9, 34)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const reflections = pmrem.fromScene(new RoomEnvironment(), .04).texture
  const camera = new THREE.PerspectiveCamera(34, 1, .1, 120)

  const mat = (color: string, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: .85, ...more })
  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z); mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  // Sky
  const sky = new THREE.Mesh(new THREE.SphereGeometry(70, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 at; void main(){ at = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 at; void main(){ float h = clamp(at.y * 2.6, 0., 1.);
      vec3 c = mix(vec3(.36,.10,.17), vec3(.17,.045,.085), smoothstep(0., .4, h)); c = mix(c, vec3(.055,.03,.04), smoothstep(.3, 1., h)); gl_FragColor = vec4(c, 1.); }`,
  }))
  scene.add(sky)
  const stars = dots(Array.from({ length: 260 }, () => ({ at: [rand(-45, 45), rand(8, 38), -50], size: rand(.12, .34), color: '#fff0dc', phase: rand(0, 6) })), 'glow = .35 + .35 * sin(time * .8 + phase);', true, 2)
  scene.add(stars)

  // Light: a cool moon, a warm glow from the presents, and a wine red edge from behind.
  scene.add(new THREE.HemisphereLight('#b9b4d8', '#5a2030', 1.15))
  const moon = new THREE.DirectionalLight('#e6e6ff', 2.5)
  moon.position.set(-5, 8, 6); moon.castShadow = true
  moon.shadow.mapSize.set(2048, 2048); moon.shadow.bias = -.0006; moon.shadow.normalBias = .03; moon.shadow.radius = 5
  Object.assign(moon.shadow.camera, { left: -8, right: 8, top: 7, bottom: -4, near: 1, far: 26 })
  scene.add(moon)
  const rim = new THREE.DirectionalLight('#ff6f7f', 1.7); rim.position.set(6, 4, -7); scene.add(rim)
  const warm = new THREE.PointLight('#ffb547', 9, 9, 1.8); warm.position.set(-1.5, 1.1, 1.9); scene.add(warm)
  const warmRight = new THREE.PointLight('#ffb547', 8, 9, 1.8); warmRight.position.set(3.1, .9, 1.3); scene.add(warmRight)

  // Ground
  const PLACES = [0, 60, 120]
  for (const light of scene.children) if (light instanceof THREE.Light) light.layers.enableAll()
  scene.add(moon.target)
  const snowMat = mat(SNOW, { roughness: .95 })
  for (const at of PLACES) {
    const ground = new THREE.PlaneGeometry(at ? 58 : 90, 62, at ? 110 : 180, 124).rotateX(-Math.PI / 2).translate(at, 0, -9), gp = ground.attributes.position
    for (let i = 0; i < gp.count; i++) gp.setY(i, groundAt(gp.getX(i), gp.getZ(i)))
    ground.computeVertexNormals()
    add(scene, ground, snowMat).castShadow = false
  }

  // Snowman
  const man = new THREE.Group()
  man.position.y = groundAt(0, 0) - .12
  scene.add(man)
  const ball = (r: number) => {
    const g = new THREE.SphereGeometry(r, 56, 40), p = g.attributes.position, v = new THREE.Vector3()
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i)
      const n = v.clone().divideScalar(r)
      const bump = Math.sin(n.x * 7 + 1) * Math.sin(n.y * 6) * Math.sin(n.z * 8 + 2) * .018 + Math.sin(n.x * 19) * Math.sin(n.y * 23 + 1) * Math.sin(n.z * 17) * .006
      v.multiplyScalar(1 + bump); p.setXYZ(i, v.x, v.y * .95, v.z)
    }
    g.computeVertexNormals()
    return g
  }
  const body = mat('#fbf6f1', { roughness: .9 }), coal = mat('#17130f', { roughness: .45 }), black = mat('#15110f', { roughness: .6 })
  const wine = mat(WINE, { roughness: .75 }), gold = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: .24, envMap: reflections, envMapIntensity: 1.1 })
  add(man, ball(.95), body, 0, .82)
  add(man, ball(.68), body, 0, 1.98)
  for (const y of [1.75, 2.02, 2.27]) add(man, new THREE.SphereGeometry(.062, 16, 12), gold, 0, y, .655 - Math.abs(y - 1.98) * .2)

  const head = new THREE.Group()
  head.position.y = 2.86; man.add(head)
  add(head, ball(.48), body)
  for (const x of [-.165, .165]) {
    add(head, new THREE.SphereGeometry(.056, 16, 12), coal, x, .1, .43)
    add(head, new THREE.SphereGeometry(.014, 8, 6), new THREE.MeshBasicMaterial({ color: '#fff' }), x - .016, .125, .482).castShadow = false
  }
  for (let i = -3; i <= 3; i++) add(head, new THREE.SphereGeometry(.025, 10, 8), coal, i * .068, -.215 + i * i * .013, .425 - i * i * .0085)
  for (const x of [-.27, .27]) { const cheek = add(head, new THREE.CircleGeometry(.075, 20), new THREE.MeshBasicMaterial({ color: '#f2a4a8', transparent: true, opacity: .5 }), x, -.06, .395); cheek.rotation.y = x * 2.2; cheek.castShadow = false }
  add(head, new THREE.ConeGeometry(.066, .46, 18).rotateX(Math.PI / 2), mat('#ec7a26', { roughness: .6 }), 0, .01, .67)
  // Hat, tilted, with a wine band and snow on the brim
  const hat = new THREE.Group()
  hat.position.set(.03, .36, -.02); hat.rotation.z = -.13; head.add(hat)
  add(hat, new THREE.LatheGeometry([[0, 0], [.55, 0], [.58, .02], [.57, .05], [.35, .06], [.33, .3], [.37, .6], [.36, .63], [0, .64]].map(([x, y]) => new THREE.Vector2(x, y)), 48), black)
  add(hat, new THREE.CylinderGeometry(.345, .357, .13, 48, 1, true), wine, 0, .135)
  add(hat, new THREE.BoxGeometry(.13, .11, .03), gold, 0, .135, .35)
  add(hat, new THREE.SphereGeometry(.34, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .22, 1), snowMat, 0, .63)
  // Scarf with gold stripes
  const scarf = add(man, new THREE.TorusGeometry(.43, .125, 18, 56).rotateX(Math.PI / 2).scale(1, .95, 1), wine, 0, 2.5)
  const tail = new THREE.Group()
  tail.position.set(.25, 2.47, .52); tail.rotation.set(-.24, .3, .12); man.add(tail)
  add(tail, new THREE.BoxGeometry(.23, .85, .07, 1, 6), wine, 0, -.42)
  for (const y of [-.58, -.68, -.78]) add(tail, new THREE.BoxGeometry(.236, .035, .078), gold, 0, y)
  // Twig arms; the one on our right waves
  const bark = mat('#4b2f22')
  const twig = (from: THREE.Vector3, to: THREE.Vector3, r: number, parent: THREE.Object3D) => {
    const along = to.clone().sub(from), mesh = add(parent, new THREE.CylinderGeometry(r * .65, r, along.length(), 8), bark)
    mesh.position.copy(from).addScaledVector(along, .5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize())
  }
  const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z)
  const arm = (side: number) => {
    const g = new THREE.Group(); g.position.set(side * .58, 2.15, .1); man.add(g)
    twig(V(0, 0), V(side * .85, .42, .12), .038, g)
    for (const [x, y] of [[1.1, .66], [1.16, .45], [.9, .7]]) twig(V(side * .82, .405, .115), V(side * x, y, .16), .02, g)
    return g
  }
  arm(-1).rotation.z = .75
  const waving = arm(1)

  // Trees with lights
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95, side: THREE.DoubleSide })
  const glow: Parameters<typeof dots>[0] = []
  const near = [treeGeometry(4.6, 72), treeGeometry(3.6, 72)]
  for (const [x, z, which, size] of [[-3.1, -2.6, 1, 1], [4.6, -2.4, 0, 1.05], [2.2, -5.2, 0, 1], [-5.6, -4.4, 0, 1.05], [7.6, -3.4, 1, 1.2], [-8.6, -6, 0, 1.1],
    [55.4, -3.2, 0, 1], [52.6, -5, 1, 1.3], [64.9, -3.8, 0, 1.05], [68, -3, 1, 1.15], [49, -6.5, 0, 1.2], [71.5, -6, 0, 1.2]] as const) {
    const y = groundAt(x, z), h = (which ? 3.6 : 4.6) * size
    const tree = add(scene, near[which], treeMat, x, y, z); tree.scale.setScalar(size); tree.rotation.y = rand(0, 6)
    add(scene, new THREE.CylinderGeometry(.1, .13, h * .2, 10), bark, x, y + h * .06, z)
    for (let i = 0; i < 110; i++) {
      const t = i / 110, a = i * 1.03, r = h * (.335 - .29 * t)
      if (Math.sin(a) < -.15) continue // behind the tree
      glow.push({ at: [x + Math.cos(a) * r, y + h * (.13 + .8 * t), z + Math.sin(a) * r], size: .24, color: LIGHTS[i % 4], phase: rand(0, 6.3) })
    }
    add(scene, starShape(.24, .1, .05), gold, x, y + h * 1.03, z)
    glow.push({ at: [x, y + h * 1.03, z + .2], size: 1.5, color: '#ffc45a', phase: 0 })
  }
  const far = treeGeometry(4, 26), place = new THREE.Object3D()
  for (const at of PLACES) {
    const forest = new THREE.InstancedMesh(far, treeMat, 70)
    for (let i = 0; i < 70; i++) {
      const z = rand(-9, -27), x = at + rand(-1, 1) * (12 - z * .8)
      place.position.set(x, groundAt(x, z) - .1, z); place.rotation.y = rand(0, 6); place.scale.setScalar(rand(.8, 1.6)); place.updateMatrix(); forest.setMatrixAt(i, place.matrix)
    }
    scene.add(forest)
  }

  // Presents
  const present = (x: number, z: number, w: number, h: number, turn: number, paper: THREE.Material, ribbon: THREE.Material) => {
    const g = new THREE.Group(); g.position.set(x, groundAt(x, z) - .04, z); g.rotation.y = turn; scene.add(g)
    add(g, new THREE.BoxGeometry(w, h, w), paper, 0, h / 2)
    add(g, new THREE.BoxGeometry(w * 1.06, h * .2, w * 1.06), paper, 0, h * .93)
    add(g, new THREE.BoxGeometry(w * .17, h * 1.045, w * 1.075), ribbon, 0, h / 2); add(g, new THREE.BoxGeometry(w * 1.075, h * 1.045, w * .17), ribbon, 0, h / 2)
    for (const s of [-1, 1]) { const loop = add(g, new THREE.TorusGeometry(w * .16, w * .045, 10, 24).scale(1.25, .8, 1.6), ribbon, s * w * .17, h * 1.15); loop.rotation.z = s * .45 }
  }
  const bone = mat('#efe5d6', { roughness: .7 }), pine = mat('#1f4a37', { roughness: .7 })
  present(-1.5, .75, .72, .6, .4, wine, gold); present(-2.2, .15, .6, .86, -.3, pine, gold); present(-1.02, 1.35, .42, .36, -.5, bone, wine)
  present(1.75, .95, .66, .52, -.35, bone, wine); present(2.45, .5, .56, .74, .25, wine, gold)

  // 2027, as two rows of gold balloons on strings
  const balloons: THREE.Group[] = []
  ;['2', '0', '2', '7'].forEach((digit, i) => {
    const g = new THREE.Group(), points = DIGITS[digit].map(([x, y]) => V(x, y)), closed = digit === '0'
    const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, closed, 'centripetal'), 90, .19, 18, closed)
    add(g, tube, gold)
    if (!closed) for (const end of [points[0], points[points.length - 1]]) add(g, new THREE.SphereGeometry(.19, 20, 14), gold, end.x, end.y)
    add(g, new THREE.CylinderGeometry(.007, .007, 1.3, 5), bone, 0, -1.6).castShadow = false
    g.position.set(2.45 + (i % 2) * 1.12, i < 2 ? 4.3 : 2.5, -.9 + (i < 2 ? -.12 : 0)); g.scale.setScalar(.78)
    scene.add(g); balloons.push(g)
  })

  // A string of lights across the top
  const wire = new THREE.CatmullRomCurve3([-13, -8.6, -4.2, .2, 4.6, 9, 13].flatMap((x, i, all) => i ? [V((x + all[i - 1]) / 2, 4.75, -.4), V(x, 5.5, -.4)] : [V(x, 5.5, -.4)]))
  add(scene, new THREE.TubeGeometry(wire, 160, .014, 5), black).castShadow = false
  for (let i = 0; i <= 64; i++) {
    const p = wire.getPointAt(i / 64), color = LIGHTS[i % 4]
    add(scene, new THREE.SphereGeometry(.055, 12, 10).scale(1, 1.35, 1), new THREE.MeshBasicMaterial({ color }), p.x, p.y - .09, p.z).castShadow = false
    glow.push({ at: [p.x, p.y - .09, p.z + .05], size: .85, color, phase: rand(0, 6.3) })
  }
  // ---- The log cabin
  const cabin = new THREE.Group(), W = 3.8, D = 2.8, H = 1.75, PITCH = .66
  cabin.position.set(60, groundAt(60, -1.2) - .08, -1.2); cabin.rotation.y = -.42; scene.add(cabin)
  const log = mat('#7a4a2e', { roughness: .8 }), plank = mat('#5a3421', { roughness: .85 })
  const lit = new THREE.MeshBasicMaterial({ color: '#ffd285' })
  add(cabin, new THREE.BoxGeometry(W - .1, H, D - .1), plank, 0, H / 2)
  for (let i = 0; i < 8; i++) for (const s of [-1, 1]) {
    add(cabin, new THREE.CylinderGeometry(.125, .125, W + .5, 14).rotateZ(Math.PI / 2), log, 0, .12 + i * .22, s * D / 2)
    add(cabin, new THREE.CylinderGeometry(.125, .125, D + .5, 14).rotateX(Math.PI / 2), log, s * W / 2, .23 + i * .22, 0)
  }
  const peak = Math.tan(PITCH) * W / 2, gable = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, peak)])
  add(cabin, new THREE.ExtrudeGeometry(gable, { depth: D, bevelEnabled: false }), log, 0, H, -D / 2)
  const slope = W / 2 / Math.cos(PITCH) + .5
  for (const s of [-1, 1]) {
    const side = new THREE.Group(); side.position.set(0, H + peak + .06, 0); side.rotation.z = -s * PITCH; cabin.add(side)
    add(side, new THREE.BoxGeometry(slope, .1, D + .9), plank, s * slope / 2, 0)
    const cover = new RoundedBoxGeometry(slope + .16, .34, D + 1.1, 8, .16), p = cover.attributes.position
    for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k); p.setY(k, p.getY(k) + Math.sin(x * 3.1 + z * 2) * .035 + Math.sin(z * 5) * .025) }
    cover.computeVertexNormals(); add(side, cover, snowMat, s * slope / 2, .2)
  }
  const front = D / 2 + .13
  for (const x of [-1.2, 1.2]) {
    add(cabin, new THREE.PlaneGeometry(.72, .72), lit, x, 1.02, front + .02).castShadow = false
    for (const [w, h, dx, dy] of [[.86, .08, 0, .38], [.86, .08, 0, -.38], [.08, .84, -.39, 0], [.08, .84, .39, 0], [.045, .76, 0, 0], [.76, .045, 0, 0]]) add(cabin, new THREE.BoxGeometry(w, h, .09), bone, x + dx, 1.02 + dy, front + .05)
    add(cabin, new RoundedBoxGeometry(.98, .11, .2, 4, .05), snowMat, x, .58, front + .1)
  }
  add(cabin, new THREE.PlaneGeometry(.5, .5).rotateZ(Math.PI / 4), lit, 0, H + .62, front - .1).castShadow = false
  add(cabin, new RoundedBoxGeometry(.86, 1.42, .1, 3, .03), wine, 0, .74, front + .03)
  add(cabin, new THREE.SphereGeometry(.045, 14, 10), gold, .3, .7, front + .12)
  add(cabin, new THREE.TorusGeometry(.2, .065, 10, 26), pine, 0, 1.05, front + .13)
  for (let i = 0; i < 9; i++) add(cabin, new THREE.SphereGeometry(.028, 8, 6), i % 3 ? wine : gold, Math.sin(i * .7) * .2, 1.05 + Math.cos(i * .7) * .2, front + .2)
  add(cabin, new RoundedBoxGeometry(1.3, .16, .7, 4, .07), snowMat, 0, .05, front + .4)
  add(cabin, new THREE.BoxGeometry(.5, 1.3, .5), mat('#6d3a34'), 1.05, H + 1.35, -.5)
  add(cabin, new RoundedBoxGeometry(.64, .2, .64, 4, .09), snowMat, 1.05, H + 2.04, -.5)
  cabin.updateMatrixWorld()
  for (const s of [-1, 1]) for (let i = 0; i <= 11; i++) {
    const t = i / 11, p = cabin.localToWorld(V(s * t * (W / 2 + .38), H + peak - t * (W / 2 + .38) * Math.tan(PITCH) - .12, front + .42)), color = LIGHTS[i % 4]
    add(scene, new THREE.SphereGeometry(.05, 10, 8), new THREE.MeshBasicMaterial({ color }), p.x, p.y, p.z).castShadow = false
    glow.push({ at: [p.x, p.y, p.z + .05], size: .62, color, phase: rand(0, 6.3) })
  }
  for (const x of [-1.2, 1.2]) { const p = cabin.localToWorld(V(x, 1.02, front + .3)); glow.push({ at: [p.x, p.y, p.z], size: 2.3, color: '#c9822f', phase: x }) }
  const chimney = cabin.localToWorld(V(1.05, H + 2.15, -.5))
  const smoke = dots(Array.from({ length: 26 }, (_, i) => ({ at: chimney.toArray(), size: 1, color: '#d9c9cf', phase: i / 26 })),
    'float a = fract(time * .07 + phase); p += vec3(a * a * 1.6 + sin(time * .5 + phase * 9.) * .12 * a, a * 2.6, 0.); size = .35 + a * 1.5; glow = .2 * smoothstep(0., .1, a) * (1. - a);', false, 1)
  scene.add(smoke)
  // A lamp post, and presents by the path
  const lamp = V(62.95, groundAt(62.95, 1) - .05, 1)
  add(scene, new THREE.CylinderGeometry(.045, .07, 2.3, 12), black, lamp.x, lamp.y + 1.15, lamp.z)
  add(scene, new THREE.CylinderGeometry(.13, .1, .32, 6), lit, lamp.x, lamp.y + 2.45, lamp.z).castShadow = false
  add(scene, new THREE.ConeGeometry(.22, .2, 6), black, lamp.x, lamp.y + 2.7, lamp.z); add(scene, new THREE.SphereGeometry(.17, 16, 8, 0, 7, 0, 1.5).scale(1, .6, 1), snowMat, lamp.x, lamp.y + 2.72, lamp.z)
  glow.push({ at: [lamp.x, lamp.y + 2.45, lamp.z + .1], size: 3, color: '#ffb84d', phase: 1 })
  present(57.5, 1, .6, .5, .3, wine, gold); present(56.8, .5, .5, .72, -.2, pine, gold); present(62.1, 1.5, .5, .42, -.4, bone, wine)
  const disc = add(scene, new THREE.CircleGeometry(3, 48), new THREE.MeshBasicMaterial({ color: '#fff1da', fog: false }), 72, 14.5, -48), halo = dots([{ at: [72, 14.5, -47.5], size: 15, color: '#e9b98a', phase: 0 }], 'glow = .4;', true, 2)
  scene.add(halo)

  // ---- Baubles on a pine branch
  const branch = new THREE.CatmullRomCurve3([V(112.5, 4.75, -.3), V(116, 4.1, 0), V(120, 3.95, .1), V(124, 4.15, -.1), V(127.5, 4.8, -.4)])
  add(scene, new THREE.TubeGeometry(branch, 60, .06, 8), bark)
  const needles = new THREE.InstancedMesh(new THREE.ConeGeometry(.017, .5, 4).translate(0, .25, 0), new THREE.MeshStandardMaterial({ color: '#fff', roughness: .8 }), 5200)
  const up = V(0, 1), out = V(0, 0), tint = new THREE.Color()
  for (let i = 0; i < 5200; i++) {
    const t = rand(), a = rand(0, 6.283), along = branch.getTangent(t)
    out.set(0, Math.cos(a), Math.sin(a)).addScaledVector(along, rand(.35, 1.1) * (t < .5 ? 1 : -1)).normalize()
    place.position.copy(branch.getPoint(t)); place.quaternion.setFromUnitVectors(up, out); place.scale.setScalar(rand(.7, 1.35)); place.updateMatrix(); needles.setMatrixAt(i, place.matrix)
    needles.setColorAt(i, tint.set(Math.cos(a) > .5 && rand() > .62 ? '#eaf2ff' : ['#1f5a3d', '#2b7350', '#17452f'][i % 3]))
  }
  needles.castShadow = needles.receiveShadow = true; scene.add(needles)
  const hanging: THREE.Group[] = []
  // Their shine is worked out once on a small sphere and then only looked up, which keeps big baubles cheap to draw.
  const studio = new THREE.Scene(), eye = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 5), probe = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48)), key = new THREE.DirectionalLight('#ffe9cf', 2.2)
  eye.position.z = 3; key.position.set(-2, 3, 3); studio.add(probe, key, new THREE.AmbientLight('#fff', .5))
  const shines: THREE.WebGLRenderTarget[] = []
  function looked(material: THREE.Material) {
    const shine = new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType })
    probe.material = material; renderer.setRenderTarget(shine); renderer.clear(); renderer.render(studio, eye); renderer.setRenderTarget(null)
    shines.push(shine)
    return new THREE.MeshMatcapMaterial({ matcap: shine.texture })
  }
  const goldLook = looked(gold), looks = new Map<string, THREE.Material>()
  ;([[-4.9, .62, .9, '#1c7a4e'], [-3.15, .74, .55, '#d9a441'], [-1.35, .58, 1.25, '#a3142f'], [.35, .86, .6, '#d9a441'], [2.2, .6, 1.2, '#1c7a4e'], [3.75, .74, .5, '#a3142f'], [5.4, .58, 1, '#efe3d2']] as const).forEach(([x, r, drop, color], i) => {
    const b = bauble(color, r, drop, reflections, goldLook), ball = b.children[0] as THREE.Mesh
    if (!looks.has(color)) looks.set(color, looked(ball.material as THREE.Material))
    ball.material = looks.get(color)!; b.position.copy(branch.getPoint((x + 7.5) / 15)); b.position.x = 120 + x; b.position.z += .25 + (i % 2) * .3; scene.add(b); hanging.push(b)
  })
  for (const [x, size, turn] of [[-2.25, .62, .1], [1.35, .66, -.12], [4.6, .6, .1]]) { const c = candyCane(size); const holder = new THREE.Group(); c.position.set(-.28 * size, -.76 * size, 0); holder.add(c); holder.position.set(120 + x, 4 + x * x * .008, .35); holder.rotation.y = turn * 4; scene.add(holder); hanging.push(holder) }
  for (let i = 0; i < 80; i++) glow.push({ at: [120 + rand(-13, 13), rand(.4, 5.5), rand(-9, -5)], size: rand(.5, 1.3), color: LIGHTS[i % 4], phase: rand(0, 6.3) })

  const lights = dots(glow, 'glow = .62 + .38 * sin(time * 1.7 + phase);', true, 2.6)
  scene.add(lights)

  // Fireworks: three bursts take turns
  const sparks = dots(Array.from({ length: 3 * 130 }, (_, i) => {
    const up = rand(-1, 1), a = rand(0, 6.283), r = Math.sqrt(1 - up * up)
    return { at: [r * Math.cos(a), up, r * Math.sin(a)], size: rand(.3, .6), color: ['#ffd27a', '#ff7f8c', '#fff3d6'][Math.floor(i / 130)], phase: Math.floor(i / 130) }
  }), `float turn = time / 7.5 + phase / 3.; float age = fract(turn) * 2.6; float n = floor(turn) + phase * 5.;
    vec3 home = vec3(-11. + 21. * fract(sin(n * 12.98) * 43758.5), 11.5 + 4. * fract(sin(n * 78.2) * 1375.5), -26.);
    p = home + position * 4.2 * (1. - exp(-age * 3.)) - vec3(0., age * age * .7, 0.); glow = age < 1.7 ? smoothstep(0., .06, age) * pow(1. - age / 1.7, 1.5) * 1.1 : 0.;`, true, 1.8)
  scene.add(sparks)

  // Snow falls in the shader, so it costs the processor nothing.
  const snow = dots(Array.from({ length: 1500 }, () => ({ at: [rand(-11, 11), rand(0, 10), rand(-12, 6.5)], size: rand(.035, .085), color: '#ffffff', phase: rand(0, 6.3) })),
    `float speed = .45 + fract(phase * 3.7) * .5; p.y = mod(p.y - time * speed, 10.) - .6; p.x += sin(time * .5 + phase) * .45; p.z += cos(time * .4 + phase) * .3; glow = .85;`, false, .8)
  scene.add(snow)

  for (const part of [head, scarf, waving, tail, ...balloons, ...hanging, smoke, lights, snow]) part.traverse(o => o.layers.set(MOVING))
  sky.layers.set(SKY); stars.layers.set(SKY); disc.layers.set(SKY); halo.layers.set(SKY); disc.castShadow = false; sparks.layers.set(SPARKS)

  // Trees and ground are drawn into `picture`, put over the sky, and the result kept in `kept`.
  const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
  const sheetVertex = 'varying vec2 at; void main(){ at = uv; gl_Position = vec4(position.xy, 0., 1.); }'
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { picture: { value: picture.texture } }, vertexShader: sheetVertex,
    fragmentShader: `uniform sampler2D picture; varying vec2 at;
      void main(){ gl_FragColor = texture2D(picture, at); float cover = gl_FragColor.a; if (cover < .01) discard; gl_FragColor.rgb /= cover;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= cover; }`,
  }))
  const kept = new Map<View, THREE.FramebufferTexture>()
  const copy = new THREE.Mesh(sheet.geometry, new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: { kept: { value: null as THREE.Texture | null } }, vertexShader: sheetVertex,
    fragmentShader: 'uniform sampler2D kept; varying vec2 at; void main(){ gl_FragColor = vec4(texture2D(kept, at).rgb, 1.); }',
  }))
  sheet.frustumCulled = copy.frustumCulled = false
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  /** Point everything at a place, and draw its still picture if there is none yet. */
  function lookAt(view: View) {
    const to = goal(view), at = PLACE[view]
    camera.position.set(at + to.x, to.y, to.z); camera.lookAt(at + to.tx, to.ty, 0)
    for (const o of [sky, stars, sparks, snow]) o.position.x = at
    moon.position.x = at - 5; moon.target.position.x = at
    if (at === 60) { warm.position.set(58.9, 1.1, 1.7); warmRight.position.set(62.8, 2.2, 1.5) }
    else { warm.position.set(at - 1.5, 1.1, 1.9); warmRight.position.set(at + 3.1, .9, 1.3) }
    if (!kept.has(view)) {
      const shot = new THREE.FramebufferTexture(canvas.width, canvas.height)
      renderer.setRenderTarget(picture); renderer.setClearColor(0, 0)
      // Once with everything, so moving things cast shadows too; then only what stays still.
      camera.layers.set(STILL); camera.layers.enable(MOVING); renderer.shadowMap.needsUpdate = true; renderer.clear(); renderer.render(scene, camera)
      camera.layers.set(STILL); renderer.clear(); renderer.render(scene, camera)
      renderer.setRenderTarget(null); renderer.clear()
      camera.layers.set(SKY); renderer.render(scene, camera); renderer.render(sheet, flat)
      renderer.copyFramebufferToTexture(shot)
      kept.set(view, shot)
    }
    copy.material.uniforms.kept.value = kept.get(view)!
    camera.layers.set(MOVING); camera.layers.enable(SPARKS)
  }

  // ---- Camera
  let mode: SceneMode = 'login', view: View = 'login'
  function goal(view: View) {
    const narrow = camera.aspect < .9, middle = !narrow && camera.aspect < 1.35
    if (view === 'login') return narrow ? { x: 1.5, y: 1.9, z: 18.5, tx: 1.5, ty: .1 } : { x: -.3, y: 1.65, z: middle ? 13.5 : 11, tx: middle ? .2 : -.75, ty: 2.3 }
    if (view === 'cabin') return { x: .3, y: 2.3, z: narrow ? 17 : 12.5, tx: .3, ty: 2.1 }
    if (view === 'porch') return narrow ? { x: .3, y: 2.3, z: 20, tx: .3, ty: 4.7 } : { x: -2.4, y: 2.2, z: 13, tx: -2.7, ty: 1.9 }
    if (view === 'baubles') return { x: 0, y: 2.7, z: narrow ? 12 : 9.5, tx: 0, ty: 2.75 }
    return narrow ? { x: 1.5, y: 2.6, z: 18.5, tx: 1.5, ty: 3.1 } : { x: -2.1, y: 1.9, z: middle ? 16 : 13.6, tx: middle ? -1.5 : -2.25, ty: 2 }
  }

  // On the home page, openings between the products (.vista) each show a place. In between, the scene is dim.
  const vistas = document.getElementsByClassName('vista') as HTMLCollectionOf<HTMLElement>
  const root = document.documentElement
  let fade = 1, shown = '', time = 3
  function follow(passed: number) {
    let next: View = mode === 'login' ? 'login' : mode === 'about' ? 'porch' : 'home', light = 1, shade = 1
    if (mode === 'home') {
      const h = window.innerHeight
      let near = 1 - Math.min(1, window.scrollY / (h * .8))
      shade = near
      for (const el of vistas) {
        const box = el.getBoundingClientRect(), n = 1 - Math.min(1, Math.abs(box.top + box.height / 2 - h / 2) / (h * .8))
        if (n > near) { near = n; next = el.dataset.view as View; shade = 0 }
      }
      if (near === 0) next = view
      light = .42 + .58 * THREE.MathUtils.smoothstep(near, .08, .5)
    }
    if (next !== view) { view = next; fade = still ? 1 : 0; lookAt(view) }
    fade = Math.min(1, fade + passed * 2.5)
    const dim = (1 - light * fade).toFixed(2), key = dim + shade.toFixed(2)
    if (key !== shown) { shown = key; root.style.setProperty('--dim', dim); root.style.setProperty('--shade', shade.toFixed(2)) }
  }
  let mouseX = 0, mouseY = 0, lookX = 0, lookY = 0
  const onMove = (e: PointerEvent) => { mouseX = e.clientX / window.innerWidth * 2 - 1; mouseY = e.clientY / window.innerHeight * 2 - 1 }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight
    ratio = Math.min(most, Math.max(.75, Math.sqrt(2_000_000 / (w * h)))) // about full HD at most, however big the window
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false)
    camera.aspect = w / h; camera.updateProjectionMatrix()
    picture.setSize(Math.round(w * ratio), Math.round(h * ratio))
    for (const shot of kept.values()) shot.dispose()
    kept.clear()
    for (const d of [stars, lights, sparks, snow, smoke, halo]) d.material.uniforms.scale.value = h * ratio / (2 * Math.tan(camera.fov * Math.PI / 360))
    lookAt(view); draw(time, 0); ahead()
  }

  // Draw the other places while the page is idle, so that reaching them by scrolling never waits.
  let stopped = false, aheadTimer = 0
  function ahead() {
    window.clearTimeout(aheadTimer)
    aheadTimer = window.setTimeout(() => {
      const next = (['home', 'cabin', 'baubles', 'porch'] as const).find(v => !kept.has(v))
      if (stopped || !next) return
      lookAt(next); lookAt(view); draw(time, 0); ahead()
    }, 900)
  }

  function draw(time: number, step: number) {
    lookX += (mouseX - lookX) * Math.min(1, step * 1.6); lookY += (mouseY - lookY) * Math.min(1, step * 1.6)
    head.rotation.set(lookY * .22, lookX * .55 - .12, Math.sin(time * .7) * .025)
    // A few waves, then a rest.
    waving.rotation.z = .3 + Math.sin(time * 7) * .22 * THREE.MathUtils.smoothstep(Math.sin(time * .8), .1, .5)
    tail.rotation.z = .12 + Math.sin(time * 1.4) * .05
    balloons.forEach((b, i) => { b.rotation.set(0, Math.sin(time * .6 + i * 1.3) * .2 - .12, Math.sin(time * .8 + i) * .05); b.position.y = (i < 2 ? 4.3 : 2.5) + Math.sin(time * .9 + i * 1.7) * .05 })
    hanging.forEach((b, i) => { b.rotation.z = Math.sin(time * .9 + i * 1.9) * .055; if (i < 7) b.rotation.y = time * .25 + i })
    for (const d of [stars, lights, sparks, snow, smoke, halo]) d.material.uniforms.time.value = time
    renderer.clear()
    renderer.render(copy, flat); renderer.render(scene, camera)
  }

  let frame = 0, last = performance.now(), slow = 0, counted = 0
  renderer.shadowMap.autoUpdate = false
  resize()
  window.addEventListener('resize', resize)
  if (!still) window.addEventListener('pointermove', onMove, { passive: true })

  function tick(at: number) {
    frame = requestAnimationFrame(tick)
    // Behind other pages it is only a dim backdrop: half the frames are enough.
    if (mode === 'page' && at - last < 30) return
    const passed = Math.min(.05, (at - last) / 1000)
    if (mode !== 'page' && !document.hidden) { counted++; if (at - last > 24) slow++ }
    last = at; time += passed
    follow(passed)
    draw(time, 1 - Math.exp(-passed * 2.4))
    if (counted === 90) { // on a slow machine, draw fewer pixels instead of fewer frames
      if (slow > 40 && ratio > 1) { most = 1; resize() }
      counted = slow = 0
    }
  }
  const onScroll = () => { follow(1); draw(time, 0) }
  if (still) window.addEventListener('scroll', onScroll, { passive: true })
  else frame = requestAnimationFrame(tick)

  return {
    setMode(next: SceneMode) { if (next === mode) return; mode = next; follow(1); fade = 1; draw(time, 0) },
    /** Used when testing: milliseconds to draw one frame, waiting for the graphics card. */
    measure() { const t = performance.now(), gl = renderer.getContext(), px = new Uint8Array(4); for (let i = 0; i < 20; i++) { draw(time, 0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px) } return { ms: (performance.now() - t) / 20, triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, ratio } },
    stop() {
      stopped = true; cancelAnimationFrame(frame); window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', resize); window.removeEventListener('pointermove', onMove)
      scene.traverse(o => { if (o instanceof THREE.Mesh || o instanceof THREE.Points) { o.geometry.dispose(); (o.material as THREE.Material).dispose() } })
      picture.dispose(); for (const shine of shines) shine.dispose(); for (const shot of kept.values()) shot.dispose(); sheet.geometry.dispose(); sheet.material.dispose(); copy.material.dispose(); reflections.dispose(); pmrem.dispose(); renderer.dispose()
    },
  }
}
