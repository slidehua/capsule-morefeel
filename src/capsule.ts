import * as T from 'three'
import { config } from './config'
import { surfaceDissolve } from './materials'

function shellGeometry(radius: number, length: number, thickness: number, sides: number) {
  const profile: T.Vector2[] = []
  const arc = (r: number, inner: boolean) => {
    for (let i = 0; i <= 18; i++) {
      const a = (inner ? 18 - i : i) * Math.PI / 36
      profile.push(new T.Vector2(Math.max(0.0002, r * Math.sin(a)), -length + radius - r * Math.cos(a)))
    }
  }
  arc(radius, false)
  profile.push(new T.Vector2(radius, .055), new T.Vector2(radius - thickness * .25, .079),
    new T.Vector2(radius - thickness * .72, .082), new T.Vector2(radius - thickness, .062))
  arc(radius - thickness, true)
  return new T.LatheGeometry(profile, sides).rotateZ(-Math.PI / 2)
}

export class Capsule {
  group = new T.Group()
  clear: T.Mesh<T.LatheGeometry, T.MeshPhysicalMaterial>
  tinted: T.Mesh<T.LatheGeometry, T.MeshPhysicalMaterial>
  private erosion: Array<{ value: number }>

  constructor(sides: number) {
    const { radius, halfLength } = config.capsule
    const material = (color: string, isTinted: boolean) => new T.MeshPhysicalMaterial({
      color, metalness: 0, roughness: isTinted ? .19 : .12,
      transmission: isTinted ? .67 : .96, thickness: isTinted ? .26 : .16,
      ior: 1.46, attenuationColor: new T.Color(color), attenuationDistance: isTinted ? .47 : 1.8,
      clearcoat: .88, clearcoatRoughness: .15, envMapIntensity: 1.03, side: T.DoubleSide,
    })
    this.clear = new T.Mesh(shellGeometry(radius - .009, halfLength, .021, sides), material(config.colors.shellClear, false))
    this.tinted = new T.Mesh(shellGeometry(radius + .014, halfLength, .023, sides), material(config.colors.shell, true))
    this.tinted.rotation.y = Math.PI
    this.erosion = [surfaceDissolve(this.clear.material, 'shell'), surfaceDissolve(this.tinted.material, 'shell')]
    this.group.add(this.clear, this.tinted)
  }

  gap(clear: number, tinted: number) {
    this.clear.position.x = -clear
    this.tinted.position.x = tinted
  }

  dissolve(amount: number) {
    this.erosion[0].value = -.10 + amount * 1.07
    this.erosion[1].value = -.12 + amount * 1.14
    this.clear.material.roughness = .12 + .43 * amount
    this.tinted.material.roughness = .19 + .37 * amount
    this.clear.visible = this.tinted.visible = amount < 1
  }
}
