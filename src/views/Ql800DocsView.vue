<script setup lang="ts">
/**
 * Guide d'installation de la Brother QL-800 sous Windows, affiché dans le
 * dashboard (utilisateurs connectés). Source unique : le fichier Markdown du
 * dépôt `Doc/brother-ql800-windows.md`, intégré au build par Vite (`?raw`).
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import guide from '../../Doc/brother-ql800-windows.md?raw'
import PrinterStatus from '@/components/PrinterStatus.vue'
import { renderMarkdown } from '@/services/markdown'
import { loadQl800Config } from '@/types/ql800'

const { t } = useI18n()

// Contenu statique du dépôt, échappé par renderMarkdown (seul <kbd> passe)
const html = computed(() => renderMarkdown(guide))
const agentUrl = ref(loadQl800Config().agentUrl)

/** URL du pilote, mise en avant en haut de page. */
const DRIVER_URL = 'https://www.brother.de/support/ql800/downloads'
</script>

<template>
  <main class="docs">
    <div class="docs-toolbar">
      <RouterLink :to="{ name: 'dashboard' }" class="back-link">
        ← {{ t('docs.back') }}
      </RouterLink>
      <PrinterStatus :agent-url="agentUrl" :show-guide-link="false" />
    </div>

    <aside class="driver-callout">
      <strong>{{ t('docs.driverTitle') }}</strong>
      <a :href="DRIVER_URL" target="_blank" rel="noopener noreferrer">{{ DRIVER_URL }}</a>
    </aside>

    <!-- eslint-disable-next-line vue/no-v-html -- Markdown du dépôt, échappé -->
    <article class="markdown" v-html="html"></article>
  </main>
</template>

<style scoped>
.docs {
  max-width: 60rem;
  margin: 0 auto;
  padding: 1.5rem 1.25rem 3rem;
}

.docs-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 1.25rem;
}

.back-link {
  font-weight: 600;
  color: var(--color-accent);
  text-decoration: none;
}

.back-link:hover {
  text-decoration: underline;
}

.driver-callout {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 0.9rem;
  align-items: baseline;
  padding: 0.9rem 1.1rem;
  margin-bottom: 1.5rem;
  border: 1px solid var(--color-accent);
  border-radius: 12px;
  background: var(--color-background-soft);
}

.driver-callout strong {
  font-weight: 700;
}

.driver-callout a {
  color: var(--color-accent);
  overflow-wrap: anywhere;
}

.markdown {
  line-height: 1.6;
}

.markdown :deep(h1) {
  font-size: 1.6rem;
  margin: 0 0 1rem;
}

.markdown :deep(h2) {
  font-size: 1.25rem;
  margin: 2rem 0 0.75rem;
  padding-bottom: 0.3rem;
  border-bottom: 1px solid var(--color-border);
}

.markdown :deep(h3) {
  font-size: 1.05rem;
  margin: 1.5rem 0 0.5rem;
}

.markdown :deep(p),
.markdown :deep(ul),
.markdown :deep(ol),
.markdown :deep(blockquote),
.markdown :deep(pre),
.markdown :deep(.table-wrap) {
  margin: 0 0 1rem;
}

.markdown :deep(ul),
.markdown :deep(ol) {
  padding-left: 1.5rem;
}

.markdown :deep(li) {
  margin: 0.25rem 0;
}

.markdown :deep(strong) {
  font-weight: 700;
}

.markdown :deep(em) {
  font-style: italic;
}

.markdown :deep(a) {
  color: var(--color-accent);
}

.markdown :deep(code) {
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
  background: var(--color-background-mute);
  font-size: 0.88em;
}

.markdown :deep(pre) {
  overflow-x: auto;
  padding: 0.9rem 1rem;
  border-radius: 8px;
  background: #1e293b;
  color: #e2e8f0;
}

.markdown :deep(pre code) {
  padding: 0;
  background: none;
  color: inherit;
}

.markdown :deep(blockquote) {
  padding: 0.6rem 1rem;
  border-left: 4px solid var(--color-accent);
  background: var(--color-background-soft);
}

.markdown :deep(blockquote p:last-child) {
  margin-bottom: 0;
}

.markdown :deep(.table-wrap) {
  overflow-x: auto;
}

.markdown :deep(table) {
  border-collapse: collapse;
  width: 100%;
  font-size: 0.92rem;
}

.markdown :deep(th),
.markdown :deep(td) {
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--color-border);
  text-align: left;
  vertical-align: top;
}

.markdown :deep(th) {
  background: var(--color-background-mute);
}

.markdown :deep(kbd) {
  padding: 0.05rem 0.4rem;
  border: 1px solid var(--color-border);
  border-bottom-width: 2px;
  border-radius: 4px;
  font-size: 0.85em;
}
</style>
