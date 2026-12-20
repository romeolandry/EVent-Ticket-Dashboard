import { describe, it, expect } from 'vitest'
import {
  agentConfigFromEnv,
  buildBrotherQlArgs,
  parsePngDataUrl,
  resolveLabel,
} from '../ql800Print.mjs'

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const TINY_PNG = Buffer.concat([PNG_MAGIC, Buffer.from('fake-png-payload')])
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG.toString('base64')}`

describe('server/ql800Print — parsePngDataUrl', () => {
  it('décode une data URL PNG valide', () => {
    expect(parsePngDataUrl(TINY_PNG_DATA_URL)?.equals(TINY_PNG)).toBe(true)
  })

  it('rejette les entrées qui ne sont pas des data URL PNG', () => {
    expect(parsePngDataUrl(undefined)).toBeNull()
    expect(parsePngDataUrl(null)).toBeNull()
    expect(parsePngDataUrl(42)).toBeNull()
    expect(parsePngDataUrl('')).toBeNull()
    expect(parsePngDataUrl('data:image/jpeg;base64,/9j/4AAQ')).toBeNull()
    expect(parsePngDataUrl(`data:image/png;base64,${Buffer.from('nope').toString('base64')}`))
      .toBeNull()
  })

  it('rejette un payload trop volumineux', () => {
    expect(parsePngDataUrl(TINY_PNG_DATA_URL, 4)).toBeNull()
    const big = `data:image/png;base64,${Buffer.concat([PNG_MAGIC, Buffer.alloc(100)]).toString('base64')}`
    expect(parsePngDataUrl(big, 50)).toBeNull()
  })
})

describe('server/ql800Print — buildBrotherQlArgs', () => {
  it('construit la commande par défaut (QL-800, USB, étiquette 62)', () => {
    expect(buildBrotherQlArgs({ imagePath: '/tmp/badge.png' })).toEqual([
      '-b',
      'file',
      '-p',
      'file:///dev/usb/lp0',
      '-m',
      'QL-800',
      'print',
      '-l',
      '62',
      '/tmp/badge.png',
    ])
  })

  it('prend en compte modèle, imprimante et étiquette personnalisés', () => {
    const args = buildBrotherQlArgs({
      model: 'QL-810W',
      printer: 'tcp://192.168.1.50',
      label: '62red',
      imagePath: '/tmp/x.png',
    })
    expect(args).toContain('QL-810W')
    expect(args).toContain('tcp://192.168.1.50')
    expect(args).toContain('62red')
  })

  it('rejette un chemin vide ou ressemblant à une option', () => {
    expect(() => buildBrotherQlArgs({ imagePath: '' })).toThrow('imagePath requis')
    expect(() => buildBrotherQlArgs({ imagePath: '--evil' })).toThrow('imagePath invalide')
  })
})

describe('server/ql800Print — agentConfigFromEnv', () => {
  it('applique les valeurs par défaut hors Windows (backend brother_ql)', () => {
    expect(agentConfigFromEnv({}, 'linux')).toEqual({
      backend: 'brother_ql',
      host: '127.0.0.1',
      port: 9100,
      model: 'QL-800',
      printer: 'file:///dev/usb/lp0',
      label: '62',
    })
  })

  it('utilise le spouleur Windows et l’imprimante « Brother QL-800 » sous Windows', () => {
    expect(agentConfigFromEnv({}, 'win32')).toMatchObject({
      backend: 'windows',
      printer: 'Brother QL-800',
    })
  })

  it('QL800_BACKEND force le backend ; une valeur inconnue est ignorée', () => {
    expect(agentConfigFromEnv({ QL800_BACKEND: 'brother_ql' }, 'win32').backend).toBe('brother_ql')
    expect(agentConfigFromEnv({ QL800_BACKEND: 'Windows' }, 'linux').backend).toBe('windows')
    expect(agentConfigFromEnv({ QL800_BACKEND: 'cups' }, 'linux').backend).toBe('brother_ql')
  })

  it('retombe sur le port 9100 si QL800_PORT est invalide', () => {
    expect(agentConfigFromEnv({ QL800_PORT: 'abc' }, 'linux').port).toBe(9100)
    expect(agentConfigFromEnv({ QL800_PORT: '70000' }, 'linux').port).toBe(9100)
  })

  it('lit les variables d’environnement QL800_*', () => {
    const config = agentConfigFromEnv(
      {
        QL800_HOST: '0.0.0.0',
        QL800_PORT: '9200',
        QL800_MODEL: 'QL-810W',
        QL800_PRINTER: 'tcp://192.168.1.50',
        QL800_LABEL: '62red',
      },
      'linux',
    )
    expect(config).toEqual({
      backend: 'brother_ql',
      host: '0.0.0.0',
      port: 9200,
      model: 'QL-810W',
      printer: 'tcp://192.168.1.50',
      label: '62red',
    })
  })
})

describe('server/ql800Print — resolveLabel', () => {
  const WINDOWS_LABELS = ['12', '29', '38', '50', '54', '62']
  const windows = { backend: 'windows', label: '62' }
  const brotherQl = { backend: 'brother_ql', label: '62' }

  it('utilise le rouleau par défaut de l’agent si le client n’en envoie pas', () => {
    expect(resolveLabel(undefined, windows, WINDOWS_LABELS)).toBe('62')
    expect(resolveLabel('', windows, WINDOWS_LABELS)).toBe('62')
  })

  it('accepte le rouleau demandé par le dashboard (62, 29…)', () => {
    expect(resolveLabel('62', windows, WINDOWS_LABELS)).toBe('62')
    expect(resolveLabel(29, windows, WINDOWS_LABELS)).toBe('29')
  })

  it('refuse un rouleau non supporté par le backend windows', () => {
    expect(resolveLabel('60', windows, WINDOWS_LABELS)).toBeNull()
    expect(resolveLabel('102', windows, WINDOWS_LABELS)).toBeNull()
    expect(resolveLabel('62red', windows, WINDOWS_LABELS)).toBeNull()
  })

  it('backend brother_ql : identifiant alphanumérique uniquement', () => {
    expect(resolveLabel('62red', brotherQl, WINDOWS_LABELS)).toBe('62red')
    expect(resolveLabel('--evil', brotherQl, WINDOWS_LABELS)).toBeNull()
    expect(resolveLabel('62 mm', brotherQl, WINDOWS_LABELS)).toBeNull()
  })
})
