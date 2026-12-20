<script setup lang="ts">
/**
 * Pastille d'état de la Brother QL-800 du poste : interroge l'agent local
 * (GET /healthz) au montage, toutes les 30 s tant que l'onglet est visible,
 * et à la demande (bouton « Vérifier », avec toast du résultat). Un toast
 * prévient aussi si l'imprimante devient indisponible entre deux contrôles.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { isAgentReady, pingPrintAgent, type PrintAgentStatus } from '@/services/printAgentApi'
import { useNotificationsStore } from '@/stores/notifications'

const props = withDefaults(
  defineProps<{
    /** URL de l'agent local QL-800 (config propre au poste). */
    agentUrl: string
    /** Intervalle de contrôle automatique, 0 = désactivé. */
    pollMs?: number
    /** Lien vers le guide d'installation si l'imprimante est indisponible. */
    showGuideLink?: boolean
  }>(),
  { pollMs: 30_000, showGuideLink: true },
)

type State = 'pending' | 'ready' | 'problem' | 'unreachable'

const { t, te, locale } = useI18n()
const router = useRouter()

/** Guide d'installation (nouvel onglet : le dashboard garde son état). */
const guideHref = computed(() => router.resolve({ name: 'docs-ql800' }).href)
const needsHelp = computed(
  () => props.showGuideLink && (state.value === 'problem' || state.value === 'unreachable'),
)
const notifications = useNotificationsStore()

const state = ref<State>('pending')
const status = ref<PrintAgentStatus | null>(null)
const checking = ref(false)
const checkedAt = ref<Date | null>(null)
let timer: ReturnType<typeof setInterval> | undefined
let requestId = 0

/** Libellé court de l'état (pastille). */
const message = computed(() => {
  switch (state.value) {
    case 'pending':
      return t('printerStatus.pending')
    case 'ready':
      return t('printerStatus.ready')
    case 'unreachable':
      return t('printerStatus.unreachable')
    default: {
      const code = status.value?.code ?? 'error'
      const key = `printerStatus.codes.${code}`
      return te(key) ? t(key) : t('printerStatus.codes.error')
    }
  }
})

/** Info-bulle : détail de l'agent, conseil, heure du dernier contrôle. */
const tooltip = computed(() => {
  const lines: string[] = []
  if (state.value === 'unreachable') lines.push(t('printerStatus.unreachableHint'))
  else if (status.value?.detail) lines.push(status.value.detail)
  if (status.value?.printer) lines.push(status.value.printer)
  if (checkedAt.value) {
    const time = checkedAt.value.toLocaleTimeString(locale.value)
    lines.push(t('printerStatus.lastCheck', { time }))
  }
  return lines.join('\n')
})

async function check(manual = false) {
  const id = ++requestId
  checking.value = true
  const previous = state.value
  let next: State
  let result: PrintAgentStatus | null = null
  try {
    result = await pingPrintAgent(props.agentUrl)
    next = isAgentReady(result) ? 'ready' : 'problem'
  } catch {
    next = 'unreachable'
  }
  // Une vérification plus récente (ex. URL modifiée) a déjà répondu
  if (id !== requestId) return
  status.value = result
  state.value = next
  checkedAt.value = new Date()
  checking.value = false

  if (manual) {
    notifications.notify(
      next === 'ready'
        ? t('printerStatus.notifyReady', { detail: result?.detail ?? result?.printer ?? 'QL-800' })
        : t('printerStatus.notifyProblem', { message: message.value }),
    )
  } else if (previous === 'ready' && next !== 'ready') {
    notifications.notify(t('printerStatus.notifyLost', { message: message.value }), 8000)
  }
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') void check()
}

function startPolling() {
  stopPolling()
  if (props.pollMs > 0) {
    timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !checking.value) void check()
    }, props.pollMs)
  }
}

function stopPolling() {
  if (timer !== undefined) clearInterval(timer)
  timer = undefined
}

onMounted(() => {
  void check()
  startPolling()
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  stopPolling()
  document.removeEventListener('visibilitychange', onVisibilityChange)
})

watch(
  () => props.agentUrl,
  () => {
    state.value = 'pending'
    status.value = null
    void check()
  },
)

defineExpose({ check })
</script>

<template>
  <div class="printer-status" :class="`is-${state}`" :title="tooltip">
    <span class="dot" aria-hidden="true"></span>
    <span class="text" role="status" aria-live="polite">
      <span class="name">{{ t('printerStatus.label') }}</span>
      <span class="state">{{ message }}</span>
    </span>
    <a
      v-if="needsHelp"
      :href="guideHref"
      target="_blank"
      rel="noopener"
      class="guide-link"
    >
      {{ t('printerStatus.installGuide') }}
    </a>
    <button
      type="button"
      class="check-btn"
      :disabled="checking"
      :aria-label="t('printerStatus.checkAria')"
      @click="check(true)"
    >
      {{ checking ? t('printerStatus.checking') : t('printerStatus.check') }}
    </button>
  </div>
</template>

<style scoped>
.printer-status {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.35rem 0.4rem 0.35rem 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-background-soft);
  font-size: 0.85rem;
  line-height: 1.2;
}

.dot {
  flex: none;
  width: 0.65rem;
  height: 0.65rem;
  border-radius: 50%;
  background: #9ca3af;
}

.is-ready .dot {
  background: #16a34a;
  box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.18);
}

.is-problem .dot {
  background: #d97706;
  box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.18);
}

.is-unreachable .dot {
  background: #dc2626;
  box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.18);
}

.text {
  display: flex;
  flex-direction: column;
}

.name {
  font-size: 0.7rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  opacity: 0.6;
}

.state {
  font-weight: 600;
}

.is-problem .state {
  color: #b45309;
}

.is-unreachable .state {
  color: #b91c1c;
}

.guide-link {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--color-accent);
  white-space: nowrap;
}

.check-btn {
  border: 1px solid var(--color-accent);
  border-radius: 999px;
  padding: 0.35rem 0.8rem;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--color-accent);
  background: transparent;
  cursor: pointer;
}

.check-btn:hover:not(:disabled) {
  color: var(--color-accent-contrast);
  background: var(--color-accent);
}

.check-btn:disabled {
  opacity: 0.6;
  cursor: progress;
}
</style>
