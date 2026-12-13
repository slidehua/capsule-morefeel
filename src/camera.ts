import { OrthographicCamera } from 'three'
import { config, damp } from './config'
import type { Phase } from './interaction'

export class CameraController {
  camera = new OrthographicCamera(-5, 5, 3, -3, 0.1, 85)
  portrait = false
  private aspect = 1
  private x = 0
  private y = 0
  private z = 0
  private size = 6
  private lift = 3

  resize(width: number, height: number, phase: Phase) {
    this.aspect = width / height
    const portrait = this.aspect < config.camera.portraitAspect
    if (portrait !== this.portrait) {
      this.portrait = portrait
      this.update(phase, 1, true)
    }
    this.apply()
  }

  update(phase: Phase, dt: number, snap = false) {
    const cams = this.portrait ? config.camera.portrait : config.camera.desktop
    const target = phase === 'WRITING' || phase === 'ROLLING' ? cams.table
      : phase === 'INSERTING' || phase === 'SEALING' ? cams.assembly : cams.water
    const size = this.portrait ? Math.max(target.size, (phase === 'WRITING' || phase === 'ROLLING' ? 4.12 : 3.56) / this.aspect) : Math.max(target.size, 10.6 / this.aspect)
    this.x = snap ? target.x : damp(this.x, target.x, config.camera.transitionSpeed, dt)
    this.y = snap ? target.y : damp(this.y, target.y, config.camera.transitionSpeed, dt)
    this.z = snap ? target.z : damp(this.z, target.z, config.camera.transitionSpeed, dt)
    this.size = snap ? size : damp(this.size, size, config.camera.transitionSpeed, dt)
    this.lift = snap ? target.lift : damp(this.lift, target.lift, config.camera.transitionSpeed, dt)
    this.apply()
  }

  private apply() {
    const camera = this.camera
    camera.position.set(this.x, this.y + this.lift, this.z + config.camera.distance)
    camera.lookAt(this.x, this.y, this.z)
    camera.left = -this.size * this.aspect / 2
    camera.right = -camera.left
    camera.top = this.size / 2
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
}
