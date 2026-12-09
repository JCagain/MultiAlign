import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    dedupe: ['preact', 'preact/hooks', '@preact/signals', 'idb']
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
})
