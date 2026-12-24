import type { Curve } from './types'

/** A smooth line through the points that never swings past them (Fritsch–Carlson), as 256 steps from 0 to 1. */
export function curveTable(points: Curve, steps = 256): Float32Array {
  const p = [...points].sort((a, b) => a[0] - b[0]), n = p.length, out = new Float32Array(steps)
  if (!n) return out.map((_, i) => i / (steps - 1))
  const slope = p.slice(1).map((q, i) => (q[1] - p[i][1]) / Math.max(q[0] - p[i][0], 1e-6))
  const m = p.map((_, i) => (i === 0 ? (slope[0] ?? 0) : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2))
  slope.forEach((s, i) => {
    if (!s) return void (m[i] = m[i + 1] = 0)
    const a = m[i] / s, b = m[i + 1] / s, k = a * a + b * b
    if (k > 9) {
      m[i] = (3 * a * s) / Math.sqrt(k)
      m[i + 1] = (3 * b * s) / Math.sqrt(k)
    }
  })
  for (let i = 0, k = 0; i < steps; i++) {
    const x = i / (steps - 1)
    if (x <= p[0][0]) out[i] = p[0][1]
    else if (x >= p[n - 1][0]) out[i] = p[n - 1][1]
    else {
      while (x > p[k + 1][0]) k++
      const h = p[k + 1][0] - p[k][0], t = (x - p[k][0]) / h
      out[i] = (2 * t ** 3 - 3 * t * t + 1) * p[k][1] + (t ** 3 - 2 * t * t + t) * h * m[k] + (3 * t * t - 2 * t ** 3) * p[k + 1][1] + (t ** 3 - t * t) * h * m[k + 1]
    }
    out[i] = Math.min(1, Math.max(0, out[i]))
  }
  return out
}
