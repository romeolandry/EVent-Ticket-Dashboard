/**
 * Rendu du badge en PNG pour l'impression directe sur Brother QL-800
 * (rouleau continu, 62 mm DK-22205 par défaut), dessiné directement aux
 * dimensions exactes de l'étiquette (largeur imprimable × longueur, 300 dpi).
 *
 * Mise en page (modèle « Wach Auf Gelsenkirchen 2026 ») :
 *
 *   ╭────────────────────────────────╮
 *   │░░░░░░░ Titre gras italique ░░░░│  bandeau tramé (points), 1–2 lignes
 *   │░░░░░░░ sur deux lignes ░░░░░░░░│
 *   │                                │
 *   │        Prénom Nom              │  nom, grand, centré
 *   │                                │
 *   │          Gruppe: 1             │  groupe, petit
 *   │   (billet, email, champs…)     │  options, plus petit
 *   ╰────────────────────────────────╯
 *
 * Noir et blanc par construction (imprimante monochrome).
 */
import { LABEL_PRINTABLE_DOTS, mmToDots, type LabelWidthMm } from '@/types/badge'

/** Largeur imprimable d'un rouleau 62 mm sur QL-800 (300 dpi). */
export const LABEL_WIDTH_PX = 696

/**
 * Avance (marge) que la QL-800 ajoute en début et en fin d'étiquette
 * continue (ESC i d = 35 points, ≈ 3 mm) : retirée de la hauteur de l'image
 * pour que l'étiquette coupée mesure la longueur demandée.
 */
export const FEED_MARGIN_DOTS = 35

/** Longueur utilisée quand aucune n'est fournie (mm). */
const DEFAULT_LENGTH_MM = 60

/** Dimensions en pixels de l'image à envoyer pour une étiquette donnée. */
export function labelImageSize(widthMm: LabelWidthMm, lengthMm: number) {
  return {
    width: LABEL_PRINTABLE_DOTS[widthMm],
    height: Math.max(1, mmToDots(lengthMm) - 2 * FEED_MARGIN_DOTS),
  }
}

export interface BadgeField {
  label: string
  value: string
}

/** Contenu du badge, déjà résolu (titre, libellés i18n…). */
export interface BadgeRenderData {
  /** URL du logo, null = pas de logo. */
  logoUrl: string | null
  /** Titre du bandeau ; « \n » force un retour à la ligne (2 lignes max). */
  eventTitle: string | null
  name: string
  /** Libellé du groupe (ex. « Gruppe: 2 »), null = pas de groupe. */
  groupLabel: string | null
  ticket: string | null
  email: string | null
  fields: BadgeField[]
  colorMode: 'color' | 'bw'
  /** Largeur du rouleau (mm) ; défaut 62. */
  labelWidthMm?: LabelWidthMm
  /** Longueur de l'étiquette (mm) ; défaut 60. */
  labelLengthMm?: number | null
}

export interface BadgeCanvasDeps {
  createCanvas?: () => HTMLCanvasElement
  /** Charge une image ; null si indisponible (le badge part sans logo). */
  loadImage?: (src: string) => Promise<HTMLImageElement | null>
}

/** Police du modèle (Arial / Helvetica). */
const FONT_STACK = 'Arial, "Helvetica Neue", Helvetica, sans-serif'
const INK = '#000000'

function font(size: number, weight = 400, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.round(size)}px ${FONT_STACK}`
}

function loadImageDefault(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** Chemin d'un rectangle arrondi (roundRect natif ou repli en arcs). */
function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, radius)
    return
  }
  const r = Math.min(radius, width / 2, height / 2)
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

/**
 * Plus grande taille (entre max et min) pour laquelle chaque ligne tient
 * dans maxWidth. Retourne min si rien ne tient (fillText compresse alors).
 */
function fitSize(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  maxWidth: number,
  max: number,
  min: number,
  weight: number,
  italic = false,
): number {
  for (let size = max; size > min; size -= 1) {
    ctx.font = font(size, weight, italic)
    if (lines.every((line) => ctx.measureText(line).width <= maxWidth)) return size
  }
  return min
}

/**
 * Découpe le titre du bandeau : retours à la ligne explicites (« \n »)
 * respectés, sinon coupure en deux lignes équilibrées si le titre est trop
 * long pour une seule ligne à taille lisible. 2 lignes maximum.
 */
export function splitTitle(
  ctx: CanvasRenderingContext2D,
  title: string,
  maxWidth: number,
  comfortableSize: number,
): string[] {
  const explicit = title
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (explicit.length > 1) return [explicit[0]!, explicit.slice(1).join(' ')]
  const single = explicit[0] ?? ''
  ctx.font = font(comfortableSize, 700, true)
  const words = single.split(/\s+/)
  if (ctx.measureText(single).width <= maxWidth || words.length < 2) return [single]
  // Coupure qui minimise la largeur de la plus longue des deux lignes
  let best: string[] = [single]
  let bestWidth = Infinity
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')]
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width))
    if (width < bestWidth) {
      bestWidth = width
      best = lines
    }
  }
  return best
}

/** Trame de points du bandeau (gris clair une fois imprimé en noir pur). */
function drawDots(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  step: number,
): void {
  const dot = Math.max(1, Math.round(step / 4))
  ctx.fillStyle = INK
  let row = 0
  for (let dy = y + step / 2; dy < y + height; dy += step, row++) {
    const offset = row % 2 === 0 ? 0 : step / 2
    for (let dx = x + offset + step / 2; dx < x + width; dx += step) {
      ctx.fillRect(Math.round(dx), Math.round(dy), dot, dot)
    }
  }
}

/**
 * Dessine le badge et retourne une data URL PNG (`data:image/png;base64,…`)
 * prête à être envoyée à l'agent d'impression QL-800 (POST /print).
 */
export async function renderBadgePng(
  data: BadgeRenderData,
  deps: BadgeCanvasDeps = {},
): Promise<string> {
  const createCanvas = deps.createCanvas ?? (() => document.createElement('canvas'))
  const loadImage = deps.loadImage ?? loadImageDefault

  const { width: W, height: H } = labelImageSize(
    data.labelWidthMm ?? 62,
    data.labelLengthMm || DEFAULT_LENGTH_MM,
  )
  // Échelle de référence : maquette dessinée pour 696 × 639 px (62 × 60 mm)
  const s = Math.min(W / LABEL_WIDTH_PX, H / 639)

  const canvas = createCanvas()
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas 2d indisponible')

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // Cadre arrondi
  const line = Math.max(2, Math.round(6 * s))
  const inset = Math.max(line, Math.round(10 * s))
  const frame = { x: inset, y: inset, w: W - 2 * inset, h: H - 2 * inset }
  const radius = Math.round(30 * s)
  const pad = Math.round(22 * s)
  const innerWidth = frame.w - 2 * pad
  const cx = W / 2

  // Bandeau : titre et/ou logo sur fond tramé
  const logo = data.logoUrl ? await loadImage(data.logoUrl) : null
  const title = data.eventTitle?.trim() ?? ''
  let bodyTop = frame.y + pad
  if (title || logo) {
    const maxBand = frame.h * 0.42
    const logoSize = logo ? Math.min(maxBand - 2 * pad, 120 * s) : 0
    const titleWidth = innerWidth - pad - (logo ? logoSize + pad : 0)
    const lines = title ? splitTitle(ctx, title, titleWidth, 48 * s) : []
    const lineFactor = 1.12
    const maxTitleSize = Math.min(54 * s, (maxBand - 2 * pad) / (lines.length * lineFactor || 1))
    const titleSize = lines.length
      ? fitSize(ctx, lines, titleWidth, maxTitleSize, 18 * s, 700, true)
      : 0
    const textHeight = lines.length * titleSize * lineFactor
    const bandHeight = Math.min(maxBand, Math.max(textHeight, logoSize) + 2 * pad)

    ctx.save()
    roundedRectPath(ctx, frame.x, frame.y, frame.w, frame.h, radius)
    ctx.clip()
    drawDots(ctx, frame.x, frame.y, frame.w, bandHeight, Math.max(3, Math.round(8 * s)))
    ctx.restore()

    if (logo) {
      const scale = Math.min(logoSize / logo.width, logoSize / logo.height)
      const w = logo.width * scale
      const h = logo.height * scale
      const lx = lines.length ? frame.x + pad : cx - w / 2
      if (data.colorMode === 'bw' && 'filter' in ctx) ctx.filter = 'grayscale(1)'
      ctx.drawImage(logo, lx, frame.y + (bandHeight - h) / 2, w, h)
      ctx.filter = 'none'
    }

    if (lines.length) {
      const titleCx = logo ? frame.x + pad + logoSize + pad + (titleWidth + pad) / 2 : cx
      ctx.font = font(titleSize, 700, true)
      ctx.fillStyle = INK
      const firstY = frame.y + bandHeight / 2 - ((lines.length - 1) * titleSize * lineFactor) / 2
      lines.forEach((text, i) => {
        ctx.fillText(text, titleCx, firstY + i * titleSize * lineFactor, titleWidth)
      })
    }
    bodyTop = frame.y + bandHeight
  }

  // Corps : nom, groupe, puis options (billet, email, champs) — réduits
  // ensemble si l'étiquette est trop courte.
  const extras = [
    data.ticket,
    data.email,
    ...data.fields.map((field) => `${field.label}: ${field.value}`),
  ].filter((text): text is string => !!text)
  const bodyBottom = frame.y + frame.h - pad
  const bodyHeight = Math.max(1, bodyBottom - bodyTop)

  const nameSize = fitSize(ctx, [data.name], innerWidth, 64 * s, 20 * s, 400)
  let groupSize = 30 * s
  let extraSize = 24 * s
  const gap = 26 * s
  const stackHeight = (k: number) =>
    nameSize * k +
    (data.groupLabel ? gap * k + groupSize * k : 0) +
    extras.length * (extraSize * 1.35 * k) +
    (extras.length ? gap * 0.6 * k : 0)
  const k = Math.min(1, bodyHeight / stackHeight(1))
  const finalName = nameSize * k
  groupSize *= k
  extraSize *= k

  let y = bodyTop + (bodyHeight - stackHeight(k)) / 2 + finalName / 2
  ctx.fillStyle = INK
  ctx.font = font(finalName, 400)
  ctx.fillText(data.name, cx, y, innerWidth)
  y += finalName / 2

  if (data.groupLabel) {
    y += gap * k + groupSize / 2
    ctx.font = font(groupSize, 400)
    ctx.fillText(data.groupLabel, cx, y, innerWidth)
    y += groupSize / 2
  }

  if (extras.length) {
    y += gap * 0.6 * k
    ctx.font = font(extraSize, 400)
    for (const text of extras) {
      y += (extraSize * 1.35) / 2
      ctx.fillText(text, cx, y, innerWidth)
      y += (extraSize * 1.35) / 2
    }
  }

  // Cadre par-dessus la trame pour un bord net
  ctx.strokeStyle = INK
  ctx.lineWidth = line
  roundedRectPath(ctx, frame.x, frame.y, frame.w, frame.h, radius)
  ctx.stroke()

  return canvas.toDataURL('image/png')
}
