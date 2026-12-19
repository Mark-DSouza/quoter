// Galaxy Scene — a Riotters R&D experiment · https://riotters.com
// Adapted from the "Code for your site" HTML export at https://riotters.dev/galaxy-scene.
// Quoter supplies the clock and hourly settings, reusing the same GPU resources.
import * as THREE from 'three/webgpu'
import { BATCH, PARTICLES, ribbonBatch, splitParticles } from './ribbons.js'

const {
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp,
  cos,
  exp,
  float,
  fract,
  hash,
  instanceIndex,
  vertexIndex,
  length,
  max,
  min,
  mix,
  positionGeometry,
  select,
  sin,
  smoothstep,
  sqrt,
  TWO_PI,
  uint,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  pass,
  Fn,
  passTexture,
  Loop,
  texture,
  luminance,
  uniformArray,
  add,
  int,
  array,
  context,
} = THREE.TSL

// ── Tuning ────────────────────────────────────────────────────────────────
/** Surface profiles, in the order the shader selects them. */
const SHAPES = ['wave', 'bowl', 'ripples', 'whirlpool']
const WAVE = 0
const WAVE_LEAN = 1.25
const SEGMENTS = 6
const TANGENT_STEP = 0.0015
const MIN_PIXELS = 2
const SURFACE_RINGS = 110
const SURFACE_SEGMENTS = 220
const SURFACE_REACH = 1.6
const SURFACE_INSET = 0.06
const STAR_DISTANCE = 150

// ── Uniforms ──────────────────────────────────────────────────────────────
function createUniforms() {
  return {
    time: uniform(0),
    clock: uniform(0),
    pixel: uniform(0.001),
    outer: uniform(12),
    hole: uniform(1.5),
    depth: uniform(5),
    steepness: uniform(2.6),
    arms: uniform(6),
    turns: uniform(1.6),
    swirlCurve: uniform(3.4),
    spread: uniform(2.6),
    thickness: uniform(0.06),
    shape: uniform(0),
    streak: uniform(0.016),
    size: uniform(0.006),
    brightness: uniform(0.45),
    fadeIn: uniform(0.85),
    color: uniform(new THREE.Color('#ecebe6')),
    edgeColor: uniform(new THREE.Color('#7d8ca3')),
    accent: uniform(new THREE.Color('#c79a7a')),
    variety: uniform(0.35),
    dotSeed: uniform(0),
    dotSize: uniform(4.5),
    starBrightness: uniform(1),
    background: uniform(new THREE.Color('#000000')),
  }
}

// ── Shape of the disk ─────────────────────────────────────────────────────
/** 0 out on the disk → 1 at the centre of the hole. */
function well(u, r) {
  return float(1).div(float(1).add(max(r, 1e-4).div(u.hole).pow(u.steepness)))
}

/** Height of the disk surface at a point of the disk plane, for the selected shape. */
function surfaceHeight(u, r, w = well(u, r)) {
  const rim = min(r.div(u.outer), 1)
  const k = u.steepness
  const sinkhole = w.negate()
  const ripple = sin(r.mul(2.4).sub(u.clock.mul(1.2))).mul(float(1).sub(rim)).mul(float(1).sub(w))
  const shapes = [
    sinkhole,
    max(float(1).sub(rim.mul(rim)), 1e-5).pow(k.div(2.4)).negate(),
    sinkhole.add(ripple.mul(0.07)),
    max(float(1).sub(rim), 1e-5).pow(k.div(3.6)).negate(),
  ]
  let h = shapes[shapes.length - 1]
  for (let i = shapes.length - 2; i >= 0; i--) h = select(u.shape.lessThan(i + 0.5), shapes[i], h)
  return h.mul(u.depth)
}

/** A point of the disk plane in the world, `offset` along the surface normal (Wave bends the sheet). */
function placeOnSurface(u, planar, offset) {
  const bendLine = u.hole.mul(2.2)
  const radius = u.hole.mul(2)
  const past = max(bendLine.sub(planar.y), 0)
  const phi = min(past.div(radius), WAVE_LEAN)
  const climb = max(past.sub(radius.mul(WAVE_LEAN)), 0)
  const bent = vec3(
    planar.x,
    radius.mul(float(1).sub(cos(phi))).add(climb.mul(Math.sin(WAVE_LEAN))),
    max(planar.y, bendLine).sub(radius.mul(sin(phi))).sub(climb.mul(Math.cos(WAVE_LEAN))),
  )
  const bentNormal = vec3(0, cos(phi), sin(phi))
  const crest = select(u.shape.equal(WAVE), exp(planar.x.div(u.outer.mul(0.55)).pow(2).negate()), float(0))
  const flat = vec3(planar.x, 0, planar.y)
  const normal = mix(vec3(0, 1, 0), bentNormal, crest).normalize()
  return mix(flat, bent, crest).add(normal.mul(offset))
}

// All four presets have zero lens deflection. Project the ribbons directly
// from view space instead of going back through world space for each vertex.
const toView = world => cameraViewMatrix.mul(vec4(world, 1)).xyz

/** Independent uniform randoms per particle (seeded, no buffers). */
const random = (seed, k) => hash(seed.add(uint(k * 1_000_003)))
const rnd = (k) => random(instanceIndex, k)

const pickAccent = (u, pick) => select(pick.lessThan(0.5), u.edgeColor, u.accent)

// ── The disk ──────────────────────────────────────────────────────────────
/** A ribbon template: x = along (0 tail → 1 head), y = side, z = cap; `columns` are [x, z]. */
function createRibbonMesh(u, columns, dots) {
  const { position, index, stride } = ribbonBatch(columns)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setIndex(index)
  return new THREE.Mesh(geometry, createDiskMaterial(u, dots, stride))
}

/** A streak: SEGMENTS pieces plus a half-width cap at each end. */
function createStreaks(u) {
  const columns = [[0, -1]]
  for (let i = 0; i <= SEGMENTS; i++) columns.push([i / SEGMENTS, 0])
  columns.push([1, 1])
  return createRibbonMesh(u, columns, false)
}

/** A dot: the two caps and no body — one quad. */
const createDots = u => createRibbonMesh(u, [[0, -1], [1, 1]], true)

/** Streaks and dots are two meshes over one pool of particles; a dot skips the streak's body and aim. */
function createDiskMaterial(u, dots, stride) {
  const lane = vertexIndex.div(uint(stride))
  const index = instanceIndex.mul(uint(BATCH)).add(lane)
  const seed = dots ? index.add(u.dotSeed.toUint()) : index
  // Clip only the unused slots in each mesh's last partial batch.
  const valid = dots ? seed.lessThan(uint(PARTICLES)) : seed.lessThan(u.dotSeed.toUint())
  const rnd = (k) => random(seed, k)

  const progress = fract(rnd(0).add(u.time))
  const arm = seed.toFloat().mod(u.arms).div(u.arms).mul(TWO_PI)
  const offsetAngle = rnd(1).mul(TWO_PI)
  const offset = vec2(cos(offsetAngle), sin(offsetAngle)).mul(rnd(2).mul(u.spread))
  const jitter = rnd(3).add(rnd(4)).sub(1)
  const windNorm = exp(u.swirlCurve).sub(1)
  const armScatter = rnd(21).sub(0.5).mul(TWO_PI).div(u.arms)

  const path = (p) => {
    const inward = float(1).sub(p)
    const theta = arm
      .add(u.turns.mul(TWO_PI).mul(exp(p.mul(u.swirlCurve)).sub(1)).div(windNorm))
      .add(armScatter.mul(smoothstep(0.5, 0.92, p)))
    const planar = vec2(cos(theta), sin(theta)).mul(u.outer.mul(inward)).add(offset.mul(inward))
    const r = length(planar)
    const w = well(u, r)
    const lift = jitter.mul(u.thickness).mul(float(1).sub(w))
    return { position: placeOnSurface(u, planar, surfaceHeight(u, r, w).add(lift)), w }
  }

  const t = positionGeometry.x
  const side = positionGeometry.y
  const cap = positionGeometry.z
  const p = dots ? progress : max(progress.sub(u.streak.mul(mix(0.3, 1.6, rnd(9))).mul(float(1).sub(t))), 0)
  const point = path(p)
  const here = toView(point.position)
  let dir = vec2(1, 0) // a dot is round: any direction will do
  if (!dots) {
    const forward = toView(path(p.add(TANGENT_STEP)).position).xy.sub(here.xy)
    dir = forward.div(max(length(forward), 1e-7))
  }
  const across = vec2(dir.y.negate(), dir.x)

  const wanted = u.size.mul(dots ? u.dotSize.mul(mix(0.45, 1.8, rnd(5).pow(2))) : mix(0.55, 1.45, rnd(5)))
  const px = u.pixel.mul(here.z.negate())
  const width = clamp(wanted, px.mul(MIN_PIXELS), px.mul(dots ? 18 : 3))
  const energy = min(wanted.div(width), 1)
  const halfWidth = width.mul(0.5)
  const view = vec3(here.xy.add(across.mul(side.mul(halfWidth))).add(dir.mul(cap.mul(halfWidth))), here.z)

  const w = point.w
  const fadeIn = smoothstep(0, u.fadeIn, p).pow(2)
  const throat = float(1).sub(smoothstep(0.1, 0.5, w))
  const twinkle = sin(u.clock.mul(mix(1.5, 4, rnd(10))).add(rnd(6).mul(TWO_PI))).mul(0.3).add(0.7)
  const glow = dots ? fadeIn.sqrt().mul(twinkle).mul(1.8) : fadeIn
  const near = smoothstep(0.08, 0.9, here.z.negate())
  const taper = dots ? float(1) : mix(0.12, 1, t)
  const variance = mix(0.3, 1, rnd(6).sqrt())
  const intensity = u.brightness.mul(glow).mul(throat).mul(energy).mul(variance).mul(near).mul(taper)

  const warmth = smoothstep(0.15, 0.7, p).mul(float(1).sub(smoothstep(0.12, 0.55, w)))
  const tint = mix(u.edgeColor, u.color, warmth)
  const accent = pickAccent(u, rnd(19))
  const coloured = rnd(20).lessThan(u.variety.mul(0.45))
  const color = mix(tint, accent, select(coloured, mix(0.6, 1, rnd(22)), float(0)))

  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Additive light with no depth writes needs no back-to-front sorting.
    // Draw both faces together instead of processing every vertex twice.
    forceSinglePass: true,
  })
  material.vertexNode = select(valid, cameraProjectionMatrix.mul(vec4(view, 1)), vec4(2, 2, 2, 1))
  const d = length(vec2(varying(cap), varying(side)))
  const d2 = d.mul(d)
  let shape
  if (dots) {
    const glowDisc = exp(d2.mul(-8)).add(exp(d2.mul(-2.5)).mul(0.4))
    shape = glowDisc.mul(float(1).sub(smoothstep(0.75, 1, d)))
  } else {
    const bell = max(float(1).sub(d2), 0)
    shape = bell.mul(bell).mul(0.62)
  }
  material.colorNode = vec4(varying(color.mul(intensity)), shape)
  return material
}

// ── The surface (hides what a solid vortex would hide) ────────────────────
function createSurfaceGeometry() {
  const position = []
  for (let i = 0; i <= SURFACE_RINGS; i++) {
    const r = (i / SURFACE_RINGS) ** 2
    for (let j = 0; j <= SURFACE_SEGMENTS; j++) {
      const a = (j / SURFACE_SEGMENTS) * Math.PI * 2
      position.push(Math.cos(a) * r, 0, Math.sin(a) * r)
    }
  }
  const index = []
  const row = SURFACE_SEGMENTS + 1
  for (let i = 0; i < SURFACE_RINGS; i++) {
    for (let j = 0; j < SURFACE_SEGMENTS; j++) {
      const a = i * row + j
      index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setIndex(index)
  return geometry
}

function createSurface(u) {
  const planar = positionGeometry.xz.mul(u.outer.mul(SURFACE_REACH))
  const r = max(length(planar), 1e-4)
  const inward = planar.mul(max(r.sub(SURFACE_INSET), 0).div(r))
  const outward = planar.mul(r.add(SURFACE_INSET).div(r))
  const lowest = min(surfaceHeight(u, length(planar)), min(surfaceHeight(u, length(inward)), surfaceHeight(u, length(outward))))
  const below = lowest.sub(u.thickness.mul(1.05)).sub(0.01)
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })
  material.positionNode = placeOnSurface(u, planar, below)
  material.colorNode = u.background
  const mesh = new THREE.Mesh(createSurfaceGeometry(), material)
  mesh.frustumCulled = false
  mesh.renderOrder = -1
  return mesh
}

// ── The sky ───────────────────────────────────────────────────────────────
function createStars(u) {
  const y = mix(-0.12, 1, rnd(11))
  const phi = rnd(12).mul(TWO_PI)
  const ring = sqrt(float(1).sub(y.mul(y)))
  const dirWorld = vec3(cos(phi).mul(ring), y, sin(phi).mul(ring))
  const view = toView(cameraPosition.add(dirWorld.mul(STAR_DISTANCE)))
  const pixel = u.pixel.mul(view.z.negate())
  const width = pixel.mul(mix(1.1, 2.6, rnd(13).pow(5)))
  const magnitude = mix(0.05, 1, rnd(14).pow(7))
  const twinkle = sin(u.clock.mul(mix(0.6, 2.4, rnd(15))).add(rnd(16).mul(TWO_PI))).mul(0.25).add(0.75)
  const horizon = smoothstep(-0.12, 0.04, y)
  const hot = rnd(18).lessThan(0.08)
  const tint = mix(u.color, pickAccent(u, rnd(19)), select(hot, float(0.85), rnd(17).mul(0.35)))
  const vColor = varying(tint.mul(magnitude.mul(twinkle).mul(horizon).mul(u.starBrightness)))

  const material = new THREE.SpriteNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  material.positionNode = cameraWorldMatrix.mul(vec4(view, 1)).xyz
  material.scaleNode = vec2(width, width)
  const d = uv().sub(0.5).length().mul(2)
  const core = clamp(float(1).sub(d), 0, 1)
  material.colorNode = vec4(vColor, core.mul(core))
  const sprite = new THREE.Sprite(material)
  sprite.frustumCulled = false
  return sprite
}

// ── Bloom: three's BloomNode (r187), defined on first use ─────────────────
let BloomNode = null

function defineBloom() {
  const { HalfFloatType, RenderTarget, Vector2, Vector3, Node, QuadMesh, NodeMaterial, RendererUtils, NodeUpdateType } =
    THREE
  const quadMesh = new QuadMesh()
  const size = new Vector2()
  const blurX = new Vector2(1, 0)
  const blurY = new Vector2(0, 1)
  let rendererState

  const highPass = Fn(({ input, threshold, smoothWidth }) => {
    const v = luminance(input.rgb)
    return mix(vec4(0), input, smoothstep(threshold, threshold.add(smoothWidth), v))
  })
  const lerpBloomFactor = Fn(
    ({ factor, radius }) => mix(factor, float(1.2).sub(factor), radius),
    { factor: 'float', radius: 'float', return: 'float' },
  )
  const target = () => {
    const rt = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType })
    rt.texture.generateMipmaps = false
    return rt
  }
  const MIPS = 5

  return class extends Node {
    static get type() {
      return 'BloomNode'
    }

    constructor(inputNode) {
      super('vec4')
      this.inputNode = inputNode
      this.strength = uniform(1)
      this.radius = uniform(0)
      this.threshold = uniform(0)
      this.smoothWidth = uniform(0.01)
      this.tints = Array.from({ length: MIPS }, () => new Vector3(1, 1, 1))
      this.horizontal = Array.from({ length: MIPS }, target)
      this.vertical = Array.from({ length: MIPS }, target)
      this.bright = target()
      this.highPassMaterial = null
      this.compositeMaterial = null
      this.blurMaterials = []
      this.blurTextures = this.vertical.map((rt) => texture(rt.texture))
      this.output = passTexture(this, this.horizontal[0].texture)
      this.updateBeforeType = NodeUpdateType.FRAME
    }

    getTextureNode() {
      return this.output
    }

    setSize(width, height) {
      let x = Math.floor(width * 0.5)
      let y = Math.floor(height * 0.5)
      this.bright.setSize(x, y)
      for (let i = 0; i < MIPS; i++) {
        this.horizontal[i].setSize(x, y)
        this.vertical[i].setSize(x, y)
        this.blurMaterials[i].invSize.value.set(1 / x, 1 / y)
        x = Math.floor(x / 2)
        y = Math.floor(y / 2)
      }
    }

    updateBefore({ renderer }) {
      rendererState = RendererUtils.resetRendererState(renderer, rendererState)
      const s = renderer.getDrawingBufferSize(size)
      this.setSize(s.width, s.height)
      renderer.setRenderTarget(this.bright)
      quadMesh.material = this.highPassMaterial
      quadMesh.render(renderer)
      let input = this.bright
      for (let i = 0; i < MIPS; i++) {
        const m = this.blurMaterials[i]
        quadMesh.material = m
        m.colorTexture.value = input.texture
        m.direction.value = blurX
        renderer.setRenderTarget(this.horizontal[i])
        quadMesh.render(renderer)
        m.colorTexture.value = this.horizontal[i].texture
        m.direction.value = blurY
        renderer.setRenderTarget(this.vertical[i])
        quadMesh.render(renderer)
        input = this.vertical[i]
      }
      renderer.setRenderTarget(this.horizontal[0])
      quadMesh.material = this.compositeMaterial
      quadMesh.render(renderer)
      RendererUtils.restoreRendererState(renderer, rendererState)
    }

    setup(builder) {
      const shared = context(builder.getSharedContext())
      this.highPassMaterial ??= new NodeMaterial()
      this.highPassMaterial.contextNode = shared
      this.highPassMaterial.fragmentNode = highPass({
        input: this.inputNode,
        threshold: this.threshold,
        smoothWidth: this.smoothWidth,
      })
      this.highPassMaterial.needsUpdate = true

      const kernels = [6, 10, 14, 18, 22]
      for (let i = 0; i < MIPS; i++) this.blurMaterials.push(this.blurMaterial(shared, kernels[i]))

      const factors = array([1, 0.8, 0.6, 0.4, 0.2])
      const tints = uniformArray(this.tints)
      const composite = Fn(() => {
        let sum = null
        for (let i = 0; i < MIPS; i++) {
          const c = lerpBloomFactor(factors.element(i), this.radius)
            .mul(vec4(tints.element(i), 1))
            .mul(this.blurTextures[i])
          sum = sum ? sum.add(c) : c
        }
        return sum.mul(this.strength)
      })
      this.compositeMaterial ??= new NodeMaterial()
      this.compositeMaterial.contextNode = shared
      this.compositeMaterial.fragmentNode = composite()
      this.compositeMaterial.needsUpdate = true
      return this.output
    }

    blurMaterial(shared, kernelRadius) {
      const coefficients = []
      const sigma = kernelRadius / 3
      for (let i = 0; i < kernelRadius; i++) {
        coefficients.push((0.39894 * Math.exp((-0.5 * i * i) / (sigma * sigma))) / sigma)
      }
      // Adjacent taps merged into single bilinear fetches.
      const centre = coefficients[0]
      const offsets = []
      const weights = []
      for (let i = 1; i < kernelRadius; i += 2) {
        const wa = coefficients[i]
        const wb = i + 1 < kernelRadius ? coefficients[i + 1] : 0
        offsets.push((i * wa + (i + 1) * wb) / (wa + wb))
        weights.push(wa + wb)
      }
      const colorTexture = texture(null)
      const gaussianOffsets = array(offsets)
      const gaussianWeights = array(weights)
      const invSize = uniform(new Vector2())
      const direction = uniform(new Vector2(0.5, 0.5))
      const uvNode = uv()
      const blur = Fn(() => {
        const sum = colorTexture.sample(uvNode).rgb.mul(centre).toVar()
        Loop({ start: int(0), end: int(offsets.length), type: 'int', condition: '<' }, ({ i }) => {
          const step = direction.mul(invSize).mul(gaussianOffsets.element(i))
          const a = colorTexture.sample(uvNode.add(step)).rgb
          const b = colorTexture.sample(uvNode.sub(step)).rgb
          sum.addAssign(add(a, b).mul(gaussianWeights.element(i)))
        })
        return vec4(sum, 1)
      })
      const material = new NodeMaterial()
      material.contextNode = shared
      material.fragmentNode = blur()
      material.needsUpdate = true
      material.colorTexture = colorTexture
      material.direction = direction
      material.invSize = invSize
      return material
    }

    dispose() {
      super.dispose()
      for (const rt of [...this.horizontal, ...this.vertical, this.bright]) rt.dispose()
      this.highPassMaterial?.dispose()
      this.compositeMaterial?.dispose()
      for (const m of this.blurMaterials) m.dispose()
    }
  }
}

function createBloom(input) {
  BloomNode ??= defineBloom()
  return new BloomNode(input)
}

// The reference wave and bowl views need different elevations to show the disc.
function settingsForHour(random, colors) {
  const shape = SHAPES[Math.floor(random() * SHAPES.length)]
  const wave = shape === 'wave'
  const bowl = shape === 'bowl'
  return {
    shape,
    speed: 0.019 + random() * 0.013,
    arms: 3 + Math.floor(random() * 4),
    turns: 1.5 + random() * 1.1,
    swirlCurve: 3.1 + random() * 0.8,
    spread: 1.8 + random() * 1.1,
    thickness: 0.06 + random() * 0.055,
    diskRadius: bowl ? 14.1 : 12,
    holeRadius: wave ? 1.15 : 1.3 + random() * 0.65,
    depth: wave ? 5.5 : 3.2 + random() * 1.6,
    steepness: 3.2 + random(),
    streak: 0.023 + random() * 0.016,
    dots: 0.35 + random() * 0.15,
    dotSize: 1.3 + random() * 1.1,
    size: 0.0075,
    brightness: 0.55,
    fadeIn: 0.67,
    background: colors[0],
    color: colors[2],
    edgeColor: colors[1],
    accent: '#b6acff',
    variety: 0.24 + random() * 0.34,
    starBrightness: 4,
    position: wave ? [-0.8, 0.45, 6.2] : [random() * 4 - 2, 4.4 + random() * 3, 11.5],
    target: wave ? [1.1, -0.1, 0.4] : [0, -1.4, 0],
  }
}

export async function create(onLost) {
  const renderer = new THREE.WebGPURenderer({ antialias: false, alpha: false })
  renderer.toneMapping = THREE.NeutralToneMapping
  await renderer.init()
  // WebGL 2 alone doesn't guarantee renderable RGBA16F bloom targets.
  // An incomplete framebuffer reports a GL error without throwing in JS.
  if (renderer.backend.isWebGLBackend) {
    const gl = renderer.getContext()
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
      renderer.dispose()
      return null
    }
  }
  renderer.onDeviceLost = onLost
  const camera = new THREE.PerspectiveCamera(61, 1, 0.01, 400)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color()
  const u = createUniforms()
  const surface = createSurface(u)
  const stars = createStars(u)
  stars.count = 12000
  const streaks = createStreaks(u)
  const dots = createDots(u)
  streaks.frustumCulled = dots.frustumCulled = false
  scene.add(surface, stars, streaks, dots)

  const scenePass = pass(scene, camera)
  const color = scenePass.getTextureNode('output')
  const glow = createBloom(color)
  glow.strength.value = 0.55
  glow.radius.value = 0.64
  glow.threshold.value = 0.12
  const pipeline = new THREE.RenderPipeline(renderer)
  pipeline.outputNode = color.add(glow)

  let speed
  function configure(random, colors, w, h) {
    const cfg = settingsForHour(random, colors)
    speed = cfg.speed
    camera.position.set(...cfg.position)
    camera.lookAt(...cfg.target)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5, 1600 / Math.max(w, h)))
    renderer.setSize(w, h, false)
    u.pixel.value = 2 / (camera.projectionMatrix.elements[5] * renderer.domElement.height)
    scene.background.set(cfg.background)
    u.outer.value = cfg.diskRadius
    u.hole.value = cfg.holeRadius
    u.shape.value = SHAPES.indexOf(cfg.shape)
    for (const key of ['depth', 'steepness', 'arms', 'turns', 'swirlCurve', 'spread', 'thickness',
      'streak', 'size', 'brightness', 'fadeIn', 'variety', 'dotSize', 'starBrightness']) {
      u[key].value = cfg[key]
    }
    for (const key of ['color', 'edgeColor', 'accent', 'background']) u[key].value.set(cfg[key])
    const counts = splitParticles(cfg.dots)
    dots.count = counts.dotBatches
    streaks.count = counts.streakBatches
    u.dotSeed.value = counts.streaks
    renderer.domElement.setAttribute('data-particles', counts.streaks + counts.dots)
  }

  return {
    canvas: renderer.domElement,
    configure,
    draw(seconds) {
      u.time.value = (seconds * speed) % 1
      u.clock.value = seconds
      pipeline.render()
    },
    dispose() {
      pipeline.dispose()
      glow.dispose()
      scenePass.dispose()
      for (const mesh of [surface, streaks, dots, stars]) {
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      renderer.dispose()
    },
  }
}
