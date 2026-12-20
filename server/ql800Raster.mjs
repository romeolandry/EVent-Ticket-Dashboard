/**
 * Génération du flux « raster » Brother QL (QL-800) à partir d'un PNG,
 * sans Python ni dépendance npm (zlib de Node uniquement). Logique pure :
 * aucune E/S ici — l'envoi à l'imprimante est fait par printAgent.mjs.
 *
 * Référence : « Raster Command Reference QL-800/810W/820NWB » de Brother
 * (mêmes séquences que le CLI Python brother_ql).
 */
import { inflateSync } from 'node:zlib'

/** Largeur de la tête d'impression : 720 points = 90 octets par ligne. */
export const QL_DEVICE_DOTS = 720
export const QL_LINE_BYTES = QL_DEVICE_DOTS / 8

/**
 * Rouleaux continus (DK) supportés par la QL-800 : largeur imprimable et
 * marge droite en points (300 dpi), d'après la doc Brother / brother_ql.
 */
export const QL_ENDLESS_LABELS = {
  12: { widthMm: 12, printableDots: 106, rightMarginDots: 29 },
  29: { widthMm: 29, printableDots: 306, rightMarginDots: 6 },
  38: { widthMm: 38, printableDots: 413, rightMarginDots: 12 },
  50: { widthMm: 50, printableDots: 554, rightMarginDots: 12 },
  54: { widthMm: 54, printableDots: 590, rightMarginDots: 0 },
  62: { widthMm: 62, printableDots: 696, rightMarginDots: 12 },
}

/** Longueur max d'une étiquette continue sur QL-800 (≈ 1 m @ 300 dpi). */
export const QL_MAX_LINES = 11811

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Canaux par pixel selon le type de couleur PNG (8 bits / canal). */
const PNG_CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 }

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

/**
 * Décode un PNG 8 bits non entrelacé (gris, gris+alpha, RGB, RGBA — ce que
 * produit `canvas.toDataURL('image/png')`) en pixels RGBA.
 *
 * @param {Buffer} buffer
 * @returns {{ width: number, height: number, rgba: Uint8Array }}
 */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error('PNG invalide')
  }
  let offset = 8
  let header = null
  const idat = []
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('latin1', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    offset += 12 + length
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      }
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
  }
  if (!header || idat.length === 0) throw new Error('PNG incomplet')
  const { width, height, bitDepth, colorType, interlace } = header
  const channels = PNG_CHANNELS[colorType]
  if (bitDepth !== 8 || !channels || interlace !== 0) {
    throw new Error('format PNG non supporté (8 bits non entrelacé requis)')
  }
  if (width === 0 || height === 0) throw new Error('PNG vide')

  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  if (raw.length < height * (stride + 1)) throw new Error('PNG tronqué')

  const pixels = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    for (let x = 0; x < stride; x++) {
      const value = raw[src + x]
      const left = x >= channels ? pixels[dst + x - channels] : 0
      const up = y > 0 ? pixels[dst - stride + x] : 0
      const upLeft = y > 0 && x >= channels ? pixels[dst - stride + x - channels] : 0
      let out
      switch (filter) {
        case 0: out = value; break
        case 1: out = value + left; break
        case 2: out = value + up; break
        case 3: out = value + ((left + up) >> 1); break
        case 4: out = value + paeth(left, up, upLeft); break
        default: throw new Error(`filtre PNG inconnu (${filter})`)
      }
      pixels[dst + x] = out & 0xff
    }
  }

  if (channels === 4) return { width, height, rgba: pixels }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0, j = 0; i < pixels.length; i += channels, j += 4) {
    const gray = channels <= 2
    rgba[j] = pixels[i]
    rgba[j + 1] = gray ? pixels[i] : pixels[i + 1]
    rgba[j + 2] = gray ? pixels[i] : pixels[i + 2]
    rgba[j + 3] = channels === 2 ? pixels[i + 1] : channels === 4 ? pixels[i + 3] : 255
  }
  return { width, height, rgba }
}

/**
 * Convertit une image RGBA en lignes raster 1 bit pour la tête 720 points :
 * composition sur fond blanc, seuil de luminance, placement selon la marge
 * droite du rouleau, puis miroir horizontal (la QL imprime de droite à
 * gauche). Une image plus étroite que la zone imprimable est centrée.
 *
 * @param {{ width: number, height: number, rgba: Uint8Array }} image
 * @param {{ printableDots: number, rightMarginDots: number }} label
 * @param {number} threshold luminance (0-255) sous laquelle un point est noir
 * @returns {Buffer[]} une ligne de 90 octets par rangée de pixels
 */
export function imageToRasterLines(image, label, threshold = 160) {
  const { width, height, rgba } = image
  if (width > label.printableDots) {
    throw new Error(`image trop large (${width} px) pour l'étiquette (${label.printableDots} points)`)
  }
  const left = QL_DEVICE_DOTS - label.rightMarginDots - label.printableDots
  const xOffset = left + Math.floor((label.printableDots - width) / 2)
  const lines = []
  for (let y = 0; y < height; y++) {
    const line = Buffer.alloc(QL_LINE_BYTES)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const alpha = rgba[i + 3] / 255
      const lum =
        (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * alpha + 255 * (1 - alpha)
      if (lum >= threshold) continue
      const dot = QL_DEVICE_DOTS - 1 - (xOffset + x) // miroir
      line[dot >> 3] |= 0x80 >> (dot & 7)
    }
    lines.push(line)
  }
  return lines
}

/**
 * Construit le travail d'impression complet (octets à envoyer tels quels à
 * l'imprimante, en RAW) pour un PNG sur rouleau continu.
 *
 * @param {Buffer} png
 * @param {{ label?: string | number, cut?: boolean }} [options]
 * @returns {Buffer}
 */
export function buildQlRasterJob(png, { label = '62', cut = true } = {}) {
  const media = QL_ENDLESS_LABELS[String(label)]
  if (!media) {
    throw new Error(
      `étiquette « ${label} » non supportée (rouleaux continus : ${Object.keys(QL_ENDLESS_LABELS).join(', ')} mm)`,
    )
  }
  const lines = imageToRasterLines(decodePng(png), media)
  if (lines.length > QL_MAX_LINES) throw new Error('étiquette trop longue')

  const lineCount = Buffer.alloc(4)
  lineCount.writeUInt32LE(lines.length)
  const ESC = 0x1b

  const parts = [
    Buffer.alloc(400), // invalidate : vide un éventuel travail interrompu
    Buffer.from([ESC, 0x40]), // initialize
    Buffer.from([ESC, 0x69, 0x61, 0x01]), // mode raster
    Buffer.from([
      ESC, 0x69, 0x7a, // print information
      0x80 | 0x40 | 0x08 | 0x04 | 0x02, // valides : recover, qualité, longueur, largeur, type
      0x0a, // rouleau continu
      media.widthMm,
      0, // longueur : 0 = continu
      ...lineCount,
      0, // première page
      0,
    ]),
    Buffer.from([ESC, 0x69, 0x4d, cut ? 0x40 : 0x00]), // coupe automatique
    Buffer.from([ESC, 0x69, 0x41, 0x01]), // couper toutes les 1 étiquette
    Buffer.from([ESC, 0x69, 0x4b, cut ? 0x08 : 0x00]), // mode étendu : couper à la fin, monochrome
    Buffer.from([ESC, 0x69, 0x64, 35, 0]), // marge d'avance : 35 points (continu)
  ]
  const rowHeader = Buffer.from([0x67, 0x00, QL_LINE_BYTES]) // 'g' : ligne non compressée
  for (const line of lines) parts.push(rowHeader, line)
  parts.push(Buffer.from([0x1a])) // imprimer avec avance
  return Buffer.concat(parts)
}
