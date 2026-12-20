import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

const Stub = defineComponent({ render: () => null })

/** Routeur en mémoire pour les tests (mêmes noms de routes que l'app). */
export function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'dashboard', component: Stub },
      { path: '/docs/ql800', name: 'docs-ql800', component: Stub },
      { path: '/login', name: 'login', component: Stub },
    ],
  })
}
