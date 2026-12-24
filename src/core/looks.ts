import { newGrade } from './catalog'
import type { Curve, Grade, TextStyle } from './types'

const look = (props: Record<string, number>, curves: Partial<Grade['curves']> = {}): Grade => {
  const g = newGrade()
  return { ...g, props: { ...g.props, ...Object.fromEntries(Object.entries(props).map(([k, v]) => [k, { v }])) }, curves: { ...g.curves, ...curves } }
}
const s: Curve = [[0, 0], [0.25, 0.18], [0.75, 0.83], [1, 1]]

/** Ready-made colour, to start from. */
export const LOOKS: { name: string; grade: Grade }[] = [
  { name: 'Monsoon', grade: look({ warmth: -0.22, tint: -0.06, saturation: 0.82, shadows: 0.12, contrast: 0.08, liftX: -0.08, liftY: -0.1 }) },
  { name: 'Tea garden', grade: look({ vibrance: 0.35, warmth: 0.1, tint: -0.12, gammaL: 0.05, contrast: 0.1 }) },
  { name: 'Teal and orange', grade: look({ contrast: 0.16, vibrance: 0.2, liftX: -0.16, liftY: -0.08, gainX: 0.13, gainY: 0.05 }) },
  { name: 'Old print', grade: look({ fade: 0.5, warmth: 0.18, saturation: 0.75, tint: 0.05 }, { b: [[0, 0.08], [1, 0.9]] }) },
  { name: 'Night bus', grade: look({ exposure: -0.55, warmth: -0.28, contrast: 0.18, saturation: 0.85, gainX: 0.06 }) },
  { name: 'Golden hour', grade: look({ warmth: 0.38, highlights: -0.15, shadows: 0.15, saturation: 1.12, gainX: 0.06, gainY: 0.03 }) },
  { name: 'Silver', grade: look({ saturation: 0, contrast: 0.22, whites: 0.1 }, { rgb: s }) },
  { name: 'Bleached', grade: look({ saturation: 0.45, contrast: 0.35, highlights: 0.1 }, { rgb: s }) },
]

/** Titles to start from. `y` places it down the picture, as a share of its height. */
export const TITLES: { name: string; y: number; x?: number; style: Partial<TextStyle> }[] = [
  { name: 'Headline', y: 0, style: { text: 'Say it big', font: 'Anton', weight: 400, size: 0.2, animIn: 'rise', animOut: 'fade' } },
  { name: 'Name tag', y: 0.34, x: 0, style: { text: 'Name\nWhat they do', font: 'Archivo Variable', weight: 700, size: 0.055, align: 'left', box: true, boxColour: '#1d4f45f2', shadow: 0, animIn: 'slide', animOut: 'slide' } },
  { name: 'Typed', y: 0, style: { text: 'A quiet morning.', font: 'Space Grotesk Variable', weight: 500, size: 0.08, animIn: 'type', animTime: 1.6, animOut: 'fade' } },
  { name: 'Handwritten', y: 0, style: { text: 'wish you were here', font: 'Caveat Variable', weight: 700, size: 0.17, animIn: 'words', animTime: 1.2, animOut: 'fade' } },
  { name: 'Film title', y: 0, style: { text: 'The Last Ferry', font: 'Playfair Display Variable', weight: 500, size: 0.12, tracking: 0.04, animIn: 'blur', animOut: 'blur', animTime: 1.2 } },
  { name: 'Sticker', y: 0, style: { text: 'WOW', font: 'Bebas Neue', weight: 400, size: 0.26, colour: '#f4c430', outline: 0.6, outlineColour: '#16221f', animIn: 'pop', animOut: 'pop' } },
  { name: 'Bangla', y: 0, style: { text: 'শুভ সকাল', font: 'Hind Siliguri', weight: 700, size: 0.16, animIn: 'drop', animOut: 'fade' } },
  { name: 'Plain', y: 0, style: { text: 'Your words here', font: 'Archivo Variable', weight: 600, size: 0.09 } },
]
