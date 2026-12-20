<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import EventSelector from '@/components/EventSelector.vue'
import AttendeeTable from '@/components/AttendeeTable.vue'
import StatsModal from '@/components/StatsModal.vue'
import PrinterConfigModal from '@/components/PrinterConfigModal.vue'
import PrinterStatus from '@/components/PrinterStatus.vue'
import { useEventsStore } from '@/stores/events'
import { useAttendeesStore } from '@/stores/attendees'
import { useNotificationsStore } from '@/stores/notifications'
import { arrivalDay } from '@/services/attendeeStats'
import { attendeesToCsv } from '@/services/csvExport'
import { fieldLabel } from '@/services/fieldLabels'
import {
  BADGE_CONFIG_SETTING_KEY,
  loadBadgeConfig,
  normalizeBadgeConfig,
  saveBadgeConfig,
  type BadgeConfig,
} from '@/types/badge'
import {
  loadQl800Config,
  normalizeQl800Config,
  saveQl800Config,
  type Ql800Config,
} from '@/types/ql800'
import { renderBadgePng, type BadgeRenderData } from '@/services/badgeCanvas'
import { PrintAgentError, printBadgeOnQl800 } from '@/services/printAgentApi'
import { fetchSetting, saveSetting } from '@/services/settingsApi'
import { useI18n } from 'vue-i18n'
import type { Attendee } from '@/types/tickets'

const { t } = useI18n()

const eventsStore = useEventsStore()
const attendeesStore = useAttendeesStore()
const notifications = useNotificationsStore()
const { events, isLoading: eventsLoading, error: eventsError } = storeToRefs(eventsStore)
const {
  attendees,
  isLoading: attendeesLoading,
  error: attendeesError,
  pendingActionId,
  groupMap,
  groupCount,
  excludedEmails,
} = storeToRefs(attendeesStore)

const showStats = ref(false)
const showPrinterConfig = ref(false)
const badgeConfig = ref<BadgeConfig>(loadBadgeConfig())
// Config de l'agent QL-800 : propre au poste (l'imprimante USB n'est pas
// sur le serveur) → localStorage uniquement, jamais partagée.
const ql800Config = ref<Ql800Config>(loadQl800Config())
const printingId = ref<number | null>(null)
const nameFilter = ref('')
const arrivalFilter = ref('')
const groupFilter = ref('')
const checkInFilter = ref('')
const checkedInCount = computed(() => attendees.value.filter((a) => a.checkedIn).length)
const arrivalOptions = computed(() =>
  [...new Set(attendees.value.map(arrivalDay).filter((v): v is string => !!v))].sort((a, b) =>
    a.localeCompare(b),
  ),
)
const groupOptions = computed(() => Array.from({ length: groupCount.value }, (_, i) => i + 1))
const attendeeEmails = computed(() =>
  [...new Set(attendees.value.map((a) => a.email.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  ),
)
const availableFieldKeys = computed(() => [
  ...new Set(attendees.value.flatMap((a) => Object.keys(a.fields))),
])
const filteredAttendees = computed(() => {
  const query = nameFilter.value.trim().toLowerCase()
  return attendees.value.filter((a) => {
    if (query && !a.name.toLowerCase().includes(query)) return false
    if (arrivalFilter.value && arrivalDay(a) !== arrivalFilter.value) return false
    if (groupFilter.value && String(groupMap.value[a.id] ?? '') !== groupFilter.value)
      return false
    if (checkInFilter.value === 'yes' && !a.checkedIn) return false
    if (checkInFilter.value === 'no' && a.checkedIn) return false
    return true
  })
})

const PAGE_SIZE = 25
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(filteredAttendees.value.length / PAGE_SIZE)))
const pagedAttendees = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredAttendees.value.slice(start, start + PAGE_SIZE)
})

watch([nameFilter, arrivalFilter, groupFilter, checkInFilter], () => (page.value = 1))
watch(pageCount, (count) => {
  if (page.value > count) page.value = count
})

/**
 * La config d'impression est partagée entre tous les utilisateurs : elle
 * vient du serveur, localStorage ne sert que de repli hors-ligne.
 */
async function loadSharedBadgeConfig() {
  const shared = await fetchSetting<unknown>(BADGE_CONFIG_SETTING_KEY).catch(() => null)
  if (shared != null) {
    badgeConfig.value = normalizeBadgeConfig(shared)
    saveBadgeConfig(badgeConfig.value)
  }
}

onMounted(() => {
  eventsStore.loadEvents()
  loadSharedBadgeConfig()
})

function onEventSelect(eventId: number) {
  showStats.value = false
  showPrinterConfig.value = false
  nameFilter.value = ''
  arrivalFilter.value = ''
  groupFilter.value = ''
  checkInFilter.value = ''
  page.value = 1
  attendeesStore.loadAttendees(eventId)
}

function onSavePrinterConfig(config: BadgeConfig) {
  badgeConfig.value = config
  saveBadgeConfig(config)
  showPrinterConfig.value = false
  saveSetting(BADGE_CONFIG_SETTING_KEY, config)
    .then(() => notifications.notify(t('notify.settingsSaved')))
    .catch(() => notifications.notify(t('notify.settingsSaveError')))
}

/** URL de l'agent QL-800 : sauvegarde locale (propre au poste), sans toast. */
function onSaveQl800Config(config: Ql800Config) {
  ql800Config.value = normalizeQl800Config(config)
  saveQl800Config(ql800Config.value)
}

function onSetGroup(attendeeId: number, group: number | null) {
  if (!attendeesStore.setGroup(attendeeId, group)) {
    notifications.notify(t('notify.groupReserved'))
    return
  }
  const name = attendees.value.find((a) => a.id === attendeeId)?.name ?? String(attendeeId)
  notifications.notify(
    group == null
      ? t('notify.groupRemoved', { name })
      : t('notify.groupAssigned', { name, n: group }),
  )
}

function onGroupCountChange(count: number) {
  attendeesStore.setGroupCount(count)
  notifications.notify(t('notify.groupCountChanged', { count: groupCount.value }))
}

function onAutoAssignGroups() {
  attendeesStore.autoAssignGroups()
  notifications.notify(
    t('notify.groupsAutoAssigned', { count: groupCount.value, s: groupCount.value > 1 ? 's' : '' }),
  )
}

function onAddExclusion(email: string) {
  const added = attendeesStore.addGroupExclusion(email)
  notifications.notify(
    t(added ? 'notify.exclusionAdded' : 'notify.exclusionExists', {
      email: email.trim().toLowerCase() || email,
    }),
  )
}

function onRemoveExclusion(email: string) {
  attendeesStore.removeGroupExclusion(email)
  notifications.notify(t('notify.exclusionRemoved', { email }))
}

function exportCsv() {
  if (attendees.value.length === 0) return
  const blob = new Blob(
    [
      attendeesToCsv(attendees.value, {
        name: t('csv.name'),
        email: t('csv.email'),
        ticket: t('csv.ticket'),
        present: t('csv.present'),
        yes: t('csv.yes'),
        no: t('csv.no'),
      },
      (key) => fieldLabel(key, t)),
    ],
    { type: 'text/csv;charset=utf-8' },
  )
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `participants-evenement-${attendeesStore.selectedEventId}.csv`
  link.click()
  URL.revokeObjectURL(link.href)
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function iconUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}favicon.png`, window.location.origin).href
}

/**
 * Contenu du badge résolu à partir de la config : partagé entre la fenêtre
 * d'impression classique (HTML) et le rendu canvas pour la QL-800.
 */
function badgeContent(attendee: Attendee): BadgeRenderData {
  const config = badgeConfig.value
  const eventTitle =
    config.customTitle.trim() ||
    (events.value.find((e) => e.id === attendeesStore.selectedEventId)?.title ?? '')
  const group = groupMap.value[attendee.id]
  return {
    logoUrl: config.showLogo ? iconUrl() : null,
    eventTitle: config.showEventTitle && eventTitle ? eventTitle : null,
    name: attendee.name,
    groupLabel: config.showGroup && group != null ? t('badge.group', { n: group }) : null,
    ticket: config.showTicket && attendee.ticket ? attendee.ticket : null,
    email: config.showEmail && attendee.email ? attendee.email : null,
    fields: config.fieldKeys.flatMap((key) => {
      const value = attendee.fields[key]
      return value ? [{ label: fieldLabel(key, t), value }] : []
    }),
    colorMode: config.colorMode,
    labelWidthMm: config.labelWidthMm,
    labelLengthMm: config.labelLengthMm,
  }
}

/** Ouvre la fenêtre d'impression classique ; false si le navigateur l'a bloquée. */
function printBadge(attendee: Attendee): boolean {
  // Même modèle que le rendu canvas QL-800 (badgeCanvas.ts) : cadre arrondi,
  // bandeau tramé avec titre gras italique, nom centré, groupe en petit.
  const data = badgeContent(attendee)
  const bw = data.colorMode === 'bw'
  const widthMm = data.labelWidthMm ?? 62
  const lengthMm = data.labelLengthMm ?? 60

  const header: string[] = []
  if (data.logoUrl) header.push(`<img class="logo" src="${data.logoUrl}" alt="">`)
  if (data.eventTitle) {
    const titleLines = data.eventTitle
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 2)
      .map(escapeHtml)
    header.push(`<p class="title">${titleLines.join('<br>')}</p>`)
  }
  const body: string[] = [`<p class="name">${escapeHtml(data.name)}</p>`]
  if (data.groupLabel) body.push(`<p class="group">${escapeHtml(data.groupLabel)}</p>`)
  const extras = [
    data.ticket,
    data.email,
    ...data.fields.map((field) => `${field.label}: ${field.value}`),
  ].filter((text): text is string => !!text)
  for (const text of extras) body.push(`<p class="extra">${escapeHtml(text)}</p>`)

  const win = window.open('', '_blank', 'width=420,height=600')
  if (!win) return false
  win.document.write(`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${escapeHtml(t('badge.title', { name: attendee.name }))}</title>
<link rel="icon" type="image/png" href="${iconUrl()}">
<link rel="apple-touch-icon" href="${iconUrl()}">
<style>
  * { box-sizing: border-box; }
  body { font-family: Arial, "Helvetica Neue", Helvetica, sans-serif; color: #000; margin: 0; padding: 24px; }
  .badge {
    display: flex; flex-direction: column; overflow: hidden;
    width: ${widthMm}mm; height: ${lengthMm}mm; padding: 0;
    border: 0.6mm solid #000; border-radius: 3mm; background: #fff;
  }
  .header {
    display: flex; align-items: center; justify-content: center; gap: 2mm;
    min-height: 30%; padding: 2mm 3mm;
    background-image: radial-gradient(#000 0.12mm, transparent 0.17mm);
    background-size: 0.75mm 0.75mm;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .logo { height: 10mm; width: auto; ${bw ? 'filter: grayscale(1);' : ''} }
  .title { margin: 0; font-size: 4.6mm; line-height: 1.1; font-weight: 700; font-style: italic; text-align: center; }
  .body { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 2mm 3mm; text-align: center; }
  .name { margin: 0; font-size: 5.6mm; font-weight: 400; }
  .group { margin: 2.2mm 0 0; font-size: 2.6mm; }
  .extra { margin: 0.8mm 0 0; font-size: 2.2mm; }
  @page { size: ${widthMm}mm ${lengthMm}mm; margin: 0; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
  <div class="badge">
    ${header.length ? `<div class="header">${header.join('')}</div>` : ''}
    <div class="body">
      ${body.join('\n      ')}
    </div>
  </div>
</body>
</html>`)
  win.document.close()
  win.addEventListener('load', () => {
    win.focus()
    win.print()
  })
  return true
}

const testPrinting = ref(false)

/**
 * Étiquette de test (participant fictif) au format de la config en cours
 * d'édition — permet de valider largeur/longueur avant de l'enregistrer.
 */
async function onTestPrint(config: BadgeConfig) {
  if (testPrinting.value) return
  testPrinting.value = true
  const size = { w: config.labelWidthMm, l: config.labelLengthMm }
  try {
    const eventTitle =
      config.customTitle.trim() ||
      (events.value.find((e) => e.id === attendeesStore.selectedEventId)?.title ?? 'Test')
    const png = await renderBadgePng({
      logoUrl: config.showLogo ? iconUrl() : null,
      eventTitle: config.showEventTitle ? eventTitle : null,
      name: 'Max Mustermann',
      groupLabel: config.showGroup ? t('badge.group', { n: 1 }) : null,
      ticket: config.showTicket ? 'Test' : null,
      email: config.showEmail ? 'max.mustermann@example.com' : null,
      fields: [],
      colorMode: config.colorMode,
      labelWidthMm: config.labelWidthMm,
      labelLengthMm: config.labelLengthMm,
    })
    await printBadgeOnQl800(ql800Config.value.agentUrl, png, config.labelWidthMm)
    notifications.notify(t('notify.testPrintOk', size))
  } catch (error) {
    const detail =
      error instanceof PrintAgentError && error.code === 'unreachable'
        ? t('printer.ql800TestKo')
        : error instanceof Error
          ? error.message
          : String(error)
    notifications.notify(t('notify.testPrintError', { ...size, detail }))
  } finally {
    testPrinting.value = false
  }
}

/**
 * Impression directe sur Brother QL-800, sans dialogue : le badge est rendu
 * en canvas au format de l'étiquette configuré (62 × 60 mm par défaut,
 * 300 dpi) puis envoyé à l'agent local du PC relié à
 * l'imprimante. En cas d'échec, repli sur l'impression classique.
 */
async function printBadgeQl800(attendee: Attendee) {
  if (printingId.value != null) return
  printingId.value = attendee.id
  try {
    const png = await renderBadgePng(badgeContent(attendee))
    await printBadgeOnQl800(ql800Config.value.agentUrl, png, badgeConfig.value.labelWidthMm)
    notifications.notify(t('notify.badgePrintedQl800', { name: attendee.name }))
  } catch (error) {
    console.warn('[ql-800]', error)
    const detail =
      error instanceof PrintAgentError && error.code === 'unreachable'
        ? t('printer.ql800TestKo')
        : error instanceof Error
          ? error.message
          : String(error)
    // Après un await, le navigateur peut bloquer la popup de repli
    const opened = printBadge(attendee)
    notifications.notify(
      t(opened ? 'notify.ql800PrintError' : 'notify.ql800PrintBlocked', { detail }),
    )
  } finally {
    printingId.value = null
  }
}
</script>

<template>
  <main class="dashboard">
    <div class="dashboard-header">
      <div>
        <h1>{{ t('dashboard.title') }}</h1>
        <p class="subtitle">{{ t('dashboard.subtitle') }}</p>
      </div>
      <div class="header-actions">
        <PrinterStatus :agent-url="ql800Config.agentUrl" />
        <template v-if="attendeesStore.selectedEventId != null">
          <button type="button" class="btn-secondary-plain" @click="showPrinterConfig = true">
            {{ t('dashboard.printerConfig') }}
          </button>
          <button
            type="button"
            class="btn-primary"
            :disabled="attendeesLoading || attendees.length === 0"
            @click="showStats = true"
          >
            {{ t('dashboard.stats') }}
          </button>
        </template>
      </div>
    </div>

    <EventSelector :events="events" :loading="eventsLoading" @select="onEventSelect" />
    <p v-if="eventsError" class="error" role="alert">{{ eventsError }}</p>

    <section v-if="attendeesStore.selectedEventId != null" class="attendees">
      <div v-if="!attendeesLoading && attendees.length > 0" class="summary">
        <div class="chip">
          <span class="chip-value">{{ attendees.length }}</span>
          <span class="chip-label">{{ t('dashboard.registered') }}</span>
        </div>
        <div class="chip">
          <span class="chip-value">{{ checkedInCount }}</span>
          <span class="chip-label">{{ t('dashboard.checkedIn') }}</span>
        </div>
      </div>

      <div v-if="!attendeesLoading && attendees.length > 0" class="toolbar">
        <input
          v-model="nameFilter"
          type="search"
          class="search-input"
          :placeholder="t('dashboard.nameFilterPlaceholder')"
          :aria-label="t('dashboard.nameFilterAria')"
        />
        <select
          v-if="arrivalOptions.length > 0"
          v-model="arrivalFilter"
          class="filter-select"
          :aria-label="t('dashboard.arrivalFilterAria')"
        >
          <option value="">{{ t('dashboard.arrivalFilterAll') }}</option>
          <option v-for="option in arrivalOptions" :key="option" :value="option">
            {{ option }}
          </option>
        </select>
        <select
          v-model="groupFilter"
          class="filter-select"
          :aria-label="t('dashboard.groupFilterAria')"
        >
          <option value="">{{ t('dashboard.groupFilterAll') }}</option>
          <option v-for="n in groupOptions" :key="n" :value="String(n)">
            {{ t('dashboard.groupOption', { n }) }}
          </option>
        </select>
        <select
          v-model="checkInFilter"
          class="filter-select"
          :aria-label="t('dashboard.checkInFilterAria')"
        >
          <option value="">{{ t('dashboard.checkInFilterAll') }}</option>
          <option value="yes">{{ t('dashboard.checkInFilterYes') }}</option>
          <option value="no">{{ t('dashboard.checkInFilterNo') }}</option>
        </select>
        <span
          v-if="nameFilter.trim() || arrivalFilter || groupFilter || checkInFilter"
          class="filter-count"
        >
          {{
            t('dashboard.resultCount', {
              shown: filteredAttendees.length,
              total: attendees.length,
            })
          }}
        </span>
        <button type="button" class="btn-secondary" @click="exportCsv">
          {{ t('dashboard.exportCsv') }}
        </button>
      </div>

      <AttendeeTable
        :attendees="pagedAttendees"
        :columns-of="filteredAttendees"
        :loading="attendeesLoading"
        :pending-action-id="pendingActionId"
        :printing-id="printingId"
        :groups="groupMap"
        :group-count="groupCount"
        :excluded-emails="excludedEmails"
        @check-in="attendeesStore.updateCheckIn($event, true)"
        @check-out="attendeesStore.updateCheckIn($event, false)"
        @print="printBadge"
        @print-ql800="printBadgeQl800"
        @set-group="onSetGroup"
      />
      <nav
        v-if="!attendeesLoading && pageCount > 1"
        class="pagination"
        :aria-label="t('pagination.label')"
      >
        <button
          type="button"
          class="page-btn"
          :disabled="page === 1"
          @click="page--"
        >
          {{ t('pagination.previous') }}
        </button>
        <span class="page-info">
          {{
            t('pagination.info', {
              page,
              pages: pageCount,
              total: filteredAttendees.length,
            })
          }}
        </span>
        <button
          type="button"
          class="page-btn"
          :disabled="page === pageCount"
          @click="page++"
        >
          {{ t('pagination.next') }}
        </button>
      </nav>
      <p v-if="attendeesError" class="error" role="alert">{{ attendeesError }}</p>
    </section>

    <PrinterConfigModal
      v-if="showPrinterConfig"
      :config="badgeConfig"
      :event-title="
        events.find((e) => e.id === attendeesStore.selectedEventId)?.title ?? ''
      "
      :available-field-keys="availableFieldKeys"
      :group-count="groupCount"
      :excluded-emails="excludedEmails"
      :attendee-emails="attendeeEmails"
      :ql800-config="ql800Config"
      :test-printing="testPrinting"
      @save="onSavePrinterConfig"
      @test-print="onTestPrint"
      @save-ql800="onSaveQl800Config"
      @close="showPrinterConfig = false"
      @group-count-change="onGroupCountChange"
      @auto-assign="onAutoAssignGroups"
      @add-exclusion="onAddExclusion"
      @remove-exclusion="onRemoveExclusion"
    />

    <StatsModal v-if="showStats" :attendees="attendees" @close="showStats = false" />
  </main>
</template>

<style scoped>
.dashboard {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  width: 100%;
  padding: 2rem;
}

@media (max-width: 640px) {
  .dashboard {
    padding: 1rem;
    gap: 1rem;
  }

  h1 {
    font-size: 1.35rem;
  }

  .subtitle {
    font-size: 0.88rem;
  }
}

.dashboard-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

h1 {
  font-size: 1.75rem;
  line-height: 1.2;
}

.subtitle {
  color: var(--color-text);
  opacity: 0.6;
  font-size: 0.95rem;
}

.btn-primary {
  border: none;
  border-radius: 10px;
  padding: 0.65rem 1.25rem;
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--color-accent-contrast);
  background: var(--color-accent);
  cursor: pointer;
  box-shadow: 0 4px 14px color-mix(in srgb, var(--color-accent) 35%, transparent);
  transition:
    background 0.2s,
    transform 0.15s,
    box-shadow 0.2s;
}

.btn-primary:hover:not(:disabled) {
  background: var(--color-accent-soft);
  transform: translateY(-1px);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--color-accent) 40%, transparent);
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.header-actions {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  flex-wrap: wrap;
}

.btn-secondary-plain {
  border: 1px solid var(--color-border);
  border-radius: 10px;
  padding: 0.65rem 1.25rem;
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--color-text);
  background: var(--color-background);
  cursor: pointer;
  transition: border-color 0.2s;
}

.btn-secondary-plain:hover {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.summary {
  display: flex;
  gap: 1rem;
  flex-wrap: wrap;
}

.chip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 8rem;
  padding: 0.75rem 1.25rem;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-background-soft);
}

.chip-value {
  font-size: 1.5rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.chip-label {
  font-size: 0.8rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  opacity: 0.6;
}

.attendees {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
}

@media (max-width: 640px) {
  .toolbar {
    gap: 0.6rem;
  }

  .toolbar .search-input {
    max-width: none;
    flex-basis: 100%;
    font-size: 1rem;
  }

  .toolbar .filter-select {
    flex: 1 1 auto;
    font-size: 1rem;
  }

  .toolbar .btn-secondary {
    margin-left: 0;
    width: 100%;
  }
}

.search-input {
  width: 100%;
  max-width: 24rem;
  padding: 0.6rem 0.9rem;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-background-soft);
  color: var(--color-text);
  font-size: 0.95rem;
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}

.search-input::placeholder {
  opacity: 0.55;
}

.search-input:focus-visible {
  outline: none;
  border-color: var(--color-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-accent) 25%, transparent);
}

.filter-select {
  appearance: none;
  padding: 0.6rem 2.2rem 0.6rem 0.9rem;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-background-soft)
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")
    no-repeat right 0.8rem center;
  color: var(--color-text);
  font-size: 0.9rem;
  cursor: pointer;
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}

.filter-select:focus-visible {
  outline: none;
  border-color: var(--color-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-accent) 25%, transparent);
}

.filter-count {
  font-size: 0.85rem;
  opacity: 0.6;
}

.btn-secondary {
  margin-left: auto;
  border: 1px solid var(--color-accent);
  border-radius: 10px;
  padding: 0.6rem 1.1rem;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--color-accent);
  background: transparent;
  cursor: pointer;
  transition:
    background 0.15s,
    color 0.15s;
}

.btn-secondary:hover {
  color: var(--color-accent-contrast);
  background: var(--color-accent);
}

.error {
  padding: 0.75rem 1rem;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, #dc2626 40%, transparent);
  background: color-mix(in srgb, #dc2626 8%, transparent);
  color: #dc2626;
}

.pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1rem;
}

.page-btn {
  border: 1px solid var(--color-border);
  border-radius: 10px;
  padding: 0.5rem 1.1rem;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--color-text);
  background: var(--color-background);
  cursor: pointer;
  transition:
    border-color 0.2s,
    color 0.2s;
}

.page-btn:hover:not(:disabled) {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.page-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.page-info {
  font-size: 0.85rem;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}
</style>
