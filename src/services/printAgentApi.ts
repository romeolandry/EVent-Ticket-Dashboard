/**
 * Client HTTP de l'agent local d'impression Brother QL-800
 * (server/printAgent.mjs, lancé sur le PC relié à l'imprimante).
 */
import { normalizeAgentUrl } from '@/types/ql800'

export interface PrintAgentStatus {
  ok: boolean
  /** Imprimante utilisable (backend vérifié par l'agent). */
  ready?: boolean
  /**
   * État machine : ready | not_found | disconnected | offline | no_media |
   * cover_open | jammed | backend_missing | error (absent sur anciens agents).
   */
  code?: string
  /** Détail lisible de l'état (ex. « imprimante introuvable »). */
  detail?: string
  backend?: 'windows' | 'brother_ql'
  model?: string
  printer?: string
  label?: string
  /** Champ historique des agents antérieurs (= ready). */
  brotherQl?: boolean
}

/** L'agent déclare-t-il l'imprimante prête ? (compatible anciens agents) */
export function isAgentReady(status: PrintAgentStatus): boolean {
  return status.ready ?? status.brotherQl ?? false
}

/** Erreur dont le message est une clé exploitable côté UI. */
export class PrintAgentError extends Error {
  constructor(
    public readonly code: 'unreachable' | 'failed',
    detail?: string,
  ) {
    super(detail ?? code)
    this.name = 'PrintAgentError'
  }
}

/**
 * Teste la disponibilité de l'agent (GET /healthz). Timeout 10 s : sous
 * Windows l'agent interroge le spouleur via PowerShell (~1-2 s).
 */
export async function pingPrintAgent(agentUrl: string): Promise<PrintAgentStatus> {
  try {
    const response = await fetch(`${normalizeAgentUrl(agentUrl)}/healthz`, {
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new PrintAgentError('unreachable')
    return (await response.json()) as PrintAgentStatus
  } catch (error) {
    if (error instanceof PrintAgentError) throw error
    throw new PrintAgentError('unreachable')
  }
}

/**
 * Envoie un PNG (data URL) à l'agent pour impression immédiate. `labelWidthMm`
 * indique le rouleau chargé (ex. 62) ; absent = rouleau par défaut de l'agent.
 */
export async function printBadgeOnQl800(
  agentUrl: string,
  pngDataUrl: string,
  labelWidthMm?: number,
): Promise<void> {
  let response: Response
  try {
    response = await fetch(`${normalizeAgentUrl(agentUrl)}/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        labelWidthMm ? { image: pngDataUrl, label: String(labelWidthMm) } : { image: pngDataUrl },
      ),
      // > délai côté agent (30 s) pour recevoir son message d'erreur
      signal: AbortSignal.timeout(40_000),
    })
  } catch {
    throw new PrintAgentError('unreachable')
  }
  if (!response.ok) {
    const detail = await response
      .json()
      .then((body) => String(body?.detail ?? body?.error ?? ''))
      .catch(() => '')
    throw new PrintAgentError('failed', detail || `HTTP ${response.status}`)
  }
}
