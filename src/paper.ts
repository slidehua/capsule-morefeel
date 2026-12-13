import * as T from 'three'
import { config, inkFont } from './config'
import { noiseGLSL, seededRandom, surfaceDissolve } from './materials'
import { deformPaper, paperColumns, paperGeometry, paperPoint, paperRows } from './paperRolling'

type Mark = { u: number; v: number; weight: number }

export class Paper {
  group = new T.Group()
  mesh: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
  height = config.paper.height
  editorHeight = config.paper.editorHeight
  roll = 0
  wave = 0
  marks: Mark[] = []
  inkErode = { value: 0 }
  private geometry = paperGeometry()
  private canvas = document.createElement('canvas')
  private context = this.canvas.getContext('2d', { willReadFrequently: true })!
  private texture = new T.CanvasTexture(this.canvas)
  private inkMesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  private erosion: { value: number }
  private lastShape = ''
  private time = 0

  constructor() {
    const random = seededRandom(93)
    const fiber = document.createElement('canvas')
    fiber.width = 512
    fiber.height = 256
    const ctx = fiber.getContext('2d')!
    const image = ctx.createImageData(512, 256)
    for (let i = 0; i < image.data.length; i += 4) {
      const level = 216 + random() * 39
      image.data.set([level, level, level, 255], i)
    }
    ctx.putImageData(image, 0, 0)
    for (let i = 0; i < 4400; i++) {
      const x = random() * 512, y = random() * 256
      ctx.strokeStyle = random() > .48 ? 'rgba(110,91,63,.115)' : 'rgba(255,255,255,.36)'
      ctx.lineWidth = .18 + random() * .45
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + 3, y + random() * 2 - 1, x + 2 + random() * 12, y + random() * 3 - 1.5)
      ctx.stroke()
    }
    const surface = new T.CanvasTexture(fiber)
    surface.colorSpace = T.SRGBColorSpace
    surface.anisotropy = 4
    const material = new T.MeshStandardMaterial({
      color: config.colors.paper, map: surface, bumpMap: surface, bumpScale: .021,
      roughness: .91, side: T.DoubleSide, envMapIntensity: .25,
    })
    this.erosion = surfaceDissolve(material, 'paper')
    this.mesh = new T.Mesh(this.geometry, material)
    this.mesh.frustumCulled = false
    this.mesh.castShadow = true
    this.texture.anisotropy = 4
    // Share deformed vertices with the sheet and draw ink on its writing side.
    const inkGeometry = new T.BufferGeometry()
    inkGeometry.setAttribute('position', this.geometry.getAttribute('position'))
    inkGeometry.setAttribute('uv', this.geometry.getAttribute('uv'))
    inkGeometry.setIndex(this.geometry.getIndex())
    inkGeometry.setDrawRange(0, paperColumns * paperRows * 6)
    this.inkMesh = new T.Mesh(inkGeometry, new T.ShaderMaterial({
      uniforms: {
        ink: { value: this.texture },
        color: { value: new T.Color(config.colors.ink) },
        erosion: this.inkErode,
        paperErosion: this.erosion,
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main(){
          vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D ink; uniform vec3 color;
        uniform float erosion, paperErosion;
        ${noiseGLSL}
        void main(){
          float paper = mix(fbm(vUv*vec2(23.,16.)),vUv.y,.09);
          if (paper < paperErosion || erosion >= 1.) discard;
          vec2 kernel = vec2(.001,.0018)*(1.+8.*erosion);
          vec2 uv = vUv + (vec2(fbm(vUv*78.),fbm(vUv*78.+14.))-.5)*erosion*.029;
          float a = texture2D(ink,uv).a*.45;
          a += .1375*(texture2D(ink,uv+vec2(kernel.x,0)).a
            + texture2D(ink,uv-vec2(kernel.x,0)).a
            + texture2D(ink,uv+vec2(0,kernel.y)).a
            + texture2D(ink,uv-vec2(0,kernel.y)).a);
          float split = noise21(vUv*vec2(440.,190.))*.28 + fbm(vUv*32.)*.72;
          a *= smoothstep(erosion*.92-.12,erosion*.92+.07,split);
          gl_FragColor=vec4(color,a*.87);
          #include <colorspace_fragment>
        }`,
    }))
    this.inkMesh.frustumCulled = false
    this.inkMesh.renderOrder = 2
    this.group.add(this.mesh, this.inkMesh)
    this.resizeText('')
    this.update(0)
  }

  private lines(text: string) {
    const { editorWidth, inset, fontSize } = config.paper
    const result: string[] = []
    this.context.font = inkFont(fontSize)
    const maxWidth = editorWidth - inset * 2
    for (const paragraph of text.split('\n')) {
      let line = ''
      for (const char of paragraph) {
        const candidate = line + char
        if (line && this.context.measureText(candidate).width > maxWidth) {
          result.push(line)
          line = char
        } else line = candidate
      }
      result.push(line)
    }
    return result
  }

  resizeText(text: string) {
    const p = config.paper
    const extra = Math.min(p.maxRows - 4, Math.max(0, this.lines(text).length - 4))
    this.editorHeight = p.editorHeight + extra * p.lineHeight
    this.height = p.height * this.editorHeight / p.editorHeight
  }

  fits(text: string) { return this.lines(text.trimEnd()).length <= config.paper.maxRows }

  setInk(text: string) {
    this.resizeText(text)
    const { editorWidth, inset, fontSize, lineHeight } = config.paper
    const lines = this.lines(text)
    this.canvas.width = editorWidth * 2
    this.canvas.height = this.editorHeight * 2
    const ctx = this.context
    ctx.scale(2, 2)
    ctx.font = inkFont(fontSize)
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = '#fff'
    const maxLines = Math.floor((this.editorHeight - inset * 2) / lineHeight)
    for (let i = 0; i < Math.min(lines.length, maxLines); i++) {
      ctx.fillText(lines[i], inset, inset + fontSize + i * lineHeight)
    }
    this.marks = []
    if (text) {
      const { width, height } = this.canvas
      const pixels = ctx.getImageData(0, 0, width, height).data
      const random = seededRandom(193)
      for (let y = 2; y < height; y += 4) {
        for (let x = 2; x < width; x += 4) {
          const weight = pixels[(x + y * width) * 4 + 3] / 255
          if (weight > .16 && random() > .57) this.marks.push({ u: x / width, v: 1 - y / height, weight })
        }
      }
    }
    this.texture.needsUpdate = true
    this.inkMesh.visible = Boolean(text)
  }

  point(u: number, v: number, target: T.Vector3) {
    target.set(...paperPoint(u, v, this.height, this.roll, this.wave, this.time))
    return this.group.localToWorld(target)
  }

  dissolve(paper: number, ink: number) {
    this.erosion.value = -.07 + paper * .98
    this.inkErode.value = ink
  }

  update(time: number) {
    this.time = time
    const shape = `${this.height}|${this.roll}|${this.wave ? time : 0}`
    if (shape === this.lastShape) return
    this.lastShape = shape
    deformPaper(this.geometry, this.height, this.roll, this.wave, time)
  }

  clear() {
    this.marks = []
    this.setInk('')
    this.dissolve(0, 0)
  }
}
