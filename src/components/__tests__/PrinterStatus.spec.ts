import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrinterStatus from '../PrinterStatus.vue'
import { useNotificationsStore } from '@/stores/notifications'
import { createTestI18n } from '@/test/i18n'
import { createTestRouter } from '@/test/router'

function healthResponse(body: Record<string, unknown>) {
  return new Response(JSON.stringify({ ok: true, printer: 'Brother QL-800', ...body }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mountStatus(agentUrl = 'http://127.0.0.1:9100') {
  return mount(PrinterStatus, {
    props: { agentUrl, pollMs: 0 },
    global: { plugins: [createTestI18n(), createTestRouter()] },
  })
}

describe('PrinterStatus', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    setActivePinia(createPinia())
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('vérifie l’imprimante au montage et affiche « Disponible »', async () => {
    fetchMock.mockResolvedValue(healthResponse({ ready: true, code: 'ready', detail: 'prête (USB001)' }))
    const wrapper = mountStatus()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:9100/healthz', expect.anything())
    expect(wrapper.classes()).toContain('is-ready')
    expect(wrapper.text()).toContain('Disponible')
    expect(wrapper.attributes('title')).toContain('prête (USB001)')
  })

  it('traduit le code d’erreur de l’agent (imprimante débranchée)', async () => {
    fetchMock.mockResolvedValue(
      healthResponse({ ready: false, code: 'disconnected', detail: 'non connectée (USB001)' }),
    )
    const wrapper = mountStatus()
    await flushPromises()

    expect(wrapper.classes()).toContain('is-problem')
    expect(wrapper.text()).toContain('Non connectée')
  })

  it('signale un agent injoignable', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const wrapper = mountStatus()
    await flushPromises()

    expect(wrapper.classes()).toContain('is-unreachable')
    expect(wrapper.text()).toContain('Agent d’impression injoignable')
    expect(wrapper.attributes('title')).toContain('npm run print-agent')
  })

  it('le bouton « Vérifier » relance le contrôle et notifie le résultat', async () => {
    fetchMock.mockResolvedValue(healthResponse({ ready: true, code: 'ready', detail: 'prête (USB001)' }))
    const wrapper = mountStatus()
    await flushPromises()
    const notifications = useNotificationsStore()
    expect(notifications.notifications).toHaveLength(0) // pas de toast au contrôle auto

    fetchMock.mockResolvedValue(healthResponse({ ready: false, code: 'no_media' }))
    await wrapper.find('button').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Plus d’étiquettes')
    expect(notifications.notifications.map((n) => n.message)).toEqual([
      'Brother QL-800 indisponible : Plus d’étiquettes',
    ])
  })

  it('prévient quand l’imprimante devient indisponible entre deux contrôles', async () => {
    fetchMock.mockResolvedValue(healthResponse({ ready: true, code: 'ready' }))
    const wrapper = mountStatus()
    await flushPromises()

    fetchMock.mockResolvedValue(healthResponse({ ready: false, code: 'offline' }))
    await (wrapper.vm as unknown as { check: () => Promise<void> }).check()
    await flushPromises()

    const notifications = useNotificationsStore()
    expect(notifications.notifications[0]?.message).toContain('n’est plus disponible (Hors ligne)')
  })

  it('propose le guide d’installation quand l’imprimante n’est pas disponible', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const wrapper = mountStatus()
    await flushPromises()

    const link = wrapper.find('a.guide-link')
    expect(link.exists()).toBe(true)
    expect(link.text()).toBe('Guide d’installation')
    expect(link.attributes('href')).toBe('/docs/ql800')
    expect(link.attributes('target')).toBe('_blank')
  })

  it('propose aussi le guide si l’imprimante est débranchée', async () => {
    fetchMock.mockResolvedValue(healthResponse({ ready: false, code: 'disconnected' }))
    const wrapper = mountStatus()
    await flushPromises()
    expect(wrapper.find('a.guide-link').exists()).toBe(true)
  })

  it('masque le guide quand l’imprimante est disponible', async () => {
    fetchMock.mockResolvedValue(healthResponse({ ready: true, code: 'ready' }))
    const wrapper = mountStatus()
    await flushPromises()
    expect(wrapper.find('a.guide-link').exists()).toBe(false)
  })

  it('accepte un ancien agent sans champ code (brotherQl)', async () => {
    fetchMock.mockResolvedValue(healthResponse({ brotherQl: true }))
    const wrapper = mountStatus()
    await flushPromises()
    expect(wrapper.classes()).toContain('is-ready')
  })

  it('revérifie quand l’URL de l’agent change', async () => {
    fetchMock.mockResolvedValue(healthResponse({ ready: true, code: 'ready' }))
    const wrapper = mountStatus()
    await flushPromises()
    await wrapper.setProps({ agentUrl: 'http://192.168.1.20:9100' })
    await flushPromises()
    expect(fetchMock).toHaveBeenLastCalledWith('http://192.168.1.20:9100/healthz', expect.anything())
  })
})
