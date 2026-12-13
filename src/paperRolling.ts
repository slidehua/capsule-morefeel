import * as T from 'three'
import { config, smooth } from './config'

export const paperColumns = 110
export const paperRows = 12

export function paperGeometry() {
  const n = (paperColumns + 1) * (paperRows + 1)
  const geometry = new T.BufferGeometry()
  const uv = new Float32Array(n * 4)
  const indices: number[] = []
  for (let layer = 0; layer < 2; layer++) {
    for (let row = 0; row <= paperRows; row++) {
      for (let col = 0; col <= paperColumns; col++) {
        const i = layer * n + row * (paperColumns + 1) + col
        uv[2 * i] = col / paperColumns
        uv[2 * i + 1] = row / paperRows
        if (row < paperRows && col < paperColumns) {
          const top = i + paperColumns + 1
          if (layer === 0) indices.push(i, i + 1, top, i + 1, top + 1, top)
          else indices.push(i, top, i + 1, i + 1, top, top + 1)
        }
      }
    }
  }
  const join = (i: number, j: number) => indices.push(i, j, i + n, j, j + n, i + n)
  for (let col = 0; col < paperColumns; col++) {
    join(col + 1, col)
    const i = paperRows * (paperColumns + 1) + col
    join(i, i + 1)
  }
  for (let row = 0; row < paperRows; row++) {
    const i = row * (paperColumns + 1)
    join(i, i + paperColumns + 1)
    join(i + 2 * paperColumns + 1, i + paperColumns)
  }
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 6), 3).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  return geometry
}

export function paperPoint(u: number, v: number, height: number, roll: number, wave: number, time: number, layer = 0) {
  const w = config.paper.width
  const x = (u - .5) * w
  const y = (v - .5) * height
  const edge = w * (.5 - roll)
  const curledLength = Math.max(0, x - edge)
  const radius = .185 + (1 - roll) * .07
  const theta = curledLength / (radius - .019 * (curledLength / w))
  const spiral = radius - .00285 * theta
  const thickness = layer ? -.013 : 0
  const baseCurl = Math.pow(Math.abs(u - .52) * 2, 3) * .135 + .049 * Math.sin(v * 3.7 + u * 5.4)
  const waterShape = wave * (.14 * Math.sin(u * 6.6 - time * 1.45 + v * 2.1) + .07 * Math.cos(v * 7 + time * .92))
  const contour = (1 - smooth(0, .65, roll)) * (baseCurl + waterShape)
  const centerShift = smooth(.63, 1, roll) * w / 2
  const curlX = edge + (spiral - thickness) * Math.sin(theta)
  const curlZ = radius - (spiral - thickness) * Math.cos(theta)
  return [
    (curledLength > 0 ? curlX : x) + centerShift,
    y + .016 * Math.sin(u * 16 + v * 8) * (2 * Math.abs(v - .5)),
    contour + (curledLength > 0 ? curlZ : thickness),
  ] as const
}

export function deformPaper(geometry: T.BufferGeometry, height: number, roll: number, wave: number, time: number) {
  const points = geometry.getAttribute('position') as T.BufferAttribute
  let i = 0
  for (let layer = 0; layer < 2; layer++) {
    for (let row = 0; row <= paperRows; row++) {
      for (let col = 0; col <= paperColumns; col++) {
        const point = paperPoint(col / paperColumns, row / paperRows, height, roll, wave, time, layer)
        points.setXYZ(i++, ...point)
      }
    }
  }
  points.needsUpdate = true
  geometry.computeVertexNormals()
}
