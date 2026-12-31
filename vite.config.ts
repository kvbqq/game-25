import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  const { VITE_SUPABASE_PUBLISHABLE_KEY: key } = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_PUBLISHABLE_KEY')
  if (key && !key.startsWith('sb_publishable_')) {
    throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY musi być publicznym kluczem Supabase typu sb_publishable_.')
  }

  return {
    plugins: [react()],
    cacheDir: process.env.GAME25_E2E_TEST_SERVER === '1' ? 'node_modules/.vite-e2e' : undefined,
    test: { include: ['src/**/*.test.ts', 'supabase/**/*.test.ts'] },
  }
})
