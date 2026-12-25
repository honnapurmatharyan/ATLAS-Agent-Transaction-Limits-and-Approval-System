// Draws the emblem beside the ATLAS name: a black stone globe in brass rings.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

const save = new URLSearchParams(location.search).get('save')
const canvas = document.createElement('canvas'), renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true })
renderer.setSize(1024, 1024, false); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(20, 1, .1, 20); camera.position.z = 6.5
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .02).texture; scene.environmentIntensity = .75
const key = new THREE.DirectionalLight('#fff1d8', 4); key.position.set(-2.5, 4, 4); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.normalBias = .01
Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5 }); scene.add(key)
const brass = new THREE.MeshStandardMaterial({ color: '#c79c58', metalness: 1, roughness: .22 }), stone = new THREE.MeshPhysicalMaterial({ color: '#0d0c0d', roughness: .28, clearcoat: 1, clearcoatRoughness: .08 })
const globe = new THREE.Group(); globe.rotation.set(.32, .45, -.41); scene.add(globe)
const add = (g: THREE.BufferGeometry, m: THREE.Material, y = 0) => { const o = new THREE.Mesh(g, m); o.position.y = y; o.castShadow = o.receiveShadow = true; globe.add(o); return o }
add(new THREE.SphereGeometry(.7, 128, 96), stone)
for (let i = 0; i < 3; i++) add(new THREE.TorusGeometry(.708, .016, 16, 200).rotateY(i * Math.PI / 3), brass)
for (const y of [0, .38, -.38]) add(new THREE.TorusGeometry(Math.sqrt(.5 - y * y), .016, 16, 200).rotateX(Math.PI / 2), brass, y)
add(new THREE.TorusGeometry(.98, .038, 24, 240).rotateX(1.2), brass)
add(new THREE.CylinderGeometry(.03, .03, 1.7, 24), brass); for (const y of [.86, -.86]) add(new THREE.SphereGeometry(.06, 32, 24), brass, y)
renderer.render(scene, camera)
const small = document.createElement('canvas'); small.width = small.height = 256
const paper = small.getContext('2d')!; paper.imageSmoothingQuality = 'high'; paper.drawImage(canvas, 0, 0, 256, 256)
small.toBlob(async b => { if (save) await fetch(`${save}/mark.webp`, { method: 'POST', body: b }); document.title = 'done' }, 'image/webp', .92)
document.body.append(small)