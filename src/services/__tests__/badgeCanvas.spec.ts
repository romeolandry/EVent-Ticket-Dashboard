import { describe, it, expect, vi } from 'vitest'
import {
  FEED_MARGIN_DOTS,
  labelImageSize,
  renderBadgePng,
  splitTitle,
  type BadgeRenderData,
} from '@/services/badgeCanvas'

interface TextCall {
  text: string
  font: string
  x: number
  y: number
}

/** Canvas 2D factice : largeur de texte proportionnelle à la taille de police. */
function createMockCanvas() {
  const calls = {
    texts: [] as TextCall[],
    fillRects: [] as number[][],
    drawImage: 0,
    filters: [] as string[],
    clips: 0,
    strokes: 0,
  }
  let font = '16px sans-serif'
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: '',
    textBaseline: '',
    filter: 'none',
    get font() {
      return font
    },
    set font(value: string) {
      font = value
    },
    fillRect: vi.fn<(...args: number[]) => void>((...args: number[]) => {
      calls.fillRects.push(args)
    }),
    fillText: vi.fn<(text: string, x: number, y: number) => void>((text, x, y) => {
      calls.texts.push({ text: String(text), font, x, y })
    }),
    drawImage: vi.fn<(...args: unknown[]) => void>(() => {
      calls.drawImage++
      if (ctx.filter !== 'none') calls.filters.push(ctx.filter)
    }),
    measureText: vi.fn<(text: string) => { width: number }>((text: string) => {
      const size = Number(font.match(/(\d+)px/)?.[1] ?? 16)
      return { width: String(text).length * (size / 2) }
    }),
    beginPath: vi.fn<() => void>(),
    roundRect: vi.fn<() => void>(),
    save: vi.fn<() => void>(),
    restore: vi.fn<() => void>(),
    clip: vi.fn<() => void>(() => {
      calls.clips++
    }),
    stroke: vi.fn<() => void>(() => {
      calls.strokes++
    }),
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn<() => typeof ctx>(() => ctx),
    toDataURL: vi.fn<() => string>(() => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='),
  }
  return { canvas: canvas as unknown as HTMLCanvasElement, ctx, calls }
}

function mountDeps() {
  const mock = createMockCanvas()
  return {
    createCanvas: vi.fn<() => HTMLCanvasElement>(() => mock.canvas),
    loadImage: vi.fn<(src: string) => Promise<HTMLImageElement | null>>(
      async (_src: string) => ({ width: 48, height: 48 }) as HTMLImageElement,
    ),
    mock,
  }
}

/** Badge du modèle « Wach Auf Gelsenkirchen 2026 ». */
const MODEL_BADGE: BadgeRenderData = {
  logoUrl: null,
  eventTitle: 'Wach Auf\nGelsenkirchen 2026',
  name: 'Max Mustermann',
  groupLabel: 'Gruppe: 1',
  ticket: null,
  email: null,
  fields: [],
  colorMode: 'bw',
}

const texts = (deps: ReturnType<typeof mountDeps>) => deps.mock.calls.texts.map((c) => c.text)
const sizeOf = (call: TextCall | undefined) => Number(call?.font.match(/(\d+)px/)?.[1])

describe('services/badgeCanvas — modèle Wach Auf', () => {
  it('dessine le titre sur deux lignes, le nom puis le groupe, dans cet ordre vertical', async () => {
    const deps = mountDeps()
    const png = await renderBadgePng(MODEL_BADGE, deps)

    expect(png).toMatch(/^data:image\/png;base64,/)
    expect(texts(deps)).toEqual(['Wach Auf', 'Gelsenkirchen 2026', 'Max Mustermann', 'Gruppe: 1'])
    const [line1, line2, name, group] = deps.mock.calls.texts
    expect(line1!.y).toBeLessThan(line2!.y)
    expect(line2!.y).toBeLessThan(name!.y)
    expect(name!.y).toBeLessThan(group!.y)
  })

  it('titre en gras italique, nom en grand, groupe en petit', async () => {
    const deps = mountDeps()
    await renderBadgePng(MODEL_BADGE, deps)

    const [title, , name, group] = deps.mock.calls.texts
    expect(title!.font).toMatch(/^italic 700 /)
    expect(name!.font).toMatch(/^400 /)
    expect(sizeOf(name)).toBeGreaterThan(sizeOf(group) * 1.5)
  })

  it('cadre arrondi tracé et bandeau tramé limité au cadre', async () => {
    const deps = mountDeps()
    await renderBadgePng(MODEL_BADGE, deps)

    expect(deps.mock.ctx.roundRect).toHaveBeenCalled()
    expect(deps.mock.calls.strokes).toBe(1) // cadre
    expect(deps.mock.calls.clips).toBe(1) // trame découpée au cadre arrondi
    // fond blanc + des centaines de points de trame
    expect(deps.mock.calls.fillRects.length).toBeGreaterThan(500)
    const dots = deps.mock.calls.fillRects.slice(1)
    const maxDotY = Math.max(...dots.map(([, y]) => y!))
    const name = deps.mock.calls.texts[2]!
    expect(maxDotY).toBeLessThan(name.y) // trame uniquement dans le bandeau
  })

  it('sans titre ni logo : pas de bandeau tramé', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...MODEL_BADGE, eventTitle: null }, deps)

    expect(deps.mock.calls.clips).toBe(0)
    expect(texts(deps)).toEqual(['Max Mustermann', 'Gruppe: 1'])
  })

  it('ajoute billet, email et champs sous le groupe quand ils sont activés', async () => {
    const deps = mountDeps()
    await renderBadgePng(
      {
        ...MODEL_BADGE,
        ticket: 'alle anderen',
        email: 'max@example.com',
        fields: [{ label: 'Kinder', value: '2' }],
      },
      deps,
    )
    expect(texts(deps).slice(4)).toEqual(['alle anderen', 'max@example.com', 'Kinder: 2'])
  })

  it('réduit la taille du nom trop long pour tenir dans le cadre', async () => {
    const deps = mountDeps()
    const longName = `${'Jean-Baptiste-Maximilien-'.repeat(2)}Dupont`
    await renderBadgePng({ ...MODEL_BADGE, name: longName }, deps)

    const call = deps.mock.calls.texts.find((c) => c.text === longName)
    expect(sizeOf(call)).toBeLessThan(64)
  })

  it('logo dans le bandeau, en niveaux de gris en mode noir et blanc', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...MODEL_BADGE, logoUrl: 'http://localhost/favicon.png' }, deps)

    expect(deps.mock.calls.drawImage).toBe(1)
    expect(deps.mock.calls.filters).toContain('grayscale(1)')
  })

  it('imprime sans logo si l’image est indisponible', async () => {
    const deps = mountDeps()
    deps.loadImage.mockResolvedValue(null)
    await renderBadgePng({ ...MODEL_BADGE, logoUrl: 'http://localhost/favicon.png' }, deps)

    expect(deps.mock.calls.drawImage).toBe(0)
    expect(texts(deps)).toContain('Max Mustermann')
  })
})

describe('services/badgeCanvas — splitTitle', () => {
  const ctx = createMockCanvas().ctx as unknown as CanvasRenderingContext2D

  it('respecte le retour à la ligne explicite (2 lignes max)', () => {
    expect(splitTitle(ctx, 'Wach Auf\nGelsenkirchen 2026', 600, 40)).toEqual([
      'Wach Auf',
      'Gelsenkirchen 2026',
    ])
    expect(splitTitle(ctx, 'A\nB\nC', 600, 40)).toEqual(['A', 'B C'])
  })

  it('garde un titre court sur une ligne', () => {
    expect(splitTitle(ctx, 'Wach Auf', 600, 40)).toEqual(['Wach Auf'])
  })

  it('coupe un titre long en deux lignes équilibrées', () => {
    const lines = splitTitle(
      ctx,
      'Gebetskonferenz 2026 in Gelsenkirchen – Jetzt Tickets sichern!',
      600,
      40,
    )
    expect(lines).toHaveLength(2)
    expect(lines.join(' ')).toBe('Gebetskonferenz 2026 in Gelsenkirchen – Jetzt Tickets sichern!')
    // la plus longue ligne fait au plus ~60 % du titre
    expect(Math.max(lines[0]!.length, lines[1]!.length)).toBeLessThan(0.6 * 62)
  })
})

describe('services/badgeCanvas — format de l’étiquette', () => {
  it('62 × 60 mm par défaut : image de 696 × 639 px', async () => {
    const deps = mountDeps()
    await renderBadgePng(MODEL_BADGE, deps)

    // 60 mm = 709 points, moins l'avance de 35 points ajoutée par la QL-800
    // en début et en fin d'étiquette → étiquette coupée de 60 mm
    expect(labelImageSize(62, 60)).toEqual({ width: 696, height: 709 - 2 * FEED_MARGIN_DOTS })
    expect(deps.mock.canvas.width).toBe(696)
    expect(deps.mock.canvas.height).toBe(639)
  })

  it('étiquette plus courte (40 mm) : tout le contenu reste dans le cadre', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...MODEL_BADGE, labelLengthMm: 40 }, deps)

    const height = labelImageSize(62, 40).height
    expect(deps.mock.canvas.height).toBe(height)
    for (const call of deps.mock.calls.texts) {
      expect(call.y).toBeGreaterThan(0)
      expect(call.y).toBeLessThan(height)
    }
  })

  it('rouleau plus étroit (29 mm) : largeur imprimable de 306 px', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...MODEL_BADGE, labelWidthMm: 29, labelLengthMm: 90 }, deps)

    expect(deps.mock.canvas.width).toBe(306)
    expect(deps.mock.canvas.height).toBe(labelImageSize(29, 90).height)
    for (const call of deps.mock.calls.texts) {
      expect(call.x).toBe(153) // centré
    }
  })
})
