import { describe, it, expect, vi } from 'vitest'
import {
  FEED_MARGIN_DOTS,
  LABEL_WIDTH_PX,
  labelImageSize,
  renderBadgePng,
  type BadgeRenderData,
} from '@/services/badgeCanvas'

/** Canvas 2D factice : largeur de texte proportionnelle à la taille de police. */
function createMockCanvas() {
  const calls = { fillText: [] as string[], fonts: [] as string[], drawImage: 0, filters: [] as string[] }
  let font = '16px sans-serif'
  const ctx = {
    fillStyle: '',
    textAlign: '',
    textBaseline: '',
    filter: 'none',
    get font() {
      return font
    },
    set font(value: string) {
      font = value
    },
    fillRect: vi.fn<() => void>(),
    fillText: vi.fn<(text: string) => void>((text: string) => {
      calls.fillText.push(String(text))
      calls.fonts.push(font)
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
    rect: vi.fn<() => void>(),
    fill: vi.fn<() => void>(),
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
  const scratch = createMockCanvas()
  const final = createMockCanvas()
  return {
    createCanvas: vi
      .fn<() => HTMLCanvasElement>()
      .mockReturnValueOnce(scratch.canvas)
      .mockReturnValueOnce(final.canvas),
    loadImage: vi.fn<(src: string) => Promise<HTMLImageElement | null>>(
      async (_src: string) => ({ width: 48, height: 48 }) as HTMLImageElement,
    ),
    scratch,
    final,
  }
}

const FULL_BADGE: BadgeRenderData = {
  logoUrl: 'http://localhost/favicon.png',
  eventTitle: 'Gebetskonferenz 2026',
  name: 'Alice Dupont',
  groupLabel: 'Groupe 2',
  ticket: 'T-1234',
  email: 'alice@example.com',
  fields: [{ label: 'Enfants', value: '2' }],
  colorMode: 'color',
}

describe('services/badgeCanvas — renderBadgePng', () => {
  it('dessine tous les éléments du badge à la largeur QL-800 (62 mm)', async () => {
    const deps = mountDeps()
    const png = await renderBadgePng(FULL_BADGE, deps)

    expect(png).toMatch(/^data:image\/png;base64,/)
    expect(deps.scratch.canvas.width).toBe(LABEL_WIDTH_PX)
    expect(deps.final.canvas.width).toBe(LABEL_WIDTH_PX)
    expect(deps.final.canvas.height).toBeGreaterThan(0)
    expect(deps.final.canvas.height).toBeLessThan(1600)

    const texts = deps.scratch.calls.fillText
    expect(texts).toContain('GEBETSKONFERENZ 2026')
    expect(texts).toContain('Alice Dupont')
    expect(texts).toContain('Groupe 2')
    expect(texts).toContain('T-1234')
    expect(texts).toContain('alice@example.com')
    expect(texts).toContain('Enfants : 2')
    expect(deps.scratch.calls.drawImage).toBe(1) // logo
  })

  it('réduit la taille du nom trop long pour tenir sur l’étiquette', async () => {
    const deps = mountDeps()
    const longName = `${'Jean-Baptiste-Maximilien-'.repeat(2)}Dupont`
    await renderBadgePng({ ...FULL_BADGE, name: longName, logoUrl: null }, deps)

    const index = deps.scratch.calls.fillText.indexOf(longName)
    expect(index).toBeGreaterThanOrEqual(0)
    const usedSize = Number(deps.scratch.calls.fonts[index]?.match(/(\d+)px/)?.[1])
    expect(usedSize).toBeLessThan(48) // taille réduite au lieu de déborder
  })

  it('imprime un badge sans logo si l’image est indisponible', async () => {
    const deps = mountDeps()
    deps.loadImage.mockResolvedValue(null)
    const png = await renderBadgePng(FULL_BADGE, deps)

    expect(png).toMatch(/^data:image\/png;base64,/)
    expect(deps.scratch.calls.drawImage).toBe(0)
    expect(deps.scratch.calls.fillText).toContain('Alice Dupont')
  })

  it('passe le logo en niveaux de gris en mode noir et blanc', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...FULL_BADGE, colorMode: 'bw' }, deps)

    expect(deps.scratch.calls.filters).toContain('grayscale(1)')
  })

  it('produit une étiquette de 62 × 60 mm aux dimensions exactes (696 × 639 px)', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...FULL_BADGE, labelWidthMm: 62, labelLengthMm: 60 }, deps)

    // 60 mm = 709 points, moins l'avance de 35 points ajoutée par la QL-800
    // en début et en fin d'étiquette → étiquette coupée de 60 mm
    expect(labelImageSize(62, 60)).toEqual({ width: 696, height: 709 - 2 * FEED_MARGIN_DOTS })
    expect(deps.final.canvas.width).toBe(696)
    expect(deps.final.canvas.height).toBe(639)
  })

  it('centre le contenu dans l’étiquette de 60 mm sans l’agrandir', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...FULL_BADGE, labelWidthMm: 62, labelLengthMm: 60 }, deps)

    const args = deps.final.ctx.drawImage.mock.calls[0] as number[]
    const [, , , srcW, srcH, dx, dy, dw, dh] = args
    expect(srcW).toBe(LABEL_WIDTH_PX)
    expect(dw).toBeLessThanOrEqual(696)
    expect(dh).toBeLessThanOrEqual(639)
    expect(dw! / dh!).toBeCloseTo(srcW! / srcH!) // proportions conservées
    expect(dx).toBeCloseTo((696 - dw!) / 2)
    expect(dy).toBeCloseTo((639 - dh!) / 2)
  })

  it('réduit le contenu pour une étiquette plus courte (30 mm)', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...FULL_BADGE, labelWidthMm: 62, labelLengthMm: 30 }, deps)

    const height = labelImageSize(62, 30).height
    expect(deps.final.canvas.height).toBe(height)
    const [, , , , , , , dw, dh] = deps.final.ctx.drawImage.mock.calls[0] as number[]
    expect(dh).toBeCloseTo(height)
    expect(dw).toBeLessThan(696)
  })

  it('utilise la largeur imprimable d’un rouleau plus étroit (29 mm = 306 px)', async () => {
    const deps = mountDeps()
    await renderBadgePng({ ...FULL_BADGE, labelWidthMm: 29, labelLengthMm: 90 }, deps)

    expect(deps.final.canvas.width).toBe(306)
    expect(deps.final.canvas.height).toBe(labelImageSize(29, 90).height)
    const [, , , , , , , dw] = deps.final.ctx.drawImage.mock.calls[0] as number[]
    expect(dw).toBeLessThanOrEqual(306)
  })
})
