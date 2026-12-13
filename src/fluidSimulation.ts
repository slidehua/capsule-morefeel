import * as T from 'three'
import { config } from './config'
import { noiseGLSL } from './materials'

export type InkSource = { x: number; y: number; strength: number; ink: boolean; radius: number }

const MAX_SOURCES = 16
const vtx = /* glsl */ `
varying vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}
`
const header = /* glsl */ `
varying vec2 vUv;
uniform sampler2D field, flow, auxiliary;
uniform vec2 px;
uniform float dt, time, retention, curlStrength, mode;
uniform vec4 sources[${MAX_SOURCES}];
uniform vec2 kinds[${MAX_SOURCES}];
float wall(vec2 p){return smoothstep(.006,.035,min(min(p.x,1.-p.x),min(p.y,1.-p.y)));}
vec2 vel(vec2 p){return texture2D(flow,clamp(p,px,1.-px)).xy;}
float f(vec2 o){return texture2D(field,vUv+px*o).x;}
${noiseGLSL}
`
const advection = /* glsl */ `
  vec2 v = vel(vUv);
  vec2 mid = vUv - .5*dt*v;
  vec2 back = clamp(vUv-dt*vel(mid),px,1.-px);
  vec4 result=texture2D(field,back) * pow(retention,dt*60.);
  if (mode > .5) {
    float ambient=fbm(vUv*4.+vec2(time*.04, -time*.033));
    vec2 wind=vec2(
      noise21(vUv*4.+vec2(.01,time*.06))-noise21(vUv*4.+vec2(-.01,time*.06)),
      noise21(vUv*4.+vec2(time*.045,-.01))-noise21(vUv*4.+vec2(time*.045,.01))
    );
    result.xy += dt * (wind*3.4 + vec2(.046*cos(vUv.y*6.+time*.31), -.02+.049*(ambient-.45)));
  } else {
    vec4 blur = (texture2D(field,back+vec2(px.x,0.))+texture2D(field,back-vec2(px.x,0.))
      + texture2D(field,back+vec2(0.,px.y))+texture2D(field,back-vec2(0.,px.y)))*.25;
    result = mix(result,blur*pow(retention,dt*60.),.045);
  }
  for(int i=0;i<${MAX_SOURCES};i++){
    vec4 s=sources[i];
    vec2 d=vUv-s.xy;
    float taper=exp(-dot(d,d)/max(.000001,s.w*s.w));
    if (mode > .5) {
      vec2 jet=vec2(d.y,-d.x)*1.6/max(.016,s.w) + vec2(.024*sin(float(i)*2.+time),-.067);
      result.xy += jet*taper*s.z*dt*.55;
    } else {
      result.xy += kinds[i]*taper*s.z*dt*6.;
    }
  }
  gl_FragColor=vec4(result.xy*wall(vUv),0.,1.);
`
const curl = /* glsl */ `
  vec2 l=vel(vUv-vec2(px.x,0)),r=vel(vUv+vec2(px.x,0));
  vec2 b=vel(vUv-vec2(0,px.y)),t=vel(vUv+vec2(0,px.y));
  gl_FragColor=vec4(.5*(r.y-l.y-t.x+b.x),.5*(r.x-l.x+t.y-b.y),0.,1.);
`
const force = /* glsl */ `
  vec2 grad=vec2(abs(f(vec2(0,1)))-abs(f(vec2(0,-1))),abs(f(vec2(1,0)))-abs(f(vec2(-1,0))));
  vec2 n=grad/(length(grad)+.00006);
  n.y=-n.y;
  vec2 newV=vel(vUv)+dt*curlStrength*n*f(vec2(0))*17.;
  gl_FragColor=vec4(clamp(newV,-.47,.47)*wall(vUv),0.,1.);
`
const pressure = /* glsl */ `
  float d=texture2D(auxiliary,vUv).y;
  float p=.25*(f(vec2(1,0))+f(vec2(-1,0))+f(vec2(0,1))+f(vec2(0,-1))-d);
  gl_FragColor=vec4(p*wall(vUv),0.,0.,1.);
`
const project = /* glsl */ `
  vec2 grad=vec2(f(vec2(1,0))-f(vec2(-1,0)),f(vec2(0,1))-f(vec2(0,-1)))*.5;
  gl_FragColor=vec4((vel(vUv)-grad)*wall(vUv),0.,1.);
`

type Pair = { read: T.WebGLRenderTarget; write: T.WebGLRenderTarget }
const swap = (pair: Pair) => { [pair.read, pair.write] = [pair.write, pair.read] }

export class FluidSimulation {
  mesh: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>
  width = 2.58
  height = 1.78
  centerY = 1.11
  private gpu: boolean
  private size: number
  private iterations: number
  private velocity?: Pair
  private dye?: Pair
  private pressure?: Pair
  private curl?: T.WebGLRenderTarget
  private targets: T.WebGLRenderTarget[] = []
  private programs: T.ShaderMaterial[] = []
  private pass = new T.Scene()
  private camera = new T.Camera()
  private quad = new T.Mesh(new T.PlaneGeometry(2, 2))
  private sources = Array.from({ length: MAX_SOURCES }, () => new T.Vector4())
  private kinds = Array.from({ length: MAX_SOURCES }, () => new T.Vector2())
  private fallback = Array.from({ length: MAX_SOURCES }, () => new T.Vector4())
  private elapsed = 0
  private remainder = 0

  constructor(private renderer: T.WebGLRenderer, size: number, mobile: boolean) {
    this.size = size
    this.iterations = mobile ? config.fluid.mobilePressureIterations : config.fluid.pressureIterations
    this.gpu = renderer.extensions.has('EXT_color_buffer_float')
    const shader = new T.ShaderMaterial({
      uniforms: {
        density: { value: null }, clock: { value: 0 }, visibleAmount: { value: 0 },
        tinted: { value: new T.Color(config.colors.shellDye) }, highlight: { value: new T.Color(config.colors.liquidHighlight) }, ink: { value: new T.Color(config.colors.inkDye) },
        gain: { value: config.fluid.dyeGain }, peak: { value: config.fluid.peakOpacity },
        fallback: { value: this.fallback },
      },
      defines: { ...(this.gpu ? { GPU_FLUID: 1 } : {}) },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D density;
        uniform float clock, visibleAmount, gain, peak;
        uniform vec3 tinted, ink, highlight;
        uniform vec4 fallback[${MAX_SOURCES}];
        ${noiseGLSL}
        void main(){
          vec2 p=vUv;
          vec2 lens = vec2(sin(p.y*8.+clock*.73),cos(p.x*9.-clock*.28));
          vec2 uv=p+(lens*.003+(vec2(fbm(p*13.),fbm(p*13.+19.))-.5)*.014);
          vec2 dye = vec2(0);
          #ifdef GPU_FLUID
            dye = texture2D(density,uv).xy*.68 + texture2D(density,uv+vec2(.014,.009)).xy*.32;
          #else
            for(int i=0;i<${MAX_SOURCES};i++){
              vec4 s=fallback[i];
              float a=clamp(clock-s.z,0.,20.);
              vec2 q=uv-s.xy+vec2(.09*sin(a*.64+float(i))*a*.19,a*.015);
              q+=(vec2(fbm(q*8.+a*.14),fbm(q*9.-a*.12+28.))-.5)*(.18+a*.024);
              float wisps=max(0.,.42+fbm(q*43.+a*.12));
              float width=.021+a*.012;
              float k=exp(-dot(q,q*vec2(1.65,.54))/(width*width))*wisps*abs(s.w)*exp(-a*.24);
              dye += k * (s.w<0. ? vec2(0.,1.) : vec2(1.,0.));
            }
          #endif
          float mass=dye.x+dye.y;
          float detail=fbm(uv*vec2(69.,62.)+lens*.4-clock*.067);
          float filament=.67+.43*detail+.1*sin((dye.x-dye.y)*13.);
          float margin = (1.-smoothstep(.90,.99,abs(p.x-.5)*2. + .10*pow(1.-p.y,3.)));
          margin *= smoothstep(.008,.06,p.y)*(1.-smoothstep(.945,.995,p.y));
          float alpha = (1.-exp(-mass*gain*filament))*margin*peak*visibleAmount;
          vec3 pigment = mix(tinted,ink,dye.y/max(.0001,mass));
          pigment = mix(pigment,highlight,.27*(1.-smoothstep(.04,.58,mass)));
          gl_FragColor=vec4(pigment,alpha);
          #include <colorspace_fragment>
        }`,
    })
    this.mesh = new T.Mesh(new T.PlaneGeometry(this.width, this.height), shader)
    this.mesh.position.set(0, this.centerY, .94)
    this.mesh.renderOrder = 3
    this.mesh.visible = false
    this.pass.add(this.quad)
    if (this.gpu) this.allocate()
  }

  useLighterGrid() {
    if (!this.gpu || this.size <= config.fluid.minimumResolution || this.mesh.visible) return
    this.targets.forEach(target => target.dispose())
    this.programs.forEach(program => program.dispose())
    this.targets = []
    this.programs = []
    this.size = config.fluid.minimumResolution
    this.iterations = config.fluid.mobilePressureIterations
    this.allocate()
  }

  private allocate() {
    const sizeY = Math.round(this.size * this.height / this.width)
    const target = (linear = false) => {
      const result = new T.WebGLRenderTarget(this.size, sizeY, {
        type: T.HalfFloatType,
        minFilter: linear ? T.LinearFilter : T.NearestFilter,
        magFilter: linear ? T.LinearFilter : T.NearestFilter,
        depthBuffer: false, stencilBuffer: false,
      })
      this.targets.push(result)
      return result
    }
    const pair = (linear = false) => ({ read: target(linear), write: target(linear) })
    this.velocity = pair(true)
    this.dye = pair(true)
    this.pressure = pair()
    this.curl = target()
    this.programs = [advection, curl, force, pressure, project].map(code => new T.ShaderMaterial({
      uniforms: {
        field: { value: null }, flow: { value: null }, auxiliary: { value: null },
        px: { value: new T.Vector2(1 / this.size, 1 / sizeY) },
        dt: { value: 0 }, time: { value: 0 }, retention: { value: 1 },
        curlStrength: { value: config.fluid.vorticity }, mode: { value: 0 },
        sources: { value: this.sources }, kinds: { value: this.kinds },
      },
      vertexShader: vtx,
      fragmentShader: header + `void main(){${code}}`,
      depthTest: false, depthWrite: false, toneMapped: false,
    }))
    this.clear()
  }

  private render(index: number, target: T.WebGLRenderTarget, field: T.Texture, flow: T.Texture, auxiliary: T.Texture, dt: number, mode = 0, retention = 1) {
    const program = this.programs[index]
    const u = program.uniforms
    u.field.value = field
    u.flow.value = flow
    u.auxiliary.value = auxiliary
    u.dt.value = dt
    u.time.value = this.elapsed
    u.mode.value = mode
    u.retention.value = retention
    this.quad.material = program
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.pass, this.camera)
  }

  private step(dt: number, fade: number) {
    const velocity = this.velocity!, density = this.dye!, pressurePair = this.pressure!, whirl = this.curl!
    const prior = this.renderer.getRenderTarget()
    this.render(0, velocity.write, velocity.read.texture, velocity.read.texture, whirl.texture, dt, 1, config.fluid.velocityRetention)
    swap(velocity)
    this.render(1, whirl, density.read.texture, velocity.read.texture, density.read.texture, dt)
    this.render(2, velocity.write, whirl.texture, velocity.read.texture, density.read.texture, dt)
    swap(velocity)
    this.render(1, whirl, density.read.texture, velocity.read.texture, density.read.texture, dt)
    for (let i = 0; i < this.iterations; i++) {
      this.render(3, pressurePair.write, pressurePair.read.texture, velocity.read.texture, whirl.texture, dt)
      swap(pressurePair)
    }
    this.render(4, velocity.write, pressurePair.read.texture, velocity.read.texture, whirl.texture, dt)
    swap(velocity)
    this.render(0, density.write, density.read.texture, velocity.read.texture, whirl.texture, dt, 0, config.fluid.dyeRetention - fade * .023)
    swap(density)
    this.renderer.setRenderTarget(prior)
    this.mesh.material.uniforms.density.value = density.read.texture
  }

  tick(dt: number, samples: InkSource[], fade: number) {
    this.elapsed += dt
    this.remainder = Math.min(.053, this.remainder + dt)
    this.mesh.visible = this.elapsed > 0 && fade < 1
    this.mesh.material.uniforms.clock.value = this.elapsed
    this.mesh.material.uniforms.visibleAmount.value = 1 - fade
    for (let i = 0; i < MAX_SOURCES; i++) {
      const s = samples[i]
      this.sources[i].set(s?.x ?? 0, s?.y ?? 0, s?.strength ?? 0, s?.radius ?? .014)
      this.kinds[i].set(s && !s.ink ? 1 : 0, s?.ink ? 1 : 0)
    }
    if (this.gpu) {
      const targetStep = this.size <= config.fluid.mobileResolution ? Math.max(config.fluid.timeStep, 1 / 39) : config.fluid.timeStep
      if (this.remainder >= targetStep) {
        this.step(this.remainder, fade)
        this.remainder = 0
      }
    } else if (samples.length && Math.floor((this.elapsed-dt)*11) !== Math.floor(this.elapsed*11)) {
      for (const s of samples.slice(0, 2)) {
        this.fallback.shift()
        this.fallback.push(new T.Vector4(s.x,s.y,this.elapsed,s.strength*(s.ink ? -.8 : .8)))
      }
    }
  }

  clear() {
    this.elapsed = 0
    this.remainder = 0
    this.fallback.forEach(source => source.set(0, 0, 0, 0))
    this.mesh.visible = false
    if (!this.gpu) return
    const prior = this.renderer.getRenderTarget()
    const color = this.renderer.getClearColor(new T.Color())
    const alpha = this.renderer.getClearAlpha()
    this.renderer.setClearColor(0, 0)
    for (const target of this.targets) {
      this.renderer.setRenderTarget(target)
      this.renderer.clear()
    }
    this.renderer.setRenderTarget(prior)
    this.renderer.setClearColor(color, alpha)
  }

  dispose() {
    this.targets.forEach(t => t.dispose())
    this.programs.forEach(p => p.dispose())
    this.quad.geometry.dispose()
  }
}
