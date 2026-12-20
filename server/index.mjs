/**
 * Serveur de production : SPA statique + API d'authentification par email.
 *
 * - POST /api/auth { email }  → session si l'email est autorisé
 * - GET/PUT /api/access-list  → superuser uniquement
 * - GET/PUT /api/groups?event → groupes de travail partagés (session requise)
 * - GET/PUT /api/settings?key → paramètres applicatifs partagés (session requise)
 * - GET  /config.js           → config runtime générée depuis l'environnement
 * - GET  /healthz
 *
 * La liste des emails autorisés est stockée dans DATA_DIR/allowed-emails.json
 * (hors racine web : jamais servie, jamais envoyée aux visiteurs). Les groupes
 * de travail vivent dans la base SQLite DATA_DIR/groups.db (table
 * attendee_group : une ligne par participant, réécrite à chaque changement) —
 * partagés entre tous les clients connectés.
 */
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isAllowedEmail,
  isSuperuserEmail,
  isValidEmail,
  normalizeEmail,
  parseSuperuserEmails,
  sanitizeEmailList,
} from './accessList.mjs'
import { groupsFileName, sanitizeGroupState } from './groupsStore.mjs'
import {
  isValidEventId,
  openGroupsDb,
  readGroupState,
  readSetting,
  saveGroupState,
  saveSetting,
} from './groupsDb.mjs'

const PORT = Number(process.env.PORT ?? 8080)
const HOST = process.env.HOST ?? '0.0.0.0'
const DATA_DIR = process.env.DATA_DIR ?? '/data'
const DIST_DIR = process.env.DIST_DIR ?? fileURLToPath(new URL('../dist', import.meta.url))
const SUPERUSER_EMAIL = process.env.SUPERUSER_EMAIL ?? ''
const SESSION_TTL_MS = 12 * 60 * 60 * 1000
const ALLOWED_EMAILS_FILE = join(DATA_DIR, 'allowed-emails.json')

/** Sessions en mémoire : token → { email, isSuperuser, expiresAt } */
const sessions = new Map()

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

function wpConfig() {
  return {
    base: (process.env.WP_API_URL || process.env.VITE_WP_API_URL || '').replace(/\/$/, ''),
    user: process.env.WP_AUTH_USER || process.env.VITE_WP_AUTH_USER || '',
    password: process.env.WP_AUTH_PASSWORD || process.env.VITE_WP_AUTH_PASSWORD || '',
  }
}

async function loadAllowedEmails() {
  try {
    const raw = JSON.parse(await readFile(ALLOWED_EMAILS_FILE, 'utf8'))
    return Array.isArray(raw?.emails) ? raw.emails : []
  } catch {
    return []
  }
}

async function saveAllowedEmails(emails) {
  await mkdir(DATA_DIR, { recursive: true })
  // Écriture atomique : fichier temporaire puis renommage
  const tmp = `${ALLOWED_EMAILS_FILE}.tmp`
  await writeFile(tmp, JSON.stringify({ emails }, null, 2), 'utf8')
  await rename(tmp, ALLOWED_EMAILS_FILE)
}

function sessionFrom(req) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const session = sessions.get(token)
  if (!session) return null
  if (session.expiresAt < Date.now()) {
    sessions.delete(token)
    return null
  }
  return session
}

function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(payload)
}

async function readRawBody(req, maxBytes = 10_000) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > maxBytes) throw new Error('payload trop grand')
  }
  return body
}

async function readBody(req, maxBytes = 10_000) {
  return JSON.parse((await readRawBody(req, maxBytes)) || '{}')
}

async function handleAuth(req, res) {
  let email
  try {
    email = (await readBody(req)).email
  } catch {
    return json(res, 400, { error: 'invalid_body' })
  }
  if (!isValidEmail(email)) return json(res, 400, { error: 'invalid_email' })

  const allowedEmails = await loadAllowedEmails()
  if (!isAllowedEmail(email, { superuserEmail: SUPERUSER_EMAIL, allowedEmails })) {
    return json(res, 403, { error: 'not_allowed' })
  }

  const token = randomUUID()
  const session = {
    email: normalizeEmail(email),
    isSuperuser: isSuperuserEmail(email, SUPERUSER_EMAIL),
    expiresAt: Date.now() + SESSION_TTL_MS,
  }
  sessions.set(token, session)
  return json(res, 200, { token, email: session.email, isSuperuser: session.isSuperuser })
}

async function handleAccessList(req, res) {
  const session = sessionFrom(req)
  if (!session?.isSuperuser) return json(res, 403, { error: 'forbidden' })

  if (req.method === 'GET') {
    return json(res, 200, { emails: await loadAllowedEmails() })
  }

  let emails
  try {
    emails = (await readBody(req)).emails
  } catch {
    return json(res, 400, { error: 'invalid_body' })
  }
  if (!Array.isArray(emails)) return json(res, 400, { error: 'invalid_body' })

  const { cleaned, invalid } = sanitizeEmailList(emails)
  if (invalid.length > 0) {
    return json(res, 400, { error: 'invalid_emails', invalid })
  }
  await saveAllowedEmails(cleaned)
  return json(res, 200, { emails: cleaned })
}

const groupsDb = openGroupsDb(DATA_DIR)

async function loadGroups(eventId) {
  const state = readGroupState(groupsDb, eventId)
  if (state.saved) {
    return { count: state.count, map: state.map, excludeEmails: state.excludeEmails }
  }
  // Migration unique depuis l'ancien stockage JSON (groups-<eventId>.json)
  try {
    const legacy = JSON.parse(await readFile(join(DATA_DIR, groupsFileName(eventId)), 'utf8'))
    const migrated = sanitizeGroupState(legacy)
    saveGroupState(groupsDb, eventId, migrated)
    return migrated
  } catch {
    return { count: state.count, map: state.map, excludeEmails: [] }
  }
}

/**
 * Groupes de travail partagés entre tous les clients connectés : tout
 * utilisateur authentifié peut lire et écrire l'état d'un événement.
 * Chaque PUT écrit le groupe de chaque participant dans SQLite (colonne
 * attendee_group.group_number).
 */
async function handleGroups(req, res, url) {
  const session = sessionFrom(req)
  if (!session) return json(res, 401, { error: 'unauthorized' })

  const eventId = isValidEventId(url.searchParams.get('event'))
  if (eventId == null) return json(res, 400, { error: 'invalid_event' })

  if (req.method === 'GET') {
    return json(res, 200, await loadGroups(eventId))
  }

  let state
  try {
    // Un état de groupes peut dépasser 10 Ko (gros événements)
    state = sanitizeGroupState(await readBody(req, 1_000_000))
  } catch {
    return json(res, 400, { error: 'invalid_body' })
  }
  saveGroupState(groupsDb, eventId, state)
  return json(res, 200, state)
}

const SETTINGS_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

/**
 * Paramètres applicatifs partagés entre tous les utilisateurs connectés
 * (ex. key « badge-config ») — persistés dans app_settings (SQLite).
 */
async function handleSettings(req, res, url) {
  const session = sessionFrom(req)
  if (!session) return json(res, 401, { error: 'unauthorized' })

  const key = url.searchParams.get('key') ?? ''
  if (!SETTINGS_KEY_RE.test(key)) return json(res, 400, { error: 'invalid_key' })

  if (req.method === 'GET') {
    return json(res, 200, { key, value: readSetting(groupsDb, key) })
  }

  let body
  try {
    body = await readBody(req, 100_000)
  } catch {
    return json(res, 400, { error: 'invalid_body' })
  }
  if (!('value' in body)) return json(res, 400, { error: 'invalid_body' })
  saveSetting(groupsDb, key, body.value)
  return json(res, 200, { key, value: body.value })
}

async function handleLogout(req, res) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  sessions.delete(token)
  return json(res, 200, { ok: true })
}

/**
 * Proxy vers l'API WordPress : les identifiants Basic ne vivent que sur le
 * serveur — jamais dans le bundle JavaScript. Session valide requise.
 */
async function handleWpProxy(req, res, url) {
  const session = sessionFrom(req)
  if (!session) return json(res, 401, { error: 'unauthorized' })

  const { base, user, password } = wpConfig()
  if (!base) return json(res, 500, { error: 'wp_api_not_configured' })

  const target = `${base}/wp-json${url.pathname.slice('/wp-api'.length)}${url.search}`
  const headers = { Accept: 'application/json' }
  if (user && password) {
    headers.Authorization = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64')
  }

  const init = { method: req.method, headers }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    headers['Content-Type'] = 'application/json'
    try {
      init.body = await readRawBody(req)
    } catch {
      return json(res, 400, { error: 'invalid_body' })
    }
  }

  let upstream
  try {
    upstream = await fetch(target, init)
  } catch {
    return json(res, 502, { error: 'wp_api_unreachable' })
  }
  // 401/403 de WordPress = identifiants WP du serveur refusés (ex. mot de
  // passe d'application invalide). Relayé tel quel, le front le prendrait
  // pour une session expirée et déconnecterait l'utilisateur en boucle :
  // on le transforme en 502 explicite.
  if (upstream.status === 401 || upstream.status === 403) {
    const body = await upstream.json().catch(() => ({}))
    const detail = String(body?.message ?? body?.code ?? `HTTP ${upstream.status}`)
    console.warn(`[wp-proxy] WordPress refuse les identifiants (${upstream.status}) : ${detail}`)
    return json(res, 502, {
      error: 'wp_auth_failed',
      status: upstream.status,
      code: body?.code ?? null,
      detail,
    })
  }
  res.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
  })
  res.end(await upstream.text())
}

async function serveStatic(req, res, pathname) {
  let filePath = normalize(join(DIST_DIR, pathname))
  if (!filePath.startsWith(normalize(DIST_DIR))) {
    res.writeHead(403).end()
    return
  }
  let content
  try {
    content = await readFile(filePath)
  } catch {
    // SPA fallback
    try {
      content = await readFile(join(DIST_DIR, 'index.html'))
      filePath = join(DIST_DIR, 'index.html')
    } catch {
      res.writeHead(404).end('Not found')
      return
    }
  }
  const headers = { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' }
  headers['Cache-Control'] = filePath.includes('/assets/') ? 'public, max-age=2592000, immutable' : 'no-store'
  res.writeHead(200, headers)
  res.end(content)
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const pathname = url.pathname

    if (pathname === '/healthz') return json(res, 200, { ok: true })
    if (pathname === '/api/auth' && req.method === 'POST') return await handleAuth(req, res)
    if (pathname === '/api/logout' && req.method === 'POST') return await handleLogout(req, res)
    if (pathname === '/api/access-list' && (req.method === 'GET' || req.method === 'PUT')) {
      return await handleAccessList(req, res)
    }
    if (pathname === '/api/groups' && (req.method === 'GET' || req.method === 'PUT')) {
      return await handleGroups(req, res, url)
    }
    if (pathname === '/api/settings' && (req.method === 'GET' || req.method === 'PUT')) {
      return await handleSettings(req, res, url)
    }
    if (pathname.startsWith('/wp-api/')) return await handleWpProxy(req, res, url)
    if (req.method === 'GET') return await serveStatic(req, res, pathname)

    json(res, 404, { error: 'not_found' })
  } catch (error) {
    console.error('[server]', error)
    json(res, 500, { error: 'internal_error' })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[server] écoute sur http://${HOST}:${PORT} (dist: ${DIST_DIR}, data: ${DATA_DIR})`)
  // Aide au diagnostic des fautes de frappe dans SUPERUSER_EMAIL
  // (typiquement « VAR=VAR=valeur » : seul le dernier email est reconnu).
  const superusers = parseSuperuserEmails(SUPERUSER_EMAIL)
  console.log(`[server] ${superusers.length} superuser(s) autorisés`)
  for (const email of superusers) {
    if (email.includes('=')) {
      console.warn(
        `[server] SUPERUSER_EMAIL : entrée suspecte "${email}" — vérifiez le .env (format : NOM=valeur, sans préfixe doublé)`,
      )
    }
  }
})
