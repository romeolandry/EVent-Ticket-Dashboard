/**
 * Agent local d'impression Brother QL-800 — à lancer sur le PC relié à
 * l'imprimante (USB), PAS dans le conteneur Docker du dashboard :
 *
 *     node server/printAgent.mjs
 *
 * Aucune dépendance npm : Node ≥ 22 suffit. L'agent écoute sur 127.0.0.1:9100
 * et n'accepte que des PNG. Deux backends :
 *
 *   - `windows` (défaut sous Windows) : l'agent génère lui-même le flux
 *     raster Brother (server/ql800Raster.mjs) et l'envoie en RAW à
 *     l'imprimante Windows installée par le pilote Brother officiel
 *     (« Brother QL-800 »). Ni Python, ni brother_ql, ni changement de pilote.
 *   - `brother_ql` (défaut ailleurs, ex. Linux) : CLI Python brother_ql
 *     (`python3 -m pip install brother_ql`, `brother_ql discover`).
 *
 * Coupe automatique en fin d'étiquette dans les deux cas.
 *
 * Variables d'environnement :
 *   QL800_BACKEND  (windows sous Windows, sinon brother_ql)
 *   QL800_HOST     (127.0.0.1)
 *   QL800_PORT     (9100)
 *   QL800_MODEL    (QL-800 — backend brother_ql)
 *   QL800_PRINTER  (windows : nom de l'imprimante, « Brother QL-800 » ;
 *                   brother_ql : URI, file:///dev/usb/lp0)
 *   QL800_LABEL    (62 — rouleau par défaut ; le dashboard envoie le sien à
 *                   chaque impression : champ `label` du POST /print)
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  agentConfigFromEnv,
  buildBrotherQlArgs,
  parsePngDataUrl,
  resolveLabel,
  WINDOWS_SPOOLER_WORKER_SCRIPT,
} from './ql800Print.mjs'
import { buildQlRasterJob, QL_ENDLESS_LABELS } from './ql800Raster.mjs'

const WINDOWS_LABELS = Object.keys(QL_ENDLESS_LABELS)

const config = agentConfigFromEnv(process.env)
const PRINT_TIMEOUT_MS = 30_000
const MAX_IMAGE_BYTES = 8_000_000

/** Lance un processus ; résout { code, stdout, stderr }, rejette au timeout. */
function run(command, args, { env, timeoutMs = PRINT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += String(chunk)))
    child.stderr.on('data', (chunk) => (stderr += String(chunk)))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${command} : délai dépassé`))
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

/**
 * Processus PowerShell unique (cf. WINDOWS_SPOOLER_WORKER_SCRIPT) : une
 * requête JSON par ligne, traitées une à la fois. Relancé automatiquement
 * s'il meurt ou ne répond plus.
 */
class SpoolerWorker {
  child = null
  ready = null
  pending = null
  buffer = ''
  chain = Promise.resolve()

  start() {
    // Script passé en -EncodedCommand (UTF-16LE base64) : stdin reste
    // réservé aux commandes JSON lues par la boucle du worker.
    const encoded = Buffer.from(WINDOWS_SPOOLER_WORKER_SCRIPT, 'utf16le').toString('base64')
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true },
    )
    this.child = child
    this.buffer = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk
      let index
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index).trim()
        this.buffer = this.buffer.slice(index + 1)
        if (!line.startsWith('{')) continue
        const pending = this.pending
        this.pending = null
        try {
          pending?.resolve(JSON.parse(line))
        } catch (error) {
          pending?.reject(error)
        }
      }
    })
    child.stderr.on('data', (chunk) => (stderr += String(chunk)))
    const onExit = (reason) => {
      if (this.child !== child) return
      this.child = null
      this.ready = null
      const message = stderr.trim().split('\n').slice(-3).join(' ') || reason
      this.pending?.reject(new Error(`worker PowerShell arrêté : ${message}`))
      this.pending = null
    }
    child.on('error', (error) => onExit(error.message))
    child.on('close', (code) => onExit(`code ${code}`))
    this.ready = this.#await(60_000) // Add-Type : compilation C# au démarrage
  }

  #await(timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        this.stop()
        reject(new Error('le spouleur Windows ne répond pas (délai dépassé)'))
      }, timeoutMs)
      this.pending = {
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      }
    })
  }

  stop() {
    const child = this.child
    this.child = null
    this.ready = null
    child?.kill()
  }

  /** Envoie une commande ; résout la réponse { ok, detail }. */
  request(command, timeoutMs = PRINT_TIMEOUT_MS) {
    const task = async () => {
      if (!this.child) this.start()
      await this.ready
      const reply = this.#await(timeoutMs)
      this.child.stdin.write(`${JSON.stringify(command)}\n`)
      return reply
    }
    const result = this.chain.then(task)
    this.chain = result.catch(() => {})
    return result
  }
}

const spooler = new SpoolerWorker()

/**
 * Vérifie que l'imprimante est utilisable ; { ready, code, detail }.
 * code : ready | not_found | disconnected | offline | no_media | cover_open
 *        | jammed | backend_missing | error
 */
async function checkBackend() {
  try {
    if (config.backend === 'windows') {
      const reply = await spooler.request({ op: 'check', printer: config.printer })
      return { ready: reply.ok, code: reply.code || (reply.ok ? 'ready' : 'error'), detail: reply.detail }
    }
    const { code } = await run('brother_ql', ['--help'], { timeoutMs: 10_000 })
    return code === 0
      ? { ready: true, code: 'ready', detail: 'brother_ql disponible' }
      : { ready: false, code: 'backend_missing', detail: 'brother_ql introuvable' }
  } catch (error) {
    return { ready: false, code: 'error', detail: String(error?.message ?? error) }
  }
}

/** Imprime un PNG via le backend configuré ; rejette avec un message utile. */
async function printPng(png, label) {
  const id = randomUUID()
  if (config.backend === 'windows') {
    const job = buildQlRasterJob(png, { label })
    const jobPath = join(tmpdir(), `etp-badge-${id}.bin`)
    try {
      await writeFile(jobPath, job)
      const reply = await spooler.request({ op: 'print', printer: config.printer, file: jobPath })
      if (!reply.ok) throw new Error(reply.detail || 'impression Windows échouée')
    } finally {
      await rm(jobPath, { force: true }).catch(() => {})
    }
    return
  }

  const imagePath = join(tmpdir(), `etp-badge-${id}.png`)
  try {
    await writeFile(imagePath, png)
    const args = buildBrotherQlArgs({
      model: config.model,
      printer: config.printer,
      label,
      imagePath,
    })
    const { code, stderr } = await run('brother_ql', args)
    if (code !== 0) throw new Error(stderr || `brother_ql a échoué (code ${code})`)
  } finally {
    await rm(imagePath, { force: true }).catch(() => {})
  }
}

function corsHeaders() {
  // Pages servies par n'importe quelle origine : l'agent ne traite que des
  // impressions et n'expose aucune donnée sensible. Private-Network : requis
  // par Chrome quand une page publique (https://…) appelle 127.0.0.1.
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Max-Age': '600',
  }
}

function json(res, status, body) {
  res.writeHead(status, { ...corsHeaders(), 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readBody(req, maxBytes) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > maxBytes) throw new Error('payload trop grand')
  }
  return JSON.parse(body || '{}')
}

// Une seule impression à la fois : la QL-800 n'a qu'une tête et deux
// travaux entrelacés dans le spouleur donneraient des étiquettes mêlées.
let queue = Promise.resolve()
function enqueue(task) {
  const result = queue.then(task)
  queue = result.catch(() => {})
  return result
}

let backendStatus = { ready: false, code: 'checking', detail: 'vérification en cours' }

async function handlePrint(req, res) {
  let body
  try {
    body = await readBody(req, MAX_IMAGE_BYTES * 2)
  } catch {
    return json(res, 400, { error: 'invalid_body' })
  }
  const png = parsePngDataUrl(body?.image, MAX_IMAGE_BYTES)
  if (!png) return json(res, 400, { error: 'invalid_image' })
  const label = resolveLabel(body?.label, config, WINDOWS_LABELS)
  if (!label) return json(res, 400, { error: 'invalid_label', detail: `étiquette « ${body?.label} » non supportée` })

  try {
    await enqueue(() => printPng(png, label))
    console.log(`[ql-800] badge imprimé (rouleau ${label} mm, ${png.length} octets)`)
    return json(res, 200, { ok: true })
  } catch (error) {
    const detail = String(error?.message ?? error)
    console.error('[ql-800]', detail)
    // Re-vérifie l'imprimante (débranchée, éteinte…) pour /healthz
    backendStatus = await checkBackend()
    return json(res, 502, { error: 'print_failed', detail })
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders())
      return res.end()
    }
    if (url.pathname === '/healthz' && req.method === 'GET') {
      backendStatus = await checkBackend()
      return json(res, 200, {
        ok: true,
        ready: backendStatus.ready,
        code: backendStatus.code,
        detail: backendStatus.detail,
        backend: config.backend,
        model: config.model,
        printer: config.printer,
        label: config.label,
        // Compatibilité avec les anciens clients (champ historique)
        brotherQl: backendStatus.ready,
      })
    }
    if (url.pathname === '/print' && req.method === 'POST') {
      return await handlePrint(req, res)
    }
    return json(res, 404, { error: 'not_found' })
  } catch (error) {
    console.error('[ql-800]', error)
    return json(res, 500, { error: 'internal_error' })
  }
})

server.on('error', (error) => {
  console.error(
    error?.code === 'EADDRINUSE'
      ? `[ql-800] le port ${config.port} est déjà utilisé (agent déjà lancé ?) — QL800_PORT pour en changer`
      : `[ql-800] ${error?.message ?? error}`,
  )
  process.exit(1)
})

server.listen(config.port, config.host, async () => {
  console.log(
    `[ql-800] agent prêt sur http://${config.host}:${config.port} ` +
      `(backend ${config.backend}, imprimante « ${config.printer} », étiquette ${config.label} mm)`,
  )
  backendStatus = await checkBackend()
  if (backendStatus.ready) console.log(`[ql-800] imprimante OK — ${backendStatus.detail}`)
  else console.warn(`[ql-800] ATTENTION : ${backendStatus.detail}`)
})
