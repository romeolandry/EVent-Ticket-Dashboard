import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DashboardView from '@/views/DashboardView.vue'
import { useAttendeesStore } from '@/stores/attendees'
import { useNotificationsStore } from '@/stores/notifications'
import { fetchSetting, saveSetting } from '@/services/settingsApi'
import { DEFAULT_BADGE_CONFIG } from '@/types/badge'
import { createTestI18n } from '@/test/i18n'
import { createTestRouter } from '@/test/router'
import type { Attendee } from '@/types/tickets'

function mountView() {
  return mount(DashboardView, { global: { plugins: [createTestI18n(), createTestRouter()] } })
}

vi.mock('@/services/wpApi', () => ({
  fetchEvents: vi.fn<() => Promise<never[]>>(async () => []),
  fetchAttendees: vi.fn<() => Promise<never[]>>(async () => []),
}))

vi.mock('@/services/groupsApi', () => ({
  fetchGroups: vi.fn<(eventId: number) => Promise<null>>(async () => null),
  saveGroups: vi.fn<(eventId: number, state: unknown) => Promise<void>>(async () => undefined),
}))

vi.mock('@/services/settingsApi', () => ({
  fetchSetting: vi.fn<(key: string) => Promise<null>>(async () => null),
  saveSetting: vi.fn<(key: string, value: unknown) => Promise<void>>(async () => undefined),
}))

function makeAttendee(id: number, name: string): Attendee {
  return { id, name, email: '', ticket: 'Standard', checkedIn: false, fields: {} }
}

const mockedFetchSetting = vi.mocked(fetchSetting)
const mockedSaveSetting = vi.mocked(saveSetting)

describe('DashboardView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    mockedFetchSetting.mockClear().mockResolvedValue(null)
    mockedSaveSetting.mockClear()
  })

  it('filtre le tableau par nom (insensible à la casse)', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont'), makeAttendee(2, 'Bob Martin')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('tbody tr')).toHaveLength(2)

    await wrapper.find('input[type="search"]').setValue('alice')

    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('Alice Dupont')
    expect(wrapper.text()).not.toContain('Bob Martin')
    expect(wrapper.text()).toContain('1 / 2 participants')
  })

  it('affiche tous les participants quand le filtre est vide', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont'), makeAttendee(2, 'Bob Martin')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    const input = wrapper.find('input[type="search"]')
    await input.setValue('bob')
    await input.setValue(' ')

    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
  })

  function attendeeWithArrival(id: number, name: string, day: string): Attendee {
    return { ...makeAttendee(id, name), fields: { 'Ab wann willst du dabei sein?': day } }
  }

  it('filtre par jour d’arrivée (« Ab wann willst du dabei sein? »)', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [
      attendeeWithArrival(1, 'Alice', 'Freitag, den 2.'),
      attendeeWithArrival(2, 'Bob', 'Samstag, den 3.'),
    ]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    const select = wrapper.find('select.filter-select')
    expect(select.exists()).toBe(true)
    const options = select.findAll('option').map((o) => o.text())
    expect(options).toContain('Freitag, den 2.')
    expect(options).toContain('Samstag, den 3.')

    await select.setValue('Freitag, den 2.')

    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('Alice')
    expect(wrapper.text()).not.toContain('Bob')
  })

  it('le bouton d’export CSV télécharge la liste complète', async () => {
    const createObjectURL = vi.fn<() => string>(() => 'blob:mock-url')
    const revokeObjectURL = vi.fn<() => void>()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }))
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [attendeeWithArrival(1, 'Alice', 'Freitag, den 2.')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    const exportButton = wrapper
      .findAll('button')
      .find((b) => b.text() === 'Exporter en CSV')
    expect(exportButton).toBeDefined()
    await exportButton!.trigger('click')

    expect(createObjectURL).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')

    clickSpy.mockRestore()
  })

  it('filtre par groupe de travail', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont'), makeAttendee(2, 'Bob Martin')]
    store.groupMap = { 1: 1, 2: 2 }
    store.groupCount = 2
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    const select = wrapper.find('select[aria-label="Filtrer par groupe"]')
    expect(select.exists()).toBe(true)

    await select.setValue('1')

    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('Alice Dupont')
    expect(wrapper.text()).not.toContain('Bob Martin')
  })

  it('filtre par statut de check-in', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [
      { ...makeAttendee(1, 'Alice Dupont'), checkedIn: true },
      makeAttendee(2, 'Bob Martin'),
    ]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    const select = wrapper.find('select[aria-label="Filtrer par présence"]')
    expect(select.exists()).toBe(true)

    await select.setValue('yes')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('Alice Dupont')
    expect(wrapper.text()).not.toContain('Bob Martin')

    await select.setValue('no')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('Bob Martin')
    expect(wrapper.text()).not.toContain('Alice Dupont')

    await select.setValue('')
    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
  })

  it('pagine la liste par 25 participants', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = Array.from({ length: 30 }, (_, i) => makeAttendee(i + 1, `Personne ${i + 1}`))
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('tbody tr')).toHaveLength(25)
    expect(wrapper.text()).toContain('Page 1 / 2 — 30 participants')

    const nextButton = wrapper.findAll('button').find((b) => b.text() === 'Suivant')
    expect(nextButton).toBeDefined()
    await nextButton!.trigger('click')

    expect(wrapper.findAll('tbody tr')).toHaveLength(5)
    expect(wrapper.text()).toContain('Page 2 / 2 — 30 participants')

    const prevButton = wrapper.findAll('button').find((b) => b.text() === 'Précédent')
    await prevButton!.trigger('click')
    expect(wrapper.findAll('tbody tr')).toHaveLength(25)
  })

  it("n'affiche pas la pagination sous 25 participants", async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont'), makeAttendee(2, 'Bob Martin')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('button').find((b) => b.text() === 'Suivant')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Page 1 /')
  })

  it('revient en page 1 quand un filtre change', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = Array.from({ length: 30 }, (_, i) =>
      makeAttendee(i + 1, i === 0 ? 'Zoé Zeule' : `Personne ${i + 1}`),
    )
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    const nextButton = wrapper.findAll('button').find((b) => b.text() === 'Suivant')
    await nextButton!.trigger('click')
    expect(wrapper.text()).toContain('Page 2 / 2')

    await wrapper.find('input[type="search"]').setValue('zoé')

    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('Zoé Zeule')
    expect(wrapper.text()).not.toContain('Page 2 / 2')
  })

  it('garde les colonnes dynamiques de toutes les pages', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [
      ...Array.from({ length: 25 }, (_, i) => makeAttendee(i + 1, `Personne ${i + 1}`)),
      { ...makeAttendee(26, 'Alice Champ'), fields: { Allergies: 'Arachides' } },
    ]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    // Page 1 : la colonne d'un champ présent uniquement en page 2 reste visible
    expect(wrapper.findAll('thead th').map((th) => th.text())).toContain('Allergies')
  })

  it('le bouton Impression ouvre la configuration', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()

    const button = wrapper.findAll('button').find((b) => b.text() === 'Impression')
    expect(button).toBeDefined()
    await button!.trigger('click')

    expect(wrapper.text()).toContain('Configuration d’impression')
  })

  it('notifie à chaque changement de groupe (assignation et retrait)', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont'), makeAttendee(2, 'Bob Martin')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()
    const notifications = useNotificationsStore()

    const select = wrapper.findAll('tbody tr')[0]!.find('select.group-select')
    await select.setValue('2')

    expect(store.groupMap[1]).toBe(2)
    expect(notifications.notifications.map((n) => n.message)).toContain('Alice Dupont → groupe 2')

    await select.setValue('')
    expect(notifications.notifications.map((n) => n.message)).toContain(
      'Groupe retiré pour Alice Dupont',
    )
  })

  it('notifie la répartition automatique et le changement du nombre de groupes', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont'), makeAttendee(2, 'Bob Martin')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()
    const notifications = useNotificationsStore()

    await wrapper.findAll('button').find((b) => b.text() === 'Impression')!.trigger('click')
    await wrapper.find('#group-count').setValue(2)
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Répartir automatiquement')!
      .trigger('click')

    const messages = notifications.notifications.map((n) => n.message)
    expect(messages).toContain('Nombre de groupes : 2')
    expect(messages.some((m) => m.startsWith('Répartition terminée'))).toBe(true)
  })

  it('gère la liste des emails exclus (ajout, notification, retrait)', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()
    const notifications = useNotificationsStore()

    await wrapper.findAll('button').find((b) => b.text() === 'Impression')!.trigger('click')
    await wrapper.find('#excluded-email').setValue('staff@wach-auf.com')
    await wrapper.findAll('button').find((b) => b.text() === 'Exclure')!.trigger('click')

    expect(store.excludedEmails).toEqual(['staff@wach-auf.com'])
    expect(notifications.notifications.map((n) => n.message)).toContain(
      'staff@wach-auf.com exclu de la répartition',
    )
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('staff@wach-auf.com')

    await wrapper.find('button.exclusion-remove').trigger('click')
    expect(store.excludedEmails).toEqual([])
    expect(notifications.notifications.map((n) => n.message)).toContain(
      'staff@wach-auf.com n’est plus exclu',
    )
  })

  it('refuse un email exclu invalide ou en doublon', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()
    const notifications = useNotificationsStore()

    await wrapper.findAll('button').find((b) => b.text() === 'Impression')!.trigger('click')
    await wrapper.find('#excluded-email').setValue('pas-un-email')
    await wrapper.findAll('button').find((b) => b.text() === 'Exclure')!.trigger('click')

    expect(store.excludedEmails).toEqual([])
    expect(notifications.notifications.map((n) => n.message)).toContain(
      'pas-un-email est déjà exclu ou invalide',
    )
  })

  it('applique la config d’impression partagée chargée depuis le serveur', async () => {
    mockedFetchSetting.mockResolvedValue({
      ...DEFAULT_BADGE_CONFIG,
      showEmail: false,
      colorMode: 'bw',
    } as never)
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont')]
    store.selectedEventId = 1262
    await flushPromises()

    await wrapper.findAll('button').find((b) => b.text() === 'Impression')!.trigger('click')

    // La case Email est décochée selon la config partagée
    const emailCheckbox = wrapper
      .findAll('input[type="checkbox"]')
      .find((c) => c.element.parentElement?.textContent?.trim() === 'Email')
    expect((emailCheckbox!.element as HTMLInputElement).checked).toBe(false)
    // … et mise en cache local
    expect(JSON.parse(localStorage.getItem('etp-badge-config') ?? '{}').showEmail).toBe(false)
  })

  it('partage la config d’impression au serveur lors de l’enregistrement', async () => {
    const wrapper = mountView()
    const store = useAttendeesStore()
    store.attendees = [makeAttendee(1, 'Alice Dupont')]
    store.selectedEventId = 1262
    await wrapper.vm.$nextTick()
    const notifications = useNotificationsStore()

    await wrapper.findAll('button').find((b) => b.text() === 'Impression')!.trigger('click')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Enregistrer')!
      .trigger('click')
    await flushPromises()

    expect(mockedSaveSetting).toHaveBeenCalledWith('badge-config', DEFAULT_BADGE_CONFIG)
    expect(notifications.notifications.map((n) => n.message)).toContain(
      'Paramètres d’impression partagés avec tous les utilisateurs',
    )
  })
})
