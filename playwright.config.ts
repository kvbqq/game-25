import { defineConfig } from '@playwright/test'
import { loadEnv } from 'vite'
import { registrationOrigin } from './src/config/environment'

const port = Number(process.env.GAME25_E2E_PORT ?? 4173)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Nieprawidłowy port Playwright.')
const local = `http://127.0.0.1:${port}`
const live = process.env.GAME25_LIVE_TESTS === '1'
const lan = process.env.GAME25_LAN_TESTS === '1'
const localEngine = process.env.GAME25_LOCAL_ENGINE_E2E === '1'
const audit = process.env.GAME25_AUDIT_LIVE === '1'
const hosted = process.env.GAME25_HOSTED_E2E === '1'
if ([live, lan, localEngine, audit].filter(Boolean).length > 1) throw new Error('Wybierz jeden tryb testów Playwright.')
if (hosted && !live && !audit) throw new Error('Test wdrożenia wymaga trybu live lub audytu.')
let baseURL = local
if (hosted) {
  const origin = registrationOrigin(undefined, process.env.GAME25_HOSTED_URL ?? '')
  if (!origin?.startsWith('https://')) throw Error('Ustaw GAME25_HOSTED_URL na adres HTTPS swojego wdrożenia.')
  baseURL = origin
}
if (lan) {
  const env = loadEnv('development', process.cwd(), 'VITE_')
  const origin = registrationOrigin(env.VITE_APP_BASE_URL, local)
  if (!origin || new URL(origin).protocol !== 'http:') throw new Error('Tylko test QR/LAN wymaga VITE_APP_BASE_URL z adresem HTTP sieci lokalnej.')
  const lanOrigin = new URL(origin)
  lanOrigin.port = String(port)
  baseURL = lanOrigin.origin
}

export default defineConfig({
  testDir: './e2e',
  testMatch: live && process.env.GAME25_FILM_TEST==='1' ? 'film-live.spec.ts' :
    audit ? 'audit-live.spec.ts' : live ? 'live.spec.ts' : lan ? 'lan.spec.ts' : localEngine ? 'local-engine.spec.ts' : 'views.spec.ts',
  use: { baseURL, trace: 'off', screenshot: 'off', video: 'off' },
  webServer: hosted ? undefined : {
    command: `npm run dev -- --host ${lan ? '0.0.0.0' : '127.0.0.1'} --port ${port} --strictPort --bypass-lock`,
    env: {
      GAME25_E2E_TEST_SERVER: '1',
      GAME25_TEST_ADMIN_EMAIL: '',
      GAME25_TEST_ADMIN_PASSWORD: '',
      GAME25_LIVE_SESSIONS_FILE: '',
      ...(live || audit || lan ? { VITE_APP_BASE_URL: baseURL } : {
        VITE_SUPABASE_URL: localEngine ? local : '',
        VITE_SUPABASE_PUBLISHABLE_KEY: localEngine ? 'sb_publishable_game25_local_test' : '',
        VITE_TURNSTILE_SITE_KEY: '',
      }),
    },
    url: local,
    reuseExistingServer: false,
  },
})
