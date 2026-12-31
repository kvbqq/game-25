import { useCallback, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { requestId } from '../domain/access'
import { asLobbyError, isTransientLobbyError, LobbyError } from './lobby-api'
import type { LobbyClient } from './lobby-api'
import { watchRoom } from './room-updates'
import type { RoomSignal } from './room-updates'

export function useSession(client: LobbyClient) {
  const [session, setSession] = useState<Session | null>()

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      if (next || event === 'INITIAL_SESSION' || event === 'SIGNED_OUT') setSession(next)
    })
    return () => subscription.unsubscribe()
  }, [client])

  return session
}

export function useAction() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<LobbyError | null>(null)
  const inFlight = useRef(false)
  const retry = useRef<{ key: string; id: string } | null>(null)

  async function run<T>(key: string, operation: (id: string) => Promise<T>): Promise<T | undefined> {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)

    if (retry.current?.key !== key) retry.current = { key, id: requestId() }
    try {
      const result = await operation(retry.current.id)
      retry.current = null
      return result
    } catch (failure) {
      const nextError = asLobbyError(failure)
      if (!isTransientLobbyError(nextError)) retry.current = null
      setError(nextError)
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return { run, pending, error, clearError: () => setError(null) }
}

interface Snapshot<T> {
  data: T | null
  error: LobbyError | null
  synchronizing: boolean
}

interface SnapshotReads<T> {
  healthyMs: number
  fallbackMs: number
  reconcile?: (next: T, previous: T) => T | null
  wakeAfter?: (snapshot: T) => number
}

const lobbyReads = { healthyMs: 15_000, fallbackMs: 3_000 }

export function useLobbySnapshot<T>(
  client: LobbyClient, tournament: string | null, load: ((signal: AbortSignal) => Promise<T>) | null,
  scope?: string, reads: SnapshotReads<T> | number = lobbyReads,
) {
  const [snapshot, setSnapshot] = useState<Snapshot<T> & { load?: typeof load; scope?: string }>({
    data: null, error: null, synchronizing: true,
  })
  const fetchSnapshot = useRef<(force?: boolean) => void>(() => {})
  const receiveSignal = useRef<(signal: RoomSignal) => void>(() => {})
  const watchingRoom = useRef(false)
  const refresh = useCallback(() => fetchSnapshot.current(), [])
  const resync = useCallback(() => fetchSnapshot.current(true), [])

  useEffect(() => {
    if (!load) return

    let active = true
    let request: AbortController | null = null
    let queued = false
    let timer: number | undefined
    let lastStarted = -Infinity
    let lastWake = -Infinity
    let retryAt = -Infinity
    let failures = 0
    let connected = false
    let validation = 0
    let latest: T | null = null
    const policy = typeof reads === 'number' ? { healthyMs: reads, fallbackMs: reads } : reads
    const minSpacing = policy.reconcile ? 250 : 1_000

    function update(updateSnapshot: (previous: Snapshot<T>) => Snapshot<T>) {
      setSnapshot((previous) => ({
        ...updateSnapshot(previous.scope === scope && previous.load === load
          ? previous : { data: null, error: null, synchronizing: true }),
        scope, load,
      }))
    }

    function schedule(delay: number) {
      window.clearTimeout(timer)
      if (!active || !navigator.onLine || request) return
      timer = window.setTimeout(() => void read(), Math.max(delay, retryAt - performance.now()))
    }

    async function read() {
      if (!active || !load || !navigator.onLine) return
      if (request) {
        queued = true
        return
      }
      window.clearTimeout(timer)
      const current = new AbortController()
      request = current
      const readValidation = validation
      lastStarted = performance.now()
      const markStale = window.setTimeout(() => {
        if (active && request === current && latest) update((previous) => ({ ...previous, synchronizing: true }))
      }, 1_500)
      try {
        const data = await load(current.signal)
        if (!active || current.signal.aborted || readValidation !== validation) return
        const accepted = latest && policy.reconcile ? policy.reconcile(data, latest) : data
        if (accepted !== null) {
          latest = accepted
          failures = 0
          retryAt = -Infinity
          update(() => ({ data: accepted, error: null, synchronizing: false }))
        }
      } catch (failure) {
        if (!active || current.signal.aborted) return
        const error = asLobbyError(failure)
        const transient = isTransientLobbyError(error)
        if (!transient) latest = null
        const data = latest
        failures++
        const backoff = error.code === 'rate_limited' ? 30_000 : Math.min(12_000, 1_000 * 2 ** (failures - 1))
        retryAt = transient ? performance.now() + backoff + Math.random() * 350 : -Infinity
        update(() => ({ data, error, synchronizing: false }))
      } finally {
        window.clearTimeout(markStale)
        if (request === current) {
          request = null
          const regular = connected || !watchingRoom.current ? policy.healthyMs : policy.fallbackMs
          const deadline = latest ? policy.wakeAfter?.(latest) ?? Infinity : Infinity
          const next = queued ? minSpacing : retryAt > performance.now() ? 0
            : Math.min(regular, deadline <= 0 ? policy.fallbackMs : deadline)
          queued = false
          schedule(next)
        }
      }
    }

    function nudge() {
      if (request) queued = true
      else schedule(Math.max(0, lastStarted + minSpacing - performance.now()))
    }

    function supersede() {
      window.clearTimeout(timer)
      request?.abort()
      request = null
      queued = false
    }

    function goOffline() {
      supersede()
      update((previous) => ({ ...previous, error: new LobbyError('offline'), synchronizing: true }))
    }

    function restart() {
      if (!navigator.onLine) {
        goOffline()
        return
      }
      validation++
      update((previous) => ({ ...previous, synchronizing: true }))
      nudge()
    }

    function resume() {
      const now = performance.now()
      if (document.visibilityState !== 'visible' || now - lastWake < 500) return
      lastWake = now
      // History restoration and waking a suspended tab need a read started after the wake.
      if (request && now - lastStarted > 1_000) supersede()
      restart()
    }

    function goOnline() {
      retryAt = -Infinity
      failures = 0
      restart()
    }

    function pageShown(event: PageTransitionEvent) {
      if (event.persisted) resume()
    }

    fetchSnapshot.current = (force) => { if (force) restart(); else nudge() }
    receiveSignal.current = (signal) => {
      if (signal === 'revision') nudge()
      else {
        connected = signal === 'connected'
        if (connected && latest) restart()
        else if (!connected && !request) nudge()
      }
    }
    if (navigator.onLine) void read()
    else goOffline()
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    window.addEventListener('pageshow', pageShown)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)

    return () => {
      active = false
      supersede()
      fetchSnapshot.current = () => {}
      receiveSignal.current = () => {}
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
      window.removeEventListener('pageshow', pageShown)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [load, scope, reads])

  useEffect(() => {
    if (!tournament || !load) return
    watchingRoom.current = true
    // The player learns the room ID from the first lobby response. Replace the
    // initial 15 s poll now, even when the socket never finishes connecting.
    receiveSignal.current('disconnected')
    const stop = watchRoom(client, tournament, (signal) => receiveSignal.current(signal))
    return () => { watchingRoom.current = false; stop() }
  }, [client, tournament, load, scope])

  return snapshot.scope === scope && snapshot.load === load && load
    ? { data: snapshot.data, error: snapshot.error, synchronizing: snapshot.synchronizing, refresh, resync }
    : { data: null, error: null, synchronizing: Boolean(load), refresh, resync }
}
