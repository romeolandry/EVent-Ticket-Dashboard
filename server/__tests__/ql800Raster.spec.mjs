import { describe, it, expect } from 'vitest'
import { deflateSync } from 'node:zlib'
import {
  QL_DEVICE_DOTS,
  QL_ENDLESS_LABELS,
  QL_LINE_BYTES,
  buildQlRasterJob,
  decodePng,
  imageToRasterLines,
} from '../ql800Raster.mjs'

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Encodeur PNG minimal pour les tests (CRC à zéro : le décodeur l'ignore). */
function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, data, Buffer.alloc(4)])
}

function encodePng(width, height, pixels, { colorType = 6, filter = 0 } = {}) {
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType]
  const stride = width * channels
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  const raw = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = filter
    for (let x = 0; x < stride; x++) {
      const value = pixels[y * stride + x]
      // filtre 1 (Sub) : on encode la différence avec le pixel de gauche
      const left = filter === 1 && x >= channels ? pixels[y * stride + x - channels] : 0
      raw[y * (stride + 1) + 1 + x] = (value - left) & 0xff
    }
  }
  return Buffer.concat([
    PNG_MAGIC,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Image RGBA blanche avec des pixels noirs aux positions données. */
function rgbaImage(width, height, black = []) {
  const px = new Uint8Array(width * height * 4).fill(255)
  for (const [x, y] of black) px.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3)
  return px
}

function dotIsSet(line, dot) {
  return (line[dot >> 3] & (0x80 >> (dot & 7))) !== 0
}

describe('server/ql800Raster — decodePng', () => {
  it('décode un PNG RGBA', () => {
    const px = rgbaImage(3, 2, [[1, 1]])
    const image = decodePng(encodePng(3, 2, px))
    expect(image.width).toBe(3)
    expect(image.height).toBe(2)
    expect(Array.from(image.rgba)).toEqual(Array.from(px))
  })

  it('applique les filtres de ligne (Sub)', () => {
    const px = Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 255])
    expect(Array.from(decodePng(encodePng(2, 1, px, { filter: 1 })).rgba)).toEqual(Array.from(px))
  })

  it('convertit niveaux de gris et RGB en RGBA', () => {
    expect(Array.from(decodePng(encodePng(1, 1, [7], { colorType: 0 })).rgba)).toEqual([7, 7, 7, 255])
    expect(Array.from(decodePng(encodePng(1, 1, [1, 2, 3], { colorType: 2 })).rgba)).toEqual([
      1, 2, 3, 255,
    ])
  })

  it('rejette un contenu qui n’est pas un PNG', () => {
    expect(() => decodePng(Buffer.from('nope'))).toThrow('PNG invalide')
    expect(() => decodePng(PNG_MAGIC)).toThrow('PNG incomplet')
  })
})

describe('server/ql800Raster — imageToRasterLines', () => {
  const label62 = QL_ENDLESS_LABELS[62]

  it('produit une ligne de 90 octets par rangée, miroir horizontal', () => {
    // 696 px : x = 0 est le bord gauche de la zone imprimable
    const width = label62.printableDots
    const lines = imageToRasterLines(
      { width, height: 2, rgba: rgbaImage(width, 2, [[0, 0], [width - 1, 1]]) },
      label62,
    )
    expect(lines).toHaveLength(2)
    expect(lines.every((l) => l.length === QL_LINE_BYTES)).toBe(true)
    const left = QL_DEVICE_DOTS - label62.rightMarginDots - label62.printableDots
    // pixel le plus à gauche → point de tête le plus à droite (miroir)
    expect(dotIsSet(lines[0], QL_DEVICE_DOTS - 1 - left)).toBe(true)
    expect(dotIsSet(lines[1], label62.rightMarginDots)).toBe(true)
    expect(lines[0].reduce((n, b) => n + b.toString(2).split('1').length - 1, 0)).toBe(1)
  })

  it('laisse en blanc les pixels clairs et transparents', () => {
    const rgba = Uint8Array.from([200, 200, 200, 255, 0, 0, 0, 0])
    const [line] = imageToRasterLines({ width: 2, height: 1, rgba }, label62)
    expect(line.every((b) => b === 0)).toBe(true)
  })

  it('rejette une image plus large que la zone imprimable', () => {
    const width = label62.printableDots + 1
    expect(() =>
      imageToRasterLines({ width, height: 1, rgba: rgbaImage(width, 1) }, label62),
    ).toThrow('image trop large')
  })
})

describe('server/ql800Raster — buildQlRasterJob', () => {
  const png = encodePng(696, 3, rgbaImage(696, 3, [[10, 1]]))

  it('enchaîne invalidate, init, mode raster, infos média, coupe, lignes, impression', () => {
    const job = buildQlRasterJob(png)
    expect(job.subarray(0, 400).every((b) => b === 0)).toBe(true)
    expect(Array.from(job.subarray(400, 406))).toEqual([0x1b, 0x40, 0x1b, 0x69, 0x61, 0x01])
    // ESC i z : rouleau continu 62 mm, longueur 0, 3 lignes
    expect(Array.from(job.subarray(406, 419))).toEqual([
      0x1b, 0x69, 0x7a, 0xce, 0x0a, 62, 0, 3, 0, 0, 0, 0, 0,
    ])
    expect(Array.from(job.subarray(419, 423))).toEqual([0x1b, 0x69, 0x4d, 0x40]) // auto cut
    expect(Array.from(job.subarray(423, 427))).toEqual([0x1b, 0x69, 0x41, 0x01])
    expect(Array.from(job.subarray(427, 431))).toEqual([0x1b, 0x69, 0x4b, 0x08]) // cut at end
    expect(Array.from(job.subarray(431, 436))).toEqual([0x1b, 0x69, 0x64, 35, 0])
    const rows = job.subarray(436, job.length - 1)
    expect(rows.length).toBe(3 * (3 + QL_LINE_BYTES))
    expect(Array.from(rows.subarray(0, 3))).toEqual([0x67, 0x00, QL_LINE_BYTES])
    expect(job[job.length - 1]).toBe(0x1a)
  })

  it('sans coupe si cut = false', () => {
    const job = buildQlRasterJob(png, { cut: false })
    expect(job[422]).toBe(0x00)
    expect(job[430]).toBe(0x00)
  })

  it('rejette une étiquette non supportée', () => {
    expect(() => buildQlRasterJob(png, { label: '62red' })).toThrow('non supportée')
  })
})

describe('server/ql800Raster — étiquette de 62 × 60 mm', () => {
  // Image produite par le dashboard pour 62 × 60 mm : 696 × 639 px
  // (60 mm = 709 points, moins 2 × 35 points d'avance ajoutés par l'imprimante)
  const HEIGHT = 709 - 2 * 35
  const png = encodePng(696, HEIGHT, rgbaImage(696, HEIGHT, [[0, 0], [695, HEIGHT - 1]]))

  it('annonce 639 lignes raster sur rouleau continu 62 mm', () => {
    const job = buildQlRasterJob(png, { label: '62' })
    const info = job.subarray(406, 419)
    expect(info[4]).toBe(0x0a) // continu
    expect(info[5]).toBe(62) // largeur mm
    expect(info.readUInt32LE(7)).toBe(HEIGHT)
  })

  it('contient exactement une ligne de 90 octets par pixel de hauteur', () => {
    const job = buildQlRasterJob(png, { label: '62' })
    const rows = job.subarray(436, job.length - 1)
    expect(rows.length).toBe(HEIGHT * (3 + QL_LINE_BYTES))
    // marge de coupe : avance de 35 points (≈ 3 mm) en tête et en fin
    expect(Array.from(job.subarray(431, 436))).toEqual([0x1b, 0x69, 0x64, 35, 0])
  })

  it('refuse l’image 62 mm sur un rouleau plus étroit (29 mm)', () => {
    expect(() => buildQlRasterJob(png, { label: '29' })).toThrow('image trop large')
  })
})
