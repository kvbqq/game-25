import { useCallback } from 'react'
import { lobbyRpc } from './lobby-api'
import type { LobbyClient } from './lobby-api'
import type { EngineSnapshot } from '../domain/engine'
import { estimatedServerTime, monotonicNow, reconcileServerClock, sampleServerClock } from '../domain/server-clock'
import type { ServerClock } from '../domain/server-clock'
import { useLobbySnapshot } from './lobby-hooks'

export type TimedEngineSnapshot = EngineSnapshot & { clock: ServerClock }

function reconcile(next: TimedEngineSnapshot, previous: TimedEngineSnapshot) {
  if (next.version < previous.version || (next.version === previous.version &&
    Date.parse(next.serverNow) < Date.parse(previous.serverNow))) return null
  return { ...next, clock: reconcileServerClock(previous.clock, next.clock) }
}

function wakeAfter({ game, clock }: TimedEngineSnapshot) {
  if (!game?.automatic || !game.timerEnd || ['voting', 'reward'].includes(game.phase)) return Infinity
  return Date.parse(game.timerEnd) - estimatedServerTime(clock, monotonicNow()) + 250
}

const engineReads = { healthyMs: 8_000, fallbackMs: 2_500, reconcile, wakeAfter }

export function useEngine(client: LobbyClient, tournament: string | null, sessionId?: string) {
  const load = useCallback(async (signal: AbortSignal) => {
    const sentAt = monotonicNow()
    const snapshot = await lobbyRpc(client, 'game25_engine_snapshot', { p_tournament: tournament ?? '' }, signal)
    return { ...snapshot, clock: sampleServerClock(snapshot.serverNow, sentAt, monotonicNow()) }
  }, [client, tournament])
  return useLobbySnapshot(client, tournament, tournament ? load : null, sessionId, engineReads)
}

