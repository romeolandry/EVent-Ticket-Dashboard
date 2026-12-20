import { describe, it, expect } from 'vitest'
import {
  DEFAULT_BADGE_CONFIG,
  LABEL_LENGTH_MAX_MM,
  LABEL_LENGTH_MIN_MM,
  mmToDots,
  normalizeBadgeConfig,
  normalizeLabelLength,
} from '@/types/badge'

describe('types/badge — format de l’étiquette', () => {
  it('format par défaut : rouleau 62 mm, badge de 60 mm', () => {
    expect(DEFAULT_BADGE_CONFIG.labelWidthMm).toBe(62)
    expect(DEFAULT_BADGE_CONFIG.labelLengthMm).toBe(60)
    // Ancienne config partagée sans champs de taille → défauts appliqués
    const legacy = normalizeBadgeConfig({ showEmail: false })
    expect(legacy.labelWidthMm).toBe(62)
    expect(legacy.labelLengthMm).toBe(60)
  })

  it('60 mm = 709 points à 300 dpi', () => {
    expect(mmToDots(60)).toBe(709)
    expect(mmToDots(62)).toBe(732)
    expect(mmToDots(25.4)).toBe(300)
  })

  it('accepte une largeur de rouleau plus petite et une longueur réduite ou augmentée', () => {
    const smaller = normalizeBadgeConfig({ labelWidthMm: 29, labelLengthMm: 40 })
    expect(smaller.labelWidthMm).toBe(29)
    expect(smaller.labelLengthMm).toBe(40)
    const longer = normalizeBadgeConfig({ labelWidthMm: '50', labelLengthMm: '90' })
    expect(longer.labelWidthMm).toBe(50)
    expect(longer.labelLengthMm).toBe(90)
  })

  it('rejette une largeur que la QL-800 ne supporte pas (> 62 mm ou inconnue)', () => {
    expect(normalizeBadgeConfig({ labelWidthMm: 102 }).labelWidthMm).toBe(62)
    expect(normalizeBadgeConfig({ labelWidthMm: 60 }).labelWidthMm).toBe(62)
    expect(normalizeBadgeConfig({ labelWidthMm: 'abc' }).labelWidthMm).toBe(62)
  })

  it('borne la longueur entre 25 et 200 mm et l’arrondit au millimètre', () => {
    expect(normalizeLabelLength(10)).toBe(LABEL_LENGTH_MIN_MM)
    expect(normalizeLabelLength(500)).toBe(LABEL_LENGTH_MAX_MM)
    expect(normalizeLabelLength(60.4)).toBe(60)
    expect(normalizeLabelLength('')).toBe(60)
    expect(normalizeLabelLength(null)).toBe(60)
    expect(normalizeLabelLength('n/a')).toBe(60)
  })
})
