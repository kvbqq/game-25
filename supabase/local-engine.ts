import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import type { BallotColor, EngineAction, EngineOptions, EngineSnapshot, MinorityConfig } from '../src/domain/engine.ts'
import type { AdminLobbySnapshot } from '../src/domain/tournament.ts'
import { accepted, createLocalActor, localRpc } from './local-db.ts'
import type { LocalActor } from './local-db.ts'

export async function localTournament(db: PGlite, count: number, { test = false, start = true } = {}) {
  const admin = await createLocalActor(db, 'admin')
  const tv = await createLocalActor(db)
  const { id } = accepted(await localRpc<{ id: string }>(db, admin, test ? 'game25_test_create' : 'game25_admin_create', [randomUUID()]))
  const lobby = async () => accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [id]))
  const lobbyChange = async (action: string, participant: string | null = null) => {
    const snapshot = await lobby()
    return localRpc<{ ok: boolean }>(db, admin, 'game25_admin_change', [id, randomUUID(), action, snapshot.version, participant, null])
  }
  const { displayToken, roomCode } = await lobby()
  accepted(await localRpc<{ ok: boolean }>(db, tv, 'game25_display_authorize', [id, displayToken]))
  if (!(await lobby()).registrationOpen) accepted(await lobbyChange('open_registration'))
  const players = []
  for (let index = 0; index < count; index++) {
    const actor = await createLocalActor(db)
    accepted(await localRpc<{ ok: boolean }>(db, actor, 'game25_player_submit', [roomCode, randomUUID(), 'join', `Gracz ${index + 1}`]))
    players.push(actor)
  }
  if (start) accepted(await lobbyChange('start'))

  const engine = async (actor: LocalActor = admin) => accepted(await localRpc<EngineSnapshot>(db, actor, 'game25_engine_snapshot', [id]))
  const command = async (action: EngineAction, options: EngineOptions = {}, request = randomUUID(), state?: EngineSnapshot) => {
    const current = state ?? await engine()
    const config = action === 'prepare' ? { mode: 'manual', ...options } : options
    return localRpc<{ ok: boolean }>(db, admin, 'game25_engine_change', [id, current.game?.id ?? null, current.version, request, action, config])
  }
  const configure = async (config: MinorityConfig) => command('configure', { ...config })
  const vote = async (player: LocalActor, color: BallotColor, game: string, round: string) =>
    localRpc<{ ok: boolean }>(db, player, 'game25_minority_vote', [id, game, round, color])

  return { id, admin, tv, players, roomCode, engine, lobby, lobbyChange, command, configure, vote }
}
