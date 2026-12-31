import { setTimeout as delay } from 'node:timers/promises'
import type { EngineSnapshot } from '../src/domain/engine'

// Each read already has three bounded attempts. Never replay a scoring command here.
export async function readAuditLobby(
  read: (role: 'admin' | 'tv') => Promise<EngineSnapshot>,
  observe: (message: string) => void,
  timeout = 120_000,
) {
  const end = performance.now() + timeout
  let tv = false
  do {
    try {
      const state = await read(tv ? 'tv' : 'admin')
      if (state.game === null) {
        if (tv) return state
        tv = true
        continue
      }
    } catch (error) {
      if (!/game25_engine_snapshot: (transport|57014)|HTTP 50[234]/.test(String(error))) throw error
      observe(`${new Date().toISOString()} Brak odczytu lobby (${tv ? 'TV' : 'admin'}), ponowienie przez TV`)
      tv = true
    }
    if (performance.now() < end) await delay(1000)
  } while (performance.now() < end)
  throw new Error('Nie potwierdzono powrotu do lobby. Zachowano pokój do sprawdzenia.')
}
