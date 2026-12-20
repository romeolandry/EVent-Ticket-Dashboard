/**
 * Configuration d'impression des badges. Persistée côté serveur
 * (`/api/settings?key=badge-config`) et partagée entre tous les
 * utilisateurs connectés ; localStorage sert de cache hors-ligne.
 */
export interface BadgeConfig {
  /**
   * Titre du bandeau tramé ; vide = titre de l'événement. Un « \n » force
   * la seconde ligne (2 lignes max).
   */
  customTitle: string
  showEventTitle: boolean
  showEmail: boolean
  showTicket: boolean
  showGroup: boolean
  /** Affiche le logo (favicon de l'application) en haut du badge. */
  showLogo: boolean
  /** Rendu couleur ou noir et blanc du badge imprimé. */
  colorMode: 'color' | 'bw'
  /** Clés des champs personnalisés WordPress affichés sur le badge. */
  fieldKeys: string[]
  /** Largeur du rouleau continu chargé dans la QL-800 (mm). */
  labelWidthMm: LabelWidthMm
  /** Longueur du badge imprimé (mm), coupe comprise. */
  labelLengthMm: number
}

/**
 * Rouleaux continus Brother DK supportés par la QL-800, avec leur largeur
 * imprimable en points à 300 dpi (doc Brother — même table que
 * server/ql800Raster.mjs). 62 mm = DK-22205, le format badge standard.
 */
export const LABEL_WIDTHS_MM = [62, 54, 50, 38, 29, 12] as const
export type LabelWidthMm = (typeof LABEL_WIDTHS_MM)[number]

export const LABEL_PRINTABLE_DOTS: Record<LabelWidthMm, number> = {
  62: 696,
  54: 590,
  50: 554,
  38: 413,
  29: 306,
  12: 106,
}

export const LABEL_LENGTH_MIN_MM = 25
export const LABEL_LENGTH_MAX_MM = 200

/** Résolution de la tête QL-800. */
export const PRINTER_DPI = 300

/** Millimètres → points à 300 dpi. */
export function mmToDots(mm: number): number {
  return Math.round((mm * PRINTER_DPI) / 25.4)
}

export const DEFAULT_BADGE_CONFIG: BadgeConfig = {
  customTitle: '',
  showEventTitle: true,
  // Modèle « Wach Auf » : titre, nom et groupe uniquement par défaut
  showEmail: false,
  showTicket: false,
  showGroup: true,
  showLogo: false,
  colorMode: 'color',
  fieldKeys: [],
  labelWidthMm: 62,
  labelLengthMm: 60,
}

function normalizeLabelWidth(value: unknown): LabelWidthMm {
  const width = Number(value)
  return (LABEL_WIDTHS_MM as readonly number[]).includes(width)
    ? (width as LabelWidthMm)
    : DEFAULT_BADGE_CONFIG.labelWidthMm
}

/** Longueur entière, bornée à [25, 200] mm ; défaut 60 si invalide. */
export function normalizeLabelLength(value: unknown): number {
  const length = Number(value)
  if (value === null || value === '' || !Number.isFinite(length)) {
    return DEFAULT_BADGE_CONFIG.labelLengthMm
  }
  return Math.min(LABEL_LENGTH_MAX_MM, Math.max(LABEL_LENGTH_MIN_MM, Math.round(length)))
}

export const BADGE_CONFIG_STORAGE_KEY = 'etp-badge-config'
export const BADGE_CONFIG_SETTING_KEY = 'badge-config'

/** Nettoie une valeur inconnue (serveur ou cache local) en BadgeConfig. */
export function normalizeBadgeConfig(value: unknown): BadgeConfig {
  const parsed = value && typeof value === 'object' ? (value as Partial<BadgeConfig>) : {}
  return {
    ...DEFAULT_BADGE_CONFIG,
    ...parsed,
    colorMode: parsed.colorMode === 'bw' ? 'bw' : 'color',
    fieldKeys: Array.isArray(parsed.fieldKeys)
      ? parsed.fieldKeys.filter((k): k is string => typeof k === 'string')
      : [],
    labelWidthMm: normalizeLabelWidth(parsed.labelWidthMm),
    labelLengthMm: normalizeLabelLength(parsed.labelLengthMm ?? DEFAULT_BADGE_CONFIG.labelLengthMm),
  }
}

export function loadBadgeConfig(storage: Storage = localStorage): BadgeConfig {
  try {
    const raw = storage.getItem(BADGE_CONFIG_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_BADGE_CONFIG }
    return normalizeBadgeConfig(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_BADGE_CONFIG }
  }
}

export function saveBadgeConfig(config: BadgeConfig, storage: Storage = localStorage): void {
  storage.setItem(BADGE_CONFIG_STORAGE_KEY, JSON.stringify(config))
}
