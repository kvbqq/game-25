import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import type { Session } from '@supabase/supabase-js'
import { expect } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { loadEnv } from 'vite'
import type { EngineAction, EngineOptions, EngineSnapshot, Phase } from '../src/domain/engine'
import type { AdminLobbySnapshot } from '../src/domain/tournament'

export function liveOrigin() {
  const ref = process.env.GAME25_PROJECT_REF
  if (!ref || !/^[a-z]{20}$/.test(ref) || ref === 'piuiewafydqazztrvtgt') throw Error('Ustaw własny GAME25_PROJECT_REF.')
  return 'https://' + ref + '.supabase.co'
}

export function liveClient() {
  const env = loadEnv('development', process.cwd(), 'VITE_')
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || new URL(url).origin !== liveOrigin() || !key?.startsWith('sb_publishable_')) {
    throw new Error('Testy live wymagają publicznej konfiguracji własnej bazy w .env.local.')
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
}

export type LiveClient = ReturnType<typeof liveClient>
type Args = Record<string, unknown>

export async function liveAdmin() {
  const email = process.env.GAME25_TEST_ADMIN_EMAIL
  const password = process.env.GAME25_TEST_ADMIN_PASSWORD
  if (!email || !password) throw new Error('Ustaw GAME25_TEST_ADMIN_EMAIL i GAME25_TEST_ADMIN_PASSWORD zgodnie z README.')
  const admin = liveClient()
  const { error } = await admin.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`Logowanie testowego administratora nie powiodło się (${error.code ?? error.status}).`)
  const access = await admin.rpc('game25_admin_access')
  if (access.error || access.data !== true) throw new Error('Konto testowe wymaga wpisu w game25_private.admins.')
  return admin
}

export async function liveGuest() {
  const guest = liveClient()
  const { data, error } = await guest.auth.signInAnonymously()
  if (error || !data.session) throw new Error(`Anonimowa sesja testowa niedostępna (${error?.code ?? error?.status ?? 'brak sesji'}).`)
  return guest
}

// Optional encrypted cache of guest tokens outside the checkout. The admin session is never cached.
export async function liveGuests(count: number) {
  const file = process.env.GAME25_LIVE_SESSIONS_FILE
  const secret = process.env.GAME25_TEST_ADMIN_PASSWORD
  const guests: LiveClient[] = []
  let unusedSessions: Pick<Session, 'access_token' | 'refresh_token'>[] = []
  if (file && secret) {
    const fromRepo = relative(process.cwd(), file)
    if (!isAbsolute(file) || (!isAbsolute(fromRepo) && fromRepo !== '..' && !fromRepo.startsWith(`..${sep}`))) {
      throw new Error('Zaszyfrowana pula sesji testowych musi znajdować się poza repozytorium.')
    }
    try {
      const saved = await readFile(file)
      const salt = saved.subarray(0, 16)
      const nonce = saved.subarray(16, 28)
      const tag = saved.subarray(28, 44)
      const decipher = createDecipheriv('aes-256-gcm', scryptSync(secret, salt, 32), nonce)
      decipher.setAuthTag(tag)
      const decoded = Buffer.concat([decipher.update(saved.subarray(44)), decipher.final()])
      const sessions = JSON.parse(decoded.toString('utf8')) as Pick<Session, 'access_token' | 'refresh_token'>[]
      unusedSessions = sessions.slice(count)
      for (const session of sessions.slice(0, count)) {
        const client = liveClient()
        const { data, error } = await client.auth.setSession(session)
        if (!error && data.session?.user.is_anonymous) guests.push(client)
      }
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
        // JSON errors can quote parts of the decoded token. Keep them out of test reports.
        // eslint-disable-next-line preserve-caught-error
        throw new Error('Nie można odczytać zaszyfrowanej puli sesji testowych. Sprawdź konto i ścieżkę pliku.')
      }
    }
  }
  const missing = count - guests.length
  guests.push(...await Promise.all(Array.from({ length: missing }, () => liveGuest())))
  if (file && secret) {
    const sessions = await Promise.all(guests.map(async (guest) => {
      const { data: { session } } = await guest.auth.getSession()
      if (!session) throw new Error('Sesja testowa wygasła przed zapisaniem puli.')
      return { access_token: session.access_token, refresh_token: session.refresh_token }
    }))
    const salt = randomBytes(16)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', scryptSync(secret, salt, 32), nonce)
    const payload = Buffer.concat([cipher.update(JSON.stringify([...sessions, ...unusedSessions]), 'utf8'), cipher.final()])
    await writeFile(file, Buffer.concat([salt, nonce, cipher.getAuthTag(), payload]), { mode: 0o600 })
  }
  console.log(`Sesje gości game25-dev: ${count - missing} ponownie użytych, ${missing} nowych.`)
  return guests
}

export async function rpc<T>(client: LiveClient, name: string, args: Args = {}, trace?: (event: string) => void): Promise<T> {
  const replayable = Boolean(args.p_request) || name.endsWith('_snapshot') ||
    ['game25_display_authorize','game25_minority_vote','game25_market_decide'].includes(name)
  const attempts = process.env.GAME25_AUDIT_LIVE === '1' && replayable ? 3 : 1
  for (let attempt=1;attempt<=attempts;attempt++) {
    const utc = new Date().toISOString()
    const start = performance.now()
    const signal = AbortSignal.timeout(10_000)
    const { data,error,status }=await client.rpc(name,args).abortSignal(signal)
    if (trace && (error || attempt > 1 || data?.error)) {
      const kind = signal.aborted ? 'timeout' : !status ? 'transport' : error ? 'http' : data?.error ? 'rejected' : 'confirmed'
      const sqlstate = /^[A-Z0-9]{5}$/.test(error?.code ?? '') ? error?.code : undefined
      trace(JSON.stringify({ utc, name, attempt, ms: Math.round(performance.now()-start), kind, status, sqlstate }))
    }
    const transient=Boolean(error && (!status || [502,503,504].includes(status) || error.code==='57014'))
    if (transient && attempt<attempts) {
      await delay(attempt*400)
      continue
    }
    const rejection=error ? error.code || 'transport' : data?.error
    if (rejection || data===null) throw new Error(`${name}: ${rejection ?? 'brak odpowiedzi'}${status?` (HTTP ${status})`:''}`)
    return data as T
  }
  throw new Error(`${name}: brak odpowiedzi`)
}

export async function liveRoom(admin: LiveClient, existingTestId?: string) {
  const id = existingTestId ?? (await rpc<{ id: string }>(admin, 'game25_test_create', { p_request: randomUUID() })).id
  const target = { p_tournament: id }
  const snapshot = () => rpc<AdminLobbySnapshot>(admin, 'game25_admin_snapshot', target)
  const lobby = await snapshot()
  if (!lobby.isTest) throw new Error('Produkcja danych testowych wymaga pokoju z is_test.')
  const engine = (client = admin) => rpc<EngineSnapshot>(client, 'game25_engine_snapshot', target)

  async function change(action: 'start' | 'finish') {
    await rpc(admin, 'game25_admin_change', {
      ...target, p_request: randomUUID(), p_action: action, p_version: (await snapshot()).version,
      p_participant: null, p_value: null,
    })
  }

  async function command(action: EngineAction, options: EngineOptions = {}) {
    const state = await engine()
    await rpc(admin, 'game25_engine_change', {
      ...target, p_game: state.game?.id ?? null, p_version: state.version,
      p_request: randomUUID(), p_action: action, p_options: options,
    })
  }

  const adjust = (action: 'remove' | 'scenario', options: Args) => rpc(admin, 'game25_test_change', {
    ...target, p_request: randomUUID(), p_action: action, p_options: options,
  })

  const join = (client: LiveClient, name: string) => rpc(client, 'game25_player_submit', {
    p_room: lobby.roomCode, p_request: randomUUID(), p_action: 'join', p_value: name,
  })

  const touch = (client: LiveClient) => rpc(client, 'game25_player_snapshot', { p_room: lobby.roomCode, p_touch: true })

  async function finish() {
    const current = await snapshot()
    if (current.status === 'finished') return
    if (current.status === 'lobby') await change('start')
    if ((await engine()).game?.phase === 'dict_summary') await command('finish_dictator_summary')
    if ((await engine()).game?.phase === 'race_summary') await command('finish_race_summary')
    const mutiny=(await engine()).game
    if(mutiny?.key==='mutiny' && mutiny.phase==='revealed' && mutiny.round?.number===5) {
      await expect.poll(async()=>(await engine()).game?.phase,{timeout:35_000}).toBe('mutiny_summary')
    }
    if ((await engine()).game?.phase === 'mutiny_summary') await command('finish_mutiny_summary')
    const game = (await engine()).game
    if (game?.phase === 'completed' && game.timerEnd) {
      await expect.poll(async () => (await engine()).game, { timeout: 20_000 }).toBeNull()
    } else if (game && game.phase !== 'cancelled' && game.phase !== 'completed') {
      await command('cancel', { reason: 'Zamknięcie izolowanej próby live' })
    }
    await change('finish')
  }

  return { id, target, lobby, snapshot, engine, change, command, adjust, join, touch, finish }
}

export type LiveRoom = Awaited<ReturnType<typeof liveRoom>>

export async function seedBrowser(
  context: BrowserContext, baseURL: string, client: LiveClient, role: 'admin' | 'player' | 'display', adminRoom?: string,
) {
  const { data: { session } } = await client.auth.getSession()
  if (!session) throw new Error('Brakuje sesji Auth dla widoku.')
  const host = new URL(baseURL).host
  const backend = new URL(loadEnv('development', process.cwd(), 'VITE_').VITE_SUPABASE_URL).host
  await context.addInitScript(({ host, key, session, adminRoom }) => {
    if (location.host !== host) return
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(session))
    if (adminRoom) sessionStorage.setItem(`game25-admin-room-${session.user.id}`, adminRoom)
  }, { host, key: `game25-${backend}-${role}`, session, adminRoom })
}

export function browserRealtime(page: Page) {
  let count = 0
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/realtime/v1/websocket')) return
    socket.on('framereceived', ({ payload }) => {
      if (/"postgres_changes"\s*[,}]/.test(String(payload))) count++
    })
  })
  return () => count
}

export async function observeUpdates(client: LiveClient, room: LiveRoom, allowDenied = false) {
  const revisions: number[] = []
  const payloadKeys = new Set<string>()
  const channel = client.channel(`live-audit-${randomUUID()}`).on('postgres_changes', {
    event: 'UPDATE', schema: 'public', table: 'game25_updates', filter: `tournament_id=eq.${room.id}`,
  }, ({ new: row }) => {
    revisions.push(Number(row.revision))
    for (const key of Object.keys(row)) payloadKeys.add(key)
  })
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Brak potwierdzenia kanału Realtime.')), 12_000)
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timeout)
        resolve()
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        clearTimeout(timeout)
        if (allowDenied && status === 'CHANNEL_ERROR') resolve()
        else reject(new Error(`Realtime: ${status}`))
      }
    })
  })
  return {
    revisions, payloadKeys,
    close: async () => { await client.removeChannel(channel) },
  }
}

export async function phase(room: LiveRoom, client: LiveClient, expected: Phase, round?: number, timeout = 30_000) {
  let state: EngineSnapshot | undefined
  await expect.poll(async () => {
    state = await room.engine(client)
    return state.game?.phase === expected && (round === undefined || state.game.round?.number === round)
  }, { timeout, intervals: [350, 500] }).toBe(true)
  if (!state?.game) throw new Error('Brak oczekiwanej fazy.')
  return { state, game: state.game }
}

export function clockSeconds(value: string) {
  const [minutes, seconds] = value.trim().split(':').map(Number)
  return 60 * minutes + seconds
}
