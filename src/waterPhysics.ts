import * as T from 'three'
import { config } from './config'
import { seededRandom } from './materials'

type Bubble = { pos: T.Vector3; speed: T.Vector3; life: number; total: number; size: number; spray: boolean }

export class WaterPhysics {
  position = new T.Vector3()
  velocity = new T.Vector3()
  angle = 0
  age = 0
  wet = false
  active = false
  private bubbles: Bubble[] = []
  private random = seededRandom(201)
  private mesh: T.InstancedMesh
  private temp = new T.Object3D()

  constructor(group: T.Group, private capacity: number) {
    this.mesh = new T.InstancedMesh(new T.SphereGeometry(1, 10, 8), new T.MeshPhysicalMaterial({
      color: '#e7f5ff', metalness: .37, roughness: .16, transparent: true,
      opacity: .61, depthWrite: false, envMapIntensity: 1.5,
    }), capacity)
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
    group.add(this.mesh)
  }

  start(local: T.Vector3) {
    this.position.copy(local)
    this.velocity.set(.16, -.15, -.05)
    this.active = true
    this.wet = false
    this.age = 0
    this.angle = 0
  }

  private spawn(spray: boolean, count: number) {
    for (let i = 0; i < count && this.bubbles.length < this.capacity; i++) {
      const random = this.random
      const angle = random() * Math.PI * 2, speed = .3 + random() * 1.45
      const pos = this.position.clone().add(new T.Vector3(
        Math.cos(angle) * (.03 + random() * .22), random() * .12, Math.sin(angle) * .15,
      ))
      const velocity = new T.Vector3(Math.cos(angle) * speed, .6 + random() * 1.7, Math.sin(angle) * speed)
      if (!spray) velocity.multiply(new T.Vector3(.095, .22, .095))
      const life = spray ? .34 + random() * .48 : .8 + random() * 2.6
      this.bubbles.push({ pos, speed: velocity, life, total: life, size: .012 + random() * .027, spray })
    }
  }

  tick(dt: number, emit: boolean) {
    if (!this.active) return false
    let hit = false
    if (!this.wet) {
      this.velocity.y -= 7.3 * dt
      this.angle += 1.06 * dt
    } else {
      this.age += dt
      const resistance = Math.exp(-3.45 * dt)
      this.velocity.multiplyScalar(resistance)
      this.velocity.y += dt * (.85 * (1.32 - this.position.y) - .053 + Math.sin(this.age * 2.1) * .065)
      this.velocity.x += Math.sin(this.age * 1.14 + .3) * .125 * dt
      this.velocity.z += (.22 - this.position.z) * dt * .95
      this.angle += dt * (.32 + Math.exp(-this.age * 1.8) * .66)
      if (emit && this.random() < dt * (this.age < 2.7 ? 15 : 4)) this.spawn(false, 1)
    }
    this.position.addScaledVector(this.velocity, dt)
    if (!this.wet && this.position.y < config.glass.surface + .057) {
      hit = this.wet = true
      this.velocity.multiplyScalar(.48)
      this.spawn(true, Math.floor(this.capacity * .37))
      this.spawn(false, Math.floor(this.capacity * .22))
    }
    this.bubbles = this.bubbles.filter(bubble => {
      bubble.life -= dt
      bubble.speed.y += dt * (bubble.spray ? -5.8 : .09)
      bubble.pos.addScaledVector(bubble.speed, dt)
      bubble.pos.x += Math.sin(bubble.life * 11) * dt * .021
      return bubble.life > 0 && bubble.pos.y < (bubble.spray ? 3.25 : config.glass.surface + .05)
        && bubble.pos.y > (bubble.spray ? config.glass.surface - .08 : .22)
        && Math.hypot(bubble.pos.x, bubble.pos.z) < config.glass.radius - .09
    })
    this.bubbles.forEach((bubble, i) => {
      this.temp.position.copy(bubble.pos)
      this.temp.scale.setScalar(bubble.size * Math.min(1, bubble.life / bubble.total * 2.6))
      this.temp.updateMatrix()
      this.mesh.setMatrixAt(i, this.temp.matrix)
    })
    this.mesh.count = this.bubbles.length
    this.mesh.instanceMatrix.needsUpdate = true
    return hit
  }

  reset() {
    this.bubbles = []
    this.mesh.count = 0
    this.active = this.wet = false
    this.age = 0
  }
}
