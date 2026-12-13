import * as T from 'three'
import { config, smooth } from './config'
import type { Paper } from './paper'
import type { Capsule } from './capsule'
import type { FluidSimulation, InkSource } from './fluidSimulation'
import { seededRandom } from './materials'

type Fiber = { point: T.Vector3; age: number; life: number; spin: number; slant: number; size: number }
const yAxis = new T.Vector3(0, 1, 0)

export class DissolveAnimation {
  private fibers: Fiber[] = []
  private mesh: T.InstancedMesh
  private dummy = new T.Object3D()
  private point = new T.Vector3()
  private random = seededRandom(401)
  private markIndex = 0

  constructor(private tank: T.Group, private paper: Paper, private capsule: Capsule,
    private fluid: FluidSimulation, private capacity: number) {
    const shape = new T.Shape()
    shape.moveTo(-.026, -.0025)
    shape.quadraticCurveTo(-.005, .009, .034, .002)
    shape.quadraticCurveTo(.009, .0035, -.024, -.004)
    shape.lineTo(-.026, -.0025)
    this.mesh = new T.InstancedMesh(new T.ShapeGeometry(shape, 5), new T.MeshBasicMaterial({
      color: '#adbfd2', transparent: true, opacity: .55, depthWrite: false, side: T.DoubleSide,
    }), capacity)
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    tank.add(this.mesh)
  }

  update(time: number, dt: number, position: T.Vector3, angle: number) {
    const d = config.dissolve
    const progress = Math.min(1, time / config.duration.dissolve)
    const shell = smooth(d.shellStart, d.shellEnd, progress)
    const unfold = smooth(d.unfoldStart, d.unfoldEnd, progress)
    const ink = smooth(d.inkStart, d.inkEnd, progress)
    const fiber = smooth(d.fibersStart, d.fibersEnd, progress)
    const fade = smooth(d.clearStart, .985, progress)

    this.capsule.dissolve(shell)
    this.capsule.clear.material.roughness += .045 * Math.sin(Math.PI * shell)
    this.paper.roll = 1 - unfold
    this.paper.wave = unfold * (1 - fade)
    this.paper.dissolve(fiber, ink)

    const offsetX = position.x * (1 - .63 * unfold) + .14 * unfold * Math.sin(time * .57)
    const offsetY = position.y - .16 * unfold + .094 * unfold * Math.sin(time * .77)
    const offsetZ = position.z + .32 * unfold
    this.tank.localToWorld(this.paper.group.position.set(offsetX, offsetY, offsetZ))
    this.paper.group.rotation.set(-.18 * unfold, .14 * Math.sin(time * .46) * unfold, angle * (1 - unfold) - Math.PI / 2 * (1 - unfold) + Math.sin(time * .6) * .21 * unfold)
    const rolledScale = Math.min(.69, 1.1 / this.paper.height)
    this.paper.group.scale.setScalar(rolledScale * (1 - .40 * unfold))
    this.paper.group.visible = fiber < 1
    this.paper.group.updateMatrixWorld()

    const samples: InkSource[] = []
    if (shell > 0 && shell < 1) {
      for (let i = 0; i < 5; i++) {
        const k = (i + 1) / 5
        this.point.set(.18 + k * .47, Math.sin(time * 2.6 + i * 1.9) * .105, 0)
          .applyAxisAngle(yAxis, time * .25)
        const x = this.point.x * Math.cos(angle) - this.point.y * Math.sin(angle) + position.x
        const y = this.point.x * Math.sin(angle) + this.point.y * Math.cos(angle) + position.y
        this.sample(samples, x, y, Math.sin(Math.PI * shell) * (.16 + k * .13), false, .012 + k * .006)
      }
    }
    if (ink > 0 && ink < 1 && this.paper.marks.length) {
      for (let i = 0; i < 11; i++) {
        const index = this.markIndex++ * 113 % this.paper.marks.length
        const mark = this.paper.marks[index]
        this.paper.point(mark.u, mark.v, this.point)
        this.tank.worldToLocal(this.point)
        this.sample(samples, this.point.x, this.point.y, (.10 + mark.weight * .14) * Math.sin(Math.PI * ink), true, .010)
      }
    }
    if (fiber > 0 && fiber < 1 && this.fibers.length < this.capacity && this.random() < dt * 13) {
      this.paper.point(this.random(), this.random(), this.point)
      this.tank.worldToLocal(this.point)
      this.fibers.push({
        point: this.point.clone(), age: 0, life: 1.4 + this.random() * 3,
        spin: (this.random() - .5) * 3, slant: this.random() * 6, size: .35 + this.random() * .9,
      })
    }
    this.fibers = this.fibers.filter(f => {
      f.age += dt
      return f.age < f.life && fade < 1 && Math.hypot(f.point.x, f.point.z) < config.glass.radius - .09
    })
    this.fibers.forEach((f, i) => {
      f.point.x += Math.sin(f.age * 2 + f.slant) * dt * .09
      f.point.y -= dt * .036
      this.dummy.position.copy(f.point)
      this.dummy.rotation.set(f.slant + f.age, f.age * f.spin, f.slant + f.age * f.spin)
      this.dummy.scale.setScalar(f.size * (1 - smooth(.52, 1, f.age / f.life)) * (1 - fade))
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    })
    this.mesh.count = this.fibers.length
    this.mesh.instanceMatrix.needsUpdate = true
    this.fluid.tick(dt, samples, fade)
    return progress >= 1
  }

  private sample(samples: InkSource[], x: number, y: number, strength: number, ink: boolean, radius: number) {
    samples.push({ x: x / this.fluid.width + .5, y: (y - this.fluid.centerY) / this.fluid.height + .5, ink, strength, radius })
  }

  clear() {
    this.fibers = []
    this.mesh.count = 0
    this.markIndex = 0
    this.fluid.clear()
  }
}
