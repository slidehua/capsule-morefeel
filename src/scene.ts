import * as T from 'three'
import { AudioController } from './audio'
import { CameraController } from './camera'
import { Capsule } from './capsule'
import { clamp, config, damp, smooth } from './config'
import { DissolveAnimation } from './dissolveAnimation'
import { FluidSimulation } from './fluidSimulation'
import { InteractionController } from './interaction'
import type { Phase } from './interaction'
import { makeShadow, makeTable, studioEnvironment } from './materials'
import { Paper } from './paper'
import { WaterContainer } from './waterContainer'
import { WaterPhysics } from './waterPhysics'

type Projection = { x: number; y: number }
type Hooks = { phase: (phase: Phase) => void; busy: (busy: boolean) => void; unavailable: () => void }
type Drag = { id: number; phase: Phase; x: number; y: number; start: T.Vector3; planeOffset: T.Vector3; gap: number; distance: number; rollSpan: number }
type Motion = { elapsed: number; seconds: number; draw: (p: number) => void; finish: () => void }

const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
const rollAngle = -Math.PI / 2
const yAxis = v(0, 1)
const assembledPaper = v(-.035, .01, .006)

export class Scene {
  readonly audio = new AudioController()
  private renderer: T.WebGLRenderer
  private world = new T.Scene()
  private lens = new CameraController()
  private paper = new Paper()
  private tank: WaterContainer
  private capsule: Capsule
  private fluid: FluidSimulation
  private physics: WaterPhysics
  private dissolve: DissolveAnimation
  private interaction: InteractionController
  private environment: T.WebGLRenderTarget
  private tableShadow = makeShadow(.23)
  private tankShadow = makeShadow(.33)
  private capsuleShadow = makeShadow(.36)
  private caustic = makeShadow(.65, true)
  private motion?: Motion
  private drag?: Drag
  private resizeObserver: ResizeObserver
  private width = 1
  private height = 1
  private frame = 0
  private now = 0
  private last = 0
  private dissolveElapsed = 0
  private rollTarget = 0
  private tintedGap = 0
  private dropTarget = v()
  private paperTarget = v()
  private target = v()
  private snap = true
  private editorVisible = true
  private mobile: boolean
  private reduced = matchMedia(config.camera.reducedMotionQuery).matches
  private ray = new T.Raycaster()
  private plane = new T.Plane()
  private resizeQueued = false
  private performanceTime = 0
  private performanceFrames = 0
  private dpi: number
  private slowed = false

  constructor(private canvas: HTMLCanvasElement, private editor: HTMLElement, private edge: HTMLElement, private hooks: Hooks) {
    const renderer = this.renderer = new T.WebGLRenderer({
      canvas, antialias: true, alpha: false, powerPreference: 'high-performance',
    })
    this.mobile = matchMedia('(pointer: coarse)').matches
    this.dpi = Math.min(devicePixelRatio || 1, this.mobile ? 1.55 : 1.75)
    renderer.setPixelRatio(this.dpi)
    renderer.transmissionResolutionScale = this.mobile ? .54 : .78
    renderer.outputColorSpace = T.SRGBColorSpace
    renderer.toneMapping = T.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.12
    this.world.background = new T.Color(config.colors.background)
    this.environment = studioEnvironment(renderer)
    this.world.environment = this.environment.texture
    this.world.environmentIntensity = .91
    this.world.add(new T.HemisphereLight(config.colors.key, config.colors.ambientGround, 1.67))
    const key = new T.DirectionalLight(config.colors.key, 2.04)
    key.position.set(-4, 6, 3)
    this.world.add(key)
    const fill = new T.DirectionalLight(config.colors.fill, .78)
    fill.position.set(5, 5, -4)
    this.world.add(fill)

    this.tank = new WaterContainer(this.mobile ? 72 : 112)
    this.capsule = new Capsule(this.mobile ? 45 : 72)
    this.fluid = new FluidSimulation(renderer, this.mobile ? config.fluid.mobileResolution : config.fluid.desktopResolution, this.mobile)
    this.physics = new WaterPhysics(this.tank.group, this.mobile ? 35 : 65)
    this.dissolve = new DissolveAnimation(this.tank.group, this.paper, this.capsule, this.fluid, this.mobile ? 36 : 68)
    this.tank.group.add(this.fluid.mesh)
    this.tankShadow.position.y = .004
    this.tableShadow.position.y = .006
    this.capsuleShadow.position.y = .008
    this.caustic.position.y = .011
    this.world.add(makeTable(config.colors.table), this.tankShadow, this.tableShadow, this.capsuleShadow,
      this.caustic, this.tank.group, this.paper.group, this.capsule.group)
    this.interaction = new InteractionController(hooks.phase)
    this.resizeObserver = new ResizeObserver(this.queueResize)
    this.resizeObserver.observe(canvas)
    canvas.addEventListener('pointerdown', this.onDown)
    canvas.addEventListener('pointermove', this.hover)
    canvas.addEventListener('webglcontextlost', this.contextLost)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    window.addEventListener('pointercancel', this.onCancel)
    window.addEventListener('blur', this.stopDrag)
    this.resize()
    this.frame = requestAnimationFrame(this.tick)
  }

  get phase() { return this.interaction.phase }
  get busy() { return this.interaction.busy }
  private contextLost = () => this.hooks.unavailable()

  private queueResize = () => { this.resizeQueued = true }
  private resize() {
    this.width = Math.max(1, this.canvas.clientWidth)
    this.height = Math.max(1, this.canvas.clientHeight)
    this.lens.resize(this.width, this.height, this.phase)
    this.renderer.setSize(this.width, this.height, false)
    this.resizeQueued = false
  }

  setDraft(text: string) {
    if (this.phase !== 'WRITING') return true
    this.paper.resizeText(text)
    this.audio.play('paper')
    return this.paper.fits(text)
  }

  prepareRoll(text: string) {
    if (this.phase !== 'WRITING' || !text.trim() || !this.paper.fits(text)) return false
    this.audio.unlock()
    this.paper.setInk(text.trimEnd())
    this.editorVisible = false
    this.interaction.advance('WRITING')
    return true
  }

  action() {
    this.audio.unlock()
    if (this.busy) return
    switch (this.phase) {
      case 'ROLLING': this.finishRoll(); break
      case 'INSERTING': this.insertPaper(); break
      case 'SEALING': this.sealCapsule(); break
      case 'DROPPING': this.assistDrop(); break
      case 'STILLNESS': this.reset(); break
    }
  }

  private startMotion(seconds: number, draw: Motion['draw'], finish: Motion['finish']) {
    this.hooks.busy(true)
    this.motion = { elapsed: 0, seconds: this.reduced ? seconds * .73 : seconds, draw, finish }
  }

  private advance(phase: Phase) {
    this.interaction.advance(phase)
    this.hooks.busy(false)
  }

  private finishRoll() {
    if (!this.interaction.lock('ROLLING')) return
    const start = this.paper.roll
    this.audio.play('roll')
    this.startMotion(config.duration.roll * (1 - .53 * start), p => {
      this.paper.roll = this.rollTarget = T.MathUtils.lerp(start, 1, p)
    }, () => this.advance('ROLLING'))
  }

  private insertedPose(position = assembledPaper) {
    this.capsule.group.updateMatrixWorld()
    this.paper.group.position.copy(this.capsule.group.localToWorld(position.clone()))
    this.paper.group.quaternion.copy(this.capsule.group.quaternion)
      .multiply(new T.Quaternion().setFromAxisAngle(v(0, 0, 1), rollAngle))
    this.paper.group.scale.copy(this.capsule.group.scale).multiplyScalar(this.rolledScale())
  }

  private rolledScale() { return Math.min(.67, 1.10 / this.paper.height) }

  private insertPaper() {
    if (!this.interaction.lock('INSERTING')) return
    const start = this.paper.group.position.clone()
    const startQ = this.paper.group.quaternion.clone()
    const capsule = this.capsule.group
    const finalQ = capsule.quaternion.clone().multiply(new T.Quaternion().setFromAxisAngle(v(0, 0, 1), rollAngle))
    this.audio.play('paper')
    this.startMotion(config.duration.insert, p => {
      const entrance = capsule.localToWorld(v(.54, .01, .006))
      const target = capsule.localToWorld(assembledPaper.clone())
      if (p < .55) {
        const part = smooth(0, .55, p)
        this.paper.group.position.lerpVectors(start, entrance, part)
        this.paper.group.position.y += Math.sin(part * Math.PI) * .47
      } else this.paper.group.position.lerpVectors(entrance, target, smooth(.55, 1, p))
      this.paper.group.quaternion.slerpQuaternions(startQ, finalQ, smooth(0, .58, p))
    }, () => this.advance('INSERTING'))
  }

  private sealCapsule() {
    if (!this.interaction.lock('SEALING')) return
    const start = this.tintedGap
    this.startMotion(config.duration.seal * (.6 + start * .4), p => {
      this.tintedGap = Math.max(-.025, start * (1 - p) - .055 * Math.sin(p * Math.PI) * smooth(.58, .89, p))
    }, () => {
      this.tintedGap = 0
      this.audio.play('seal')
      this.advance('SEALING')
    })
  }

  private assistDrop() {
    if (!this.interaction.lock('DROPPING')) return
    const start = this.capsule.group.position.clone()
    this.startMotion(config.duration.prepareDrop, p => {
      this.tank.group.updateMatrixWorld()
      const end = this.tank.group.localToWorld(v(-.20, config.glass.surface + .91, .21))
      this.capsule.group.position.lerpVectors(start, end, p)
      this.capsule.group.position.y += Math.sin(Math.PI * p) * .59
      this.capsule.group.rotation.z = -.14 - Math.sin(p * Math.PI) * .18
    }, () => this.startDrop())
  }

  private startDrop() {
    this.tank.group.updateMatrixWorld()
    this.physics.start(this.tank.group.worldToLocal(this.capsule.group.position.clone()))
    this.hooks.busy(true)
  }

  private reset() {
    this.paper.clear()
    this.paper.roll = this.paper.wave = this.rollTarget = 0
    this.editorVisible = true
    this.capsule.dissolve(0)
    this.physics.reset()
    this.dissolve.clear()
    this.tintedGap = .9
    this.tank.waveAge = 20
    this.advance('STILLNESS')
  }

  private project(point: T.Vector3): Projection {
    point.project(this.lens.camera)
    return { x: (point.x + 1) * this.width / 2, y: (1 - point.y) * this.height / 2 }
  }

  private pointer(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  private hits(event: PointerEvent, point: T.Vector3, radius: number) {
    const mouse = this.pointer(event)
    const pixel = this.project(point.clone())
    return Math.hypot(mouse.x - pixel.x, mouse.y - pixel.y) < radius
  }

  private hover = (event: PointerEvent) => {
    if (this.drag || this.busy) return
    this.canvas.style.cursor = this.hitCurrent(event) ? 'grab' : ''
  }

  private hitCurrent(event: PointerEvent) {
    const pad = this.mobile ? 62 : 47
    if (this.phase === 'ROLLING') return this.hits(event, this.paper.point(.97, .5, v()), pad)
    if (this.phase === 'INSERTING') return this.hits(event, this.paper.group.position, pad + 13)
    if (this.phase === 'SEALING') return this.hits(event, this.capsule.tinted.getWorldPosition(v()), pad + 8)
    return this.phase === 'DROPPING' && this.hits(event, this.capsule.group.position, pad + 13)
  }

  private onDown = (event: PointerEvent) => {
    if (this.hitCurrent(event)) this.startDrag(event)
  }

  private worldAt(event: PointerEvent, phase: Phase, anchor: T.Vector3) {
    const { x, y } = this.pointer(event), out = v()
    this.ray.setFromCamera(new T.Vector2(2 * x / this.width - 1, 1 - 2 * y / this.height), this.lens.camera)
    if (phase === 'DROPPING') this.plane.setFromNormalAndCoplanarPoint(v(0, 0, 1), anchor)
    else this.plane.setFromNormalAndCoplanarPoint(yAxis, anchor)
    return this.ray.ray.intersectPlane(this.plane, out) ?? anchor.clone()
  }

  startDrag(event: PointerEvent) {
    if (this.drag || this.busy || !event.isPrimary || event.button !== 0) return
    const phase = this.phase
    if (phase === 'WRITING' || phase === 'DISSOLVING' || phase === 'STILLNESS') return
    event.preventDefault()
    this.audio.unlock()
    const start = (phase === 'INSERTING' ? this.paper : this.capsule).group.position.clone()
    if (phase === 'DROPPING') {
      this.tank.group.updateMatrixWorld()
      start.z = this.tank.group.localToWorld(v(0, 0, .20)).z
    }
    const source = (phase === 'INSERTING' ? this.paper : this.capsule).group.position
    const planeOffset = source.clone().sub(this.worldAt(event, phase, start))
    if (phase === 'DROPPING') planeOffset.z = 0
    const cameraWidth = this.lens.camera.right - this.lens.camera.left
    const rollSpan = config.paper.width * this.width / cameraWidth
    this.drag = { id: event.pointerId, phase, x: event.clientX, y: event.clientY, start, planeOffset, gap: this.tintedGap, distance: 0, rollSpan }
    this.canvas.style.cursor = 'grabbing'
    const el = event.target
    if (el instanceof Element) el.setPointerCapture?.(event.pointerId)
  }

  private onMove = (event: PointerEvent) => {
    const drag = this.drag
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    drag.distance = Math.max(drag.distance, Math.hypot(dx, dy))
    if (drag.phase === 'ROLLING') {
      this.rollTarget = clamp((-dx + Math.max(0, -dy) * .24) / (drag.rollSpan * .79))
      this.audio.play('paper')
    } else if (drag.phase === 'INSERTING') {
      this.paperTarget.copy(this.worldAt(event, drag.phase, drag.start)).add(drag.planeOffset)
      this.paperTarget.y = Math.max(.70, this.capsule.group.position.y + .20)
      this.paper.group.position.lerp(this.paperTarget, .78)
    } else if (drag.phase === 'SEALING') {
      const pxPerUnit = this.width / (this.lens.camera.right - this.lens.camera.left)
      this.tintedGap = clamp(drag.gap + dx / pxPerUnit, 0, 1.7)
    } else {
      this.dropTarget.copy(this.worldAt(event, drag.phase, drag.start)).add(drag.planeOffset)
      this.dropTarget.y = clamp(this.dropTarget.y, .37, 4.05)
      this.capsule.group.position.copy(this.dropTarget)
    }
  }

  private onUp = (event: PointerEvent) => {
    const drag = this.drag
    if (!drag || event.pointerId !== drag.id) return
    this.stopDrag()
    if (drag.distance < 8) {
      this.action()
    } else if (drag.phase === 'ROLLING') {
      if (this.rollTarget >= .38) this.finishRoll()
      else this.rollTarget = 0
    } else if (drag.phase === 'INSERTING') {
      const opening = this.capsule.group.localToWorld(v(.31))
      const paper = this.paper.group.position
      if (Math.hypot(opening.x - paper.x, opening.z - paper.z) < 1.06 ||
        this.hits(event, opening, this.mobile ? 75 : 65)) this.insertPaper()
    } else if (drag.phase === 'SEALING') {
      if (this.tintedGap <= .42) this.sealCapsule()
    } else if (drag.phase === 'DROPPING') {
      const local = this.tank.group.worldToLocal(this.capsule.group.position.clone())
      if (local.y >= config.glass.surface + .13 && Math.hypot(local.x, local.z) < config.glass.radius - .39
        && this.interaction.lock('DROPPING')) this.startDrop()
    }
  }

  private onCancel = (event: PointerEvent) => {
    if (this.drag?.id !== event.pointerId) return
    if (this.drag.phase === 'ROLLING') this.rollTarget = 0
    this.stopDrag()
  }

  private stopDrag = () => {
    this.drag = undefined
    this.canvas.style.cursor = ''
  }

  private restLayout(dt: number) {
    const phase = this.phase
    const phone = this.lens.portrait
    const writing = phase === 'WRITING' || phase === 'ROLLING'
    const assembly = phase === 'INSERTING' || phase === 'SEALING'
    const water = !writing && !assembly
    const tan = this.tank.group
    const cap = this.capsule.group
    const paper = this.paper.group
    const step = this.snap ? 1 : 1 - Math.exp(-4.3 * dt)
    const scale = phone && !water ? .86 : 1
    tan.position.lerp(this.target.set(phone ? (water ? 0 : .59) : (water ? 1.23 : 2.05), 0,
      phone ? (water ? 0 : -.62) : (water ? -.27 : -.94)), step)
    tan.scale.lerp(this.target.setScalar(scale), step)
    tan.updateMatrixWorld()

    if (writing || assembly) {
      const amount = this.reduced ? 0 : .018 * Math.sin(this.now * 1.15)
      if (!(this.drag?.phase === 'INSERTING') && phase !== 'SEALING' && !this.busy) {
        paper.position.lerp(this.target.set(writing ? (phone ? -.07 : -.05) : (phone ? -1.12 : -1.06),
          writing ? .36 + amount : .49 + amount, writing ? (phone ? .82 : 1.11) : 1.02), step)
        paper.rotation.x = damp(paper.rotation.x, writing ? -1.10 : -.05, 5, dt)
        paper.rotation.y = damp(paper.rotation.y, writing ? -.020 : .02, 5, dt)
        paper.rotation.z = damp(paper.rotation.z, writing ? -.087 : rollAngle + .25, 5, dt)
      }
      if (this.snap) paper.rotation.set(-1.10, -.020, -.087)
      if (phase !== 'SEALING' && !(phase === 'INSERTING' && this.busy)) {
        paper.scale.lerp(this.target.setScalar(writing ? 1 : this.rolledScale()), step)
      }
    }
    if (writing || assembly || (phase === 'DROPPING' && !this.busy && !this.drag)) {
      const x = writing ? (phone ? .82 : 2.02) : assembly ? (phone ? .16 : .52) : (phone ? -1.03 : -.89)
      const y = writing ? .26 : assembly ? .46 : .36
      const z = writing ? (phone ? 2.26 : 1.46) : assembly ? .85 : 1.42
      cap.position.lerp(this.target.set(x, y, z), step)
      cap.rotation.x = damp(cap.rotation.x, writing ? .08 : .05, 6, dt)
      cap.rotation.y = damp(cap.rotation.y, writing ? -.40 : -.11, 6, dt)
      cap.rotation.z = damp(cap.rotation.z, writing ? .018 : -.043, 5, dt)
      if (this.snap) cap.rotation.set(.08, -.4, .018)
      cap.scale.lerp(this.target.setScalar(writing ? (phone ? .63 : .77) : 1), step)
    }
    if (writing) {
      this.tintedGap = .28
      this.capsule.gap(.12, this.tintedGap)
    } else if (assembly) {
      if (!this.drag && !this.busy) this.tintedGap = damp(this.tintedGap, .88, 6, dt)
      this.capsule.gap(0, this.tintedGap)
    } else this.capsule.gap(0, 0)

    this.capsule.group.updateMatrixWorld()
    if (phase === 'SEALING' || (phase === 'DROPPING' && !this.physics.wet)) this.insertedPose()
    this.tankShadow.position.set(tan.position.x + .25, .004, tan.position.z - .08)
    this.tankShadow.scale.set(3.9 * scale, 3.35 * scale, 1)
    this.caustic.position.set(tan.position.x + .35, .011, tan.position.z + .06)
    this.caustic.scale.set(3.5 * scale, 3.2 * scale, 1)
    this.tableShadow.visible = writing || assembly
    this.tableShadow.position.set(paper.position.x + .20, .006, paper.position.z + .14)
    this.tableShadow.scale.set(writing ? 4.39 : 1.34, writing ? this.paper.height * 1.42 : .75, 1)
    this.capsuleShadow.visible = !this.physics.active && phase !== 'STILLNESS'
    this.capsuleShadow.position.set(cap.position.x + .15, .008, cap.position.z + .02)
    this.capsuleShadow.scale.set(assembly ? 3.04 : writing ? 1.78 : 2.05, .72, 1)
    this.snap = false
  }

  private positionEditor() {
    this.editor.style.visibility = this.editorVisible ? 'visible' : 'hidden'
    if (!this.editorVisible && this.phase !== 'ROLLING') return
    const edge = this.project(this.paper.point(.995, .52, v()))
    this.edge.style.transform = `translate(${edge.x}px,${edge.y}px)`
    if (!this.editorVisible) return
    const a = this.project(this.paper.point(0, 1, v()))
    const b = this.project(this.paper.point(1, 1, v()))
    const c = this.project(this.paper.point(0, 0, v()))
    const w = config.paper.editorWidth, h = this.paper.editorHeight
    const tx = [(b.x - a.x) / w, (b.y - a.y) / w, (c.x - a.x) / h, (c.y - a.y) / h, a.x, a.y]
    this.editor.style.height = `${h}px`
    this.editor.style.transform = `matrix(${tx.join(',')})`
  }

  private tick = (stamp: number) => {
    const actual = this.last ? Math.max(0, (stamp - this.last) / 1000) : 0
    const dt = Math.min(actual, .062)
    this.last = stamp
    this.now += dt
    if (this.resizeQueued) this.resize()
    if (!this.slowed && actual < .25) {
      this.performanceTime += actual
      this.performanceFrames++
      if (this.performanceTime > 2.5) {
        if (this.performanceFrames / this.performanceTime < (this.mobile ? 43 : 34)) {
          this.dpi = Math.max(.85, this.dpi * .77)
          this.renderer.setPixelRatio(this.dpi)
          this.resize()
          this.fluid.useLighterGrid()
          this.slowed = true
        }
        this.performanceTime = this.performanceFrames = 0
      }
    }
    this.lens.update(this.phase, dt, this.snap)
    this.restLayout(dt)
    if (this.motion) {
      const motion = this.motion
      motion.elapsed += dt
      const p = smooth(0, motion.seconds, motion.elapsed)
      motion.draw(p)
      if (motion.elapsed >= motion.seconds) {
        this.motion = undefined
        motion.finish()
      }
    } else if (this.phase === 'ROLLING') {
      this.paper.roll = damp(this.paper.roll, this.rollTarget, this.drag ? 22 : 9, dt)
    }

    this.tank.tick(this.now, dt)
    if (this.physics.active) {
      const hit = this.physics.tick(dt, this.physics.age < config.duration.dissolve * .43)
      const position = this.physics.position
      const cap = this.capsule.group
      cap.position.copy(this.tank.group.localToWorld(position.clone()))
      cap.rotation.set(Math.sin(this.physics.angle * .74) * .24, -.17 + Math.sin(this.physics.angle * .52) * .56,
        -.14 + Math.sin(this.physics.angle) * .55)
      if (hit) {
        this.dissolveElapsed = 0
        this.tank.ripple(position.x, position.z)
        this.audio.play('splash')
        this.audio.play('water')
        this.advance('DROPPING')
      }
      if (this.phase === 'DISSOLVING') {
        if (!hit) this.dissolveElapsed += Math.min(actual, .25)
        const done = this.dissolve.update(this.dissolveElapsed, dt, position, cap.rotation.z)
        if (done) {
          this.paper.group.visible = false
          this.capsule.group.visible = false
          this.paper.clear()
          this.dissolve.clear()
          this.physics.reset()
          this.audio.stopWater()
          this.advance('DISSOLVING')
        }
      } else if (!this.physics.wet) this.insertedPose()
    }
    if (this.phase === 'WRITING') {
      this.paper.group.visible = true
      this.capsule.group.visible = true
    }
    this.paper.update(this.now)
    this.paper.group.updateMatrixWorld()
    this.positionEditor()
    this.audio.tick()
    this.renderer.render(this.world, this.lens.camera)
    this.frame = requestAnimationFrame(this.tick)
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    this.resizeObserver.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onDown)
    this.canvas.removeEventListener('pointermove', this.hover)
    this.canvas.removeEventListener('webglcontextlost', this.contextLost)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onCancel)
    window.removeEventListener('blur', this.stopDrag)
    this.paper.clear()
    this.dissolve.clear()
    this.fluid.dispose()
    this.audio.dispose()
    this.environment.dispose()
    const geometries = new Set<T.BufferGeometry>()
    const materials = new Set<T.Material>()
    const textures = new Set<T.Texture>()
    this.world.traverse(object => {
      if (!(object instanceof T.Mesh)) return
      geometries.add(object.geometry)
      if (object instanceof T.InstancedMesh) object.dispose()
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(material)
        for (const value of Object.values(material)) if (value instanceof T.Texture) textures.add(value)
        if (material instanceof T.ShaderMaterial) {
          for (const uniform of Object.values(material.uniforms)) {
            if (uniform.value instanceof T.CanvasTexture) textures.add(uniform.value)
          }
        }
      }
    })
    geometries.forEach(g => g.dispose())
    materials.forEach(m => m.dispose())
    textures.forEach(t => t.dispose())
    this.renderer.dispose()
  }
}
