import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Ql800DocsView from '@/views/Ql800DocsView.vue'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import { createTestI18n } from '@/test/i18n'
import { createTestRouter } from '@/test/router'

describe('Ql800DocsView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    // Agent injoignable : la page doit rester lisible
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline')))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('affiche le guide d’installation, le lien pilote et le retour au dashboard', async () => {
    const wrapper = mount(Ql800DocsView, {
      global: { plugins: [createTestI18n(), createTestRouter()] },
    })
    await flushPromises()

    expect(wrapper.find('h1').text()).toContain('Brother QL-800 on Windows')
    expect(wrapper.text()).toContain('Install the Brother driver')
    const driverLinks = wrapper
      .findAll('a')
      .filter((a) => a.attributes('href') === 'https://www.brother.de/support/ql800/downloads')
    expect(driverLinks.length).toBeGreaterThanOrEqual(2) // encart + guide
    expect(driverLinks[0]!.attributes('target')).toBe('_blank')
    expect(wrapper.text()).toContain('Retour au dashboard')
    // État de l'imprimante visible pour vérifier après installation
    expect(wrapper.text()).toContain('Agent d’impression injoignable')
    // pas de lien « Guide d’installation » vers la page elle-même
    expect(wrapper.find('a.guide-link').exists()).toBe(false)
  })
})

describe('router — guide QL-800', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('redirige vers la connexion si l’utilisateur n’est pas connecté', async () => {
    await router.push('/docs/ql800')
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('est accessible à un utilisateur connecté', async () => {
    localStorage.setItem('etp-auth-token', 'tok')
    setActivePinia(createPinia())
    expect(useAuthStore().isLoggedIn).toBe(true)

    await router.push('/docs/ql800')
    expect(router.currentRoute.value.name).toBe('docs-ql800')
  })
})
