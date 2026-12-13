import * as T from 'three'
import { config } from './config'

export class WaterContainer {
  group = new T.Group()
  impact = new T.Vector2()
  waveAge = 20
  private surfaceUniforms = { time: { value: 0 }, age: { value: 20 }, impact: { value: this.impact } }

  constructor(sides: number) {
    const { radius: r, height: h, surface: y } = config.glass
    const glass = new T.MeshPhysicalMaterial({
      color: config.colors.glass, transmission: 1, roughness: .19,
      thickness: .075, ior: 1.45, envMapIntensity: .8,
      attenuationColor: new T.Color('#c0d8eb'), attenuationDistance: 2.8,
      clearcoat: .12, clearcoatRoughness: .32, side: T.FrontSide, depthWrite: false,
    })
    // Shade the submerged wall in the same transmission pass as the dry glass.
    // A separate transmissive water cylinder competes with the wall at grazing angles.
    glass.onBeforeCompile = shader => {
      shader.uniforms.waterLevel = { value: y }
      shader.uniforms.waterTint = { value: new T.Color(config.colors.water) }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float glassHeight;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nglassHeight = position.y;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying float glassHeight;
          uniform float waterLevel;
          uniform vec3 waterTint;`)
        .replace('#include <transmission_fragment>', T.ShaderChunk.transmission_fragment
          .replace('material.thickness = thickness;', `
            float submerged = 1. - smoothstep(waterLevel - .045, waterLevel + .045, glassHeight);
            float weightedBase = 1. - smoothstep(.08, .31, glassHeight);
            material.thickness = thickness + .074 * submerged + .045 * weightedBase;`)
          .replace('material.attenuationColor = attenuationColor;', `
            material.attenuationColor = mix(attenuationColor, waterTint, .46 * submerged);`))
    }

    // The rounded lip turns inward, while the outer wall owns the body refraction.
    const profile = [
      [0, .035], [r * .69, .035], [r * .85, .039], [r * .916, .052], [r * .938, .083],
      [r * .95, .14], [r * .955, .26], [r * .965, .67], [r * .983, 1.72],
      [r, h - .065], [r - .006, h - .026], [r - .019, h - .009], [r - .036, h],
      [r - .052, h - .005], [r - .063, h - .022], [r - .067, h - .06],
    ].map(([x, z]) => new T.Vector2(x, z))
    this.group.add(new T.Mesh(new T.LatheGeometry(profile, sides), glass))

    const ring = (radius: number, height: number, thickness: number, color: string, metalness: number, opacity = 1) => {
      const geometry = new T.TorusGeometry(radius, thickness, 10, sides)
      const mat = new T.MeshStandardMaterial({
        color, metalness, roughness: .28, envMapIntensity: 1.12,
        transparent: opacity < 1, opacity, depthWrite: opacity === 1,
      })
      const mesh = new T.Mesh(geometry, mat)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.y = height
      this.group.add(mesh)
    }
    ring(r - .035, h - .025, .019, '#d6e8f6', .70)
    ring(r * .934, .091, .018, '#a6bfd5', .58, .73)
    ring(r * .905, .209, .012, '#d3e7f6', .58, .48)
    const waterRadius = r * .986 - .067
    ring(waterRadius - .009, y - .007, .013, '#a4bfd6', .52, .61)

    const surfaceMaterial = new T.MeshPhysicalMaterial({
      color: config.colors.water, metalness: .27, roughness: .17,
      transparent: true, opacity: .24, depthWrite: false,
      ior: 1.333, envMapIntensity: 1.2, side: T.FrontSide,
    })
    surfaceMaterial.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.surfaceUniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float time, age; uniform vec2 impact; varying vec2 surfaceP;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          surfaceP = position.xz;
          float d = length(surfaceP-impact);
          float train = exp(-pow((d-age*.87)*3.3,2.)) * exp(-age*.93);
          transformed.y += .031 * sin(d*31.-age*18.) * train
            + .004 * sin(position.x*4.9+position.z*3.-time*1.2);`)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float time, age; uniform vec2 impact; varying vec2 surfaceP;`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          float d=length(surfaceP-impact);
          float ring=exp(-pow((d-age*.87)*3.4,2.))*exp(-1.*age);
          diffuseColor.rgb *= 1. + ring*.21*sin(d*29.-age*18.);
          roughnessFactor += ring*.17;
          diffuseColor.a += ring*.19;`)
    }
    const surface = new T.Mesh(new T.RingGeometry(0, waterRadius, sides, 26).rotateX(-Math.PI / 2), surfaceMaterial)
    surface.position.y = y
    this.group.add(surface)
  }

  tick(time: number, dt: number) {
    this.waveAge += dt
    this.surfaceUniforms.age.value = this.waveAge
    this.surfaceUniforms.time.value = time
  }

  ripple(x: number, z: number) {
    this.impact.set(x, z)
    this.waveAge = 0
  }
}
