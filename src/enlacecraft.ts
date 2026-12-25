// Talking to the EnlaceCraft editor inside an iframe, through its postMessage
// protocol (see "Embedding it in another page" in EnlaceCraft's README).

import { toBase64 } from './icons'

export const ENLACECRAFT_URL: string = import.meta.env.VITE_ENLACECRAFT_URL ?? 'https://enlacecraft.vercel.app/'

/** Largest editable drawing kept inside a figure so it can be opened again. */
export const MAX_DRAWING_CHARS = 500_000

export type EnlaceCraftDrawing = {
  src: string
  w: number
  h: number
  /** EnlaceCraft project JSON, or undefined when it is too large to keep. */
  drawing?: string
}

/** What to open the editor with: a saved drawing, a SMILES string, or nothing. */
export type EditorStart = { format: 'json' | 'smiles'; text: string } | null

export function editorUrl(hostOrigin: string): string {
  const url = new URL(ENLACECRAFT_URL, hostOrigin)
  url.searchParams.set('embed', '')
  url.searchParams.set('chrome', '')
  url.searchParams.set('origin', hostOrigin)
  return url.toString()
}

/** True when the project JSON has something drawn on its active tab. */
export function hasDrawing(json: string): boolean {
  try {
    const project = JSON.parse(json) as {
      activeTabId?: string
      tabs?: { id: string; molecule?: { atoms?: object }; annotations?: object }[]
    }
    const tab = project.tabs?.find((x) => x.id === project.activeTabId) ?? project.tabs?.[0]
    return Object.keys(tab?.molecule?.atoms ?? {}).length + Object.keys(tab?.annotations ?? {}).length > 0
  } catch {
    return false
  }
}

/** EnlaceCraft's editing size is small next to the board's icons, so drawings land at twice that. */
export const BOARD_SCALE = 2

/** Pixel density asked for when a drawing has to arrive as a PNG. */
export const PNG_SCALE = 4

/**
 * EnlaceCraft puts text notes (and reaction coefficients) in <foreignObject>,
 * which stops the board's own PNG export. Those drawings are taken as PNG instead.
 */
export const needsPicture = (svg: string) => svg.includes('<foreignObject')

/** A drawing's size in editor units, read without waiting for the image to decode. */
export function drawingSize(src: string): { w: number; h: number } | null {
  if (src.startsWith('data:image/png;base64,')) {
    // The width and height sit at bytes 16 to 23 of a PNG.
    const head = atob(src.slice(src.indexOf(',') + 1, src.indexOf(',') + 33))
    const at = (i: number) => [0, 1, 2, 3].reduce((n, k) => n * 256 + head.charCodeAt(i + k), 0)
    return head.length >= 24 ? { w: at(16) / PNG_SCALE, h: at(20) / PNG_SCALE } : null
  }
  if (!src.startsWith('data:image/svg+xml;base64,')) return null
  const tag = /<svg[^>]*>/.exec(atob(src.slice(src.indexOf(',') + 1)))?.[0] ?? ''
  const w = Number(/\swidth="([\d.]+)"/.exec(tag)?.[1])
  const h = Number(/\sheight="([\d.]+)"/.exec(tag)?.[1])
  return w > 0 && h > 0 ? { w, h } : null
}

/**
 * EnlaceCraft loads a SMILES string around its own origin, which is the top-left
 * corner of the canvas. This moves the view so the molecule sits in the middle.
 * Returns null when there is nothing to centre.
 */
export function centreView(json: string, width: number, height: number): string | null {
  try {
    const project = JSON.parse(json) as {
      tabs?: { molecule?: { atoms?: Record<string, { x: number; y: number }> }; view?: { scale: number; tx: number; ty: number } }[]
    }
    const tab = project.tabs?.[0]
    const atoms = Object.values(tab?.molecule?.atoms ?? {})
    if (!tab || !atoms.length) return null
    const middle = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2
    tab.view = { scale: 1, tx: width / 2 - middle(atoms.map((a) => a.x)), ty: height / 2 - middle(atoms.map((a) => a.y)) }
    return JSON.stringify(project)
  } catch {
    return null
  }
}

/** Turns the editor's SVG export into a picture for the board. */
export function svgToDrawing(exported: string, drawing: string, png?: string): EnlaceCraftDrawing {
  // Drop the white page behind the drawing, so it can sit on a coloured panel.
  const svg = exported.replace(/^(<svg[^>]*>)<rect [^>]*fill="#ffffff"\s*\/>/, '$1')
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  const w = Number(root.getAttribute('width'))
  const h = Number(root.getAttribute('height'))
  if (root.nodeName !== 'svg' || !(w > 0) || !(h > 0)) throw new Error('Could not draw that structure.')
  return {
    src: png ? `data:image/png;base64,${png}` : `data:image/svg+xml;base64,${toBase64(svg)}`,
    w,
    h,
    drawing: drawing.length <= MAX_DRAWING_CHARS ? drawing : undefined,
  }
}
