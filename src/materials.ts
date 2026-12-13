import * as T from 'three'

export const noiseGLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise21(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),
             mix(hash21(i+vec2(0,1)),hash21(i+1.),f.x),f.y);
}
float fbm(vec2 p) {
  float n = 0., a = .5;
  for(int i=0;i<4;i++) {
    n += a*noise21(p);
    p = mat2(.8,.6,-.6,.8)*p*2.06 + 4.5;
    a *= .5;
  }
  return n;
}
`

export function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export function surfaceDissolve(material: T.Material, kind: 'shell' | 'paper') {
  const amount = { value: -0.1 }
  material.customProgramCacheKey = () => `erode-${kind}`
  material.onBeforeCompile = shader => {
    shader.uniforms.erosion = amount
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vErode;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvErode = vec3(uv, position.z);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vErode; uniform float erosion;
        ${noiseGLSL}`)
      .replace('#include <alphatest_fragment>', `
        float grain = fbm(vErode.xy * ${kind === 'paper' ? 'vec2(23.,16.)' : 'vec2(12.,8.)'});
        float boundary = mix(grain, vErode.y, ${kind === 'paper' ? '.09' : '.28'});
        if (boundary < erosion) discard;
        float fray = 1.0 - smoothstep(erosion, erosion + .045, boundary);
        diffuseColor.rgb *= mix(1., .84, fray);
        #include <alphatest_fragment>`)
  }
  return amount
}

export function studioEnvironment(renderer: T.WebGLRenderer) {
  const studio = new T.Scene()
  studio.background = new T.Color('#839bb4')
  const geometry = new T.PlaneGeometry(1, 1)
  const panel = (x: number, y: number, z: number, w: number, h: number, color: string, power: number) => {
    const mat = new T.MeshBasicMaterial({ color, side: T.DoubleSide })
    mat.color.multiplyScalar(power)
    const light = new T.Mesh(geometry, mat)
    light.position.set(x, y, z)
    light.scale.set(w, h, 1)
    light.lookAt(0, 0, 0)
    studio.add(light)
  }
  panel(-4, 4.5, 2.8, 3.7, 5, '#e8f5ff', 4.2)
  panel(4, 2.2, -2, 1.1, 5, '#ffffff', 3.8)
  panel(-4, .4, -3.6, .42, 6, '#233952', .19)
  panel(2, 4.5, 5, 2.5, .42, '#f4f5ff', 3.2)
  panel(.3, -2, 4, 6, 2, '#99b7d1', 1.18)
  panel(-3.5, 1, 5, .21, 6, '#ffffff', 3)
  const generator = new T.PMREMGenerator(renderer)
  const target = generator.fromScene(studio, 0.03)
  generator.dispose()
  geometry.dispose()
  studio.traverse(object => {
    if (object instanceof T.Mesh) object.material.dispose()
  })
  return target
}

export function makeTable(color: string) {
  const material = new T.ShaderMaterial({
    uniforms: { base: { value: new T.Color(color) } },
    vertexShader: /* glsl */ `
      varying vec3 location;
      void main() {
        location = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(location,1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 base; varying vec3 location;
      ${noiseGLSL}
      void main(){
        vec2 p = location.xz;
        float grain = (hash21(gl_FragCoord.xy) - .5) * .015;
        float plaster = (fbm(p * 8.) - .45) * .04;
        float light = exp(-dot((p-vec2(-2.,-2.))*vec2(.105,.18),(p-vec2(-2.,-2.))*vec2(.105,.18)));
        float shade = smoothstep(-10.,12.,p.x + p.y*.36);
        vec3 col = base * (.84 + .19*light - .053*shade + grain + plaster);
        gl_FragColor = vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  const floor = new T.Mesh(new T.PlaneGeometry(200, 200), material)
  floor.rotation.x = -Math.PI / 2
  return floor
}

export function makeShadow(opacity: number, caustic = false) {
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { strength: { value: opacity }, caustic: { value: caustic ? 1 : 0 } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: /* glsl */ `
      uniform float strength, caustic; varying vec2 vUv;
      ${noiseGLSL}
      void main(){
        vec2 p=(vUv-.5)*2.; float r=length(p);
        float shadow= exp(-3.9*r*r)*(1.-smoothstep(.65,1.,r));
        float seam=exp(-pow((r-.53+.04*sin(6.*p.x))*16.,2.));
        float ray= .42+.58*smoothstep(.22,.74,fbm(p*9.));
        vec3 color=mix(vec3(.085,.135,.23),vec3(.79,.91,1.),caustic);
        gl_FragColor=vec4(color, strength*mix(shadow,seam*ray,caustic));
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material)
  mesh.rotation.x = -Math.PI / 2
  return mesh
}
