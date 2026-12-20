import { fileURLToPath } from 'node:url'
import { mergeConfig, defineConfig, configDefaults } from 'vitest/config'
import viteConfig from './vite.config.ts'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      exclude: [...configDefaults.exclude, 'e2e/**'],
      root: fileURLToPath(new URL('./', import.meta.url)),
      // Node ≥ 25 expose un `localStorage` global (vide sans --localstorage-file)
      // qui masque celui de jsdom : on le désactive dans les workers.
      execArgv: ['--no-experimental-webstorage'],
    },
  }),
)
