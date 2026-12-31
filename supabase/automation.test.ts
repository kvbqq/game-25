import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { AdminLobbySnapshot, CleanupTarget } from '../src/domain/tournament'
import type { AutomationDiagnostics, EngineAction, EngineOptions, EngineSnapshot, GameSnapshot } from '../src/domain/engine'
import { accepted, createLocalActor, localRpc, openLocalDb } from './local-db'
import type { LocalActor } from './local-db'
import { localTournament } from './local-engine'

let db: PGlite
beforeAll(async () => { db = await openLocalDb() }, 20_000)
afterAll(async () => { await db?.close() })

const tick = () => db.query('select game25_private.run_automation()')

async function expire(game: string, late = false) {
  await db.query(`update game25_private.game_instances set timer_end = now() - $2::interval where id = $1`,
    [game, late ? '6 hours' : '1 millisecond'])
  await tick()
}

function active(state: EngineSnapshot): GameSnapshot {
  if (!state.game) throw new Error('Brakuje gry w teście')
  return state.game
}

it('prowadzi pięć rund dla 14 ludzi, czeka po terminie i zwraca jednorazowe rozliczenie', async () => {
  const room = await localTournament(db, 14)
  accepted(await localRpc(db, room.admin, 'game25_engine_change', [room.id, null, 0, randomUUID(), 'prepare', { module: 'minority' }]))
  const config = active(await room.engine()).config
  expect(config).toMatchObject({ rounds: 5, rulesSeconds: 20, votingSeconds: 180, resultSeconds: 15, standingsSeconds: 30 })
  expect(active(await room.engine()).automatic).toBe(true)
  await db.exec('update game25_private.automation_health set last_tick_at = null')
  expect(await room.command('begin_game')).toEqual({ error: 'automation_unavailable' })
  await tick()
  accepted(await room.configure({ ...config, closeWhenReady: true }))
  accepted(await room.command('begin_game'))
  const gameId = active(await room.engine()).id
  expect(active(await room.engine()).phase).toBe('rules')

  accepted(await room.command('pause'))
  const paused = active(await room.engine())
  expect(paused.timerEnd).toBeNull()
  await tick()
  expect(active(await room.engine()).phase).toBe('rules')
  accepted(await room.command('timer_extend', { seconds: 30 }))
  expect(active(await room.engine()).timerRemainingMs).toBe(paused.timerRemainingMs + 30_000)
  accepted(await room.command('resume'))

  const expiredClock = await db.query<{ remaining: number }>(
    "select game25_private.running_ms(now() - interval '90 days', 1000, now()) as remaining",
  )
  expect(expiredClock.rows[0].remaining).toBe(0)

  await expire(gameId, true)
  const recovered = active(await room.engine())
  expect(recovered.phase).toBe('voting')
  expect(Date.parse(recovered.timerEnd ?? '') - Date.parse((await room.engine()).serverNow)).toBeGreaterThan(179_000)
  await tick()
  expect(active(await room.engine()).round?.number).toBe(1)

  for (let number = 1; number <= 5; number++) {
    const voting = active(await room.engine())
    expect(voting.phase).toBe('voting')
    expect(voting.round?.number).toBe(number)
    const round = voting.round!.id
    expect(voting.rounds).toHaveLength(number - 1)
    const count = number === 2 ? 13 : 14
    const votes = await Promise.all(room.players.slice(0, count).map((player, index) =>
      room.vote(player, index === 0 ? 'green' : 'red', gameId, round)))
    votes.forEach((result) => expect(result).toEqual({ ok: true }))
    if (number === 2) {
      await tick()
      expect(active(await room.engine()).phase).toBe('voting')
      await db.query("update game25_private.participants set last_seen_at = now() - interval '90 seconds' where tournament_id = $1 and name in ('Gracz 13', 'Gracz 14')", [room.id])
      expect((await room.lobby()).participants.filter(({ connection }) => connection === 'disconnected')).toHaveLength(2)
      await expire(gameId, true)
      expect(active(await room.engine(room.tv))).toMatchObject({ phase: 'voting', paused: false, round: { submitted: 13 } })
      expect(await room.vote(room.players[13], 'red', gameId, round)).toEqual({ ok: true })
    }
    const published = active(await room.engine(room.tv))
    expect(published.phase).toBe('revealed')
    expect(published.rounds.at(-1)).toMatchObject({ ballots: null, result: { validVotes: 14, winner: 'green', pointsPerWinner: 4 } })
    expect(await room.vote(room.players[0], 'green', gameId, round)).toEqual({ ok: true })
    expect(await room.vote(room.players[0], 'red', gameId, round)).toEqual({ ok: true })
    expect((await room.engine()).ranking.every(({ units }) => units === 0)).toBe(true)
    await expire(gameId)
  }
  const done = await room.engine()
  expect(done.completedModules).toEqual(['minority'])
  expect(done.game?.phase).toBe('completed')
  expect(done.game?.standings?.[0]).toMatchObject({ score: 20, units: 3603600 })
  expect(done.game?.rounds.every((round) => round.ballots === null)).toBe(true)
  await Promise.all([tick(), tick()])
  const ledger = await db.query<{ count: number }>('select count(*)::integer as count from game25_private.score_ledger where game_id = $1', [gameId])
  expect(ledger.rows[0].count).toBe(14)
  await expire(gameId)
  expect(await room.engine(room.tv)).toMatchObject({ game: null, showRanking: true, ranking: done.ranking })
  expect((await room.lobby()).status).toBe('in_progress')
}, 20_000)

it('brak decyzji po 00:00 nie uruchamia pauzy, a ręczna pauza zachowuje głosy', async () => {
  const room = await localTournament(db, 14)
  await tick()
  accepted(await room.command('prepare', { module: 'minority', mode: 'automatic' }))
  accepted(await room.command('begin_game'))
  const id = active(await room.engine()).id
  await expire(id)
  const round = active(await room.engine()).round!.id
  await expire(id, true)
  expect(active(await room.engine(room.tv))).toMatchObject({ phase: 'voting', paused: false, round: { id: round, submitted: 0 } })
  expect(await room.vote(room.players[0], 'green', id, round)).toEqual({ ok: true })
  await expire(id, true)
  accepted(await room.command('pause'))
  const paused = active(await room.engine(room.players[0]))
  expect(paused).toMatchObject({ phase: 'voting', paused: true, timerEnd: null, timerRemainingMs: 0, yourVoted: true, round: { id: round, submitted: 1 } })
  expect(await room.vote(room.players[1], 'red', id, round)).toEqual({ error: 'game_paused' })
  await Promise.all([tick(), tick()])
  expect(active(await room.engine()).round?.id).toBe(round)
  accepted(await room.command('resume'))
  expect(await room.vote(room.players[0], 'green', id, round)).toEqual({ ok: true })
  expect(await room.vote(room.players[0], 'red', id, round)).toEqual({ error: 'already_voted' })
  expect(await room.vote(room.players[1], 'red', id, round)).toEqual({ ok: true })

  // The admin wins the round lock at the deadline. Zero time remains when resumed.
  await db.query("update game25_private.game_instances set timer_end = clock_timestamp() where id = $1", [id])
  accepted(await room.command('pause'))
  await tick()
  expect(active(await room.engine())).toMatchObject({ phase: 'voting', paused: true, timerRemainingMs: 0 })
  accepted(await room.command('resume'))
  const stale = await room.engine()
  await Promise.all(room.players.slice(2).map(async (player) => accepted(await room.vote(player, 'red', id, round))))
  await Promise.all([tick(), tick()])
  expect(await room.command('pause', {}, randomUUID(), stale)).toEqual({ error: 'state_changed' })
  expect(active(await room.engine()).rounds).toHaveLength(1)
  expect((await room.engine()).completedModules).toEqual([])
  accepted(await room.command('cancel', { reason: 'Koniec próby' }))
  expect((await room.engine()).completedModules).toEqual([])
})

it('Targ po luce Cron nadrabia zwykły termin i pozwala wznowić awaryjną pauzę negocjacji', async () => {
  const room = await localTournament(db, 14)
  await tick()
  accepted(await room.command('prepare', { module: 'market', mode: 'automatic' }))
  accepted(await room.command('begin_game'))
  const game = active(await room.engine()).id
  const overdue = async (seconds: number) => {
    await db.query("update game25_private.game_instances set timer_end = now() - make_interval(secs => $2) where id = $1", [game, seconds])
    await tick()
    return active(await room.engine())
  }
  const negotiation = await overdue(12)
  expect(negotiation).toMatchObject({ phase: 'negotiation', paused: false })
  expect(await overdue(31)).toMatchObject({ phase: 'negotiation', paused: true, timerEnd: null })
  await tick()
  expect(active(await room.engine()).paused).toBe(true)
  accepted(await room.command('resume'))
  expect(active(await room.engine())).toMatchObject({ paused: false, timerEnd: expect.any(String) })
  expect(await overdue(12)).toMatchObject({ phase: 'voting', paused: false, round: { id: negotiation.round!.id } })
  accepted(await room.command('cancel', { reason: 'Koniec testu odzyskiwania' }))
})

it('wycofuje nieudane ujawnienie i księgowanie, zachowuje bezpieczną diagnostykę i ponawia pracę raz', async () => {
  const room = await localTournament(db, 14)
  await tick()
  accepted(await room.command('prepare', { module: 'minority', mode: 'automatic' }))
  const legacy = active(await room.engine()).id
  await db.query('update game25_private.game_instances set rules_version = 1 where id = $1', [legacy])
  accepted(await room.configure({ ...active(await room.engine()).config, rounds: 1 }))
  accepted(await room.command('begin_game'))
  const game = active(await room.engine()).id
  await expire(game)
  await expire(game)
  const round = active(await room.engine()).round!.id
  await Promise.all(room.players.map(async (player, index) => accepted(await room.vote(player, index === 0 ? 'green' : 'red', game, round))))
  const diagnostics = () => localRpc<AutomationDiagnostics>(db, room.admin, 'game25_admin_diagnostics', [room.id])
  const ledger = async () => (await db.query<{ count: number }>(
    'select count(*)::int as count from game25_private.score_ledger where game_id = $1', [game],
  )).rows[0].count

  await db.exec(`
    create function pg_temp.reject_automation() returns trigger language plpgsql as $$
    begin raise exception using errcode = '23514', message = 'private test payload'; end;
    $$;
    create trigger reject_round before update of revealed_at on game25_private.game_rounds
      for each row execute function pg_temp.reject_automation();
  `)
  try {
    await expire(game)
    expect(active(await room.engine(room.players[0]))).toMatchObject({ phase: 'voting', yourVoted: true, rounds: [] })
    expect(accepted(await diagnostics())).toMatchObject({ lastError: { code: '23514' }, phase: 'voting', connected: 14, disconnected: 0 })
    expect(JSON.stringify(await diagnostics())).not.toContain('private test payload')
    expect(await localRpc(db, room.players[0], 'game25_admin_diagnostics', [room.id])).toEqual({ error: 'forbidden' })
    const outsider = await createLocalActor(db, 'admin')
    expect(await localRpc(db, outsider, 'game25_admin_diagnostics', [room.id])).toEqual({ error: 'forbidden' })
  } finally {
    await db.exec('drop trigger reject_round on game25_private.game_rounds')
  }
  await tick()
  expect(active(await room.engine()).phase).toBe('revealed')

  await db.exec(`
    create trigger reject_ledger after insert on game25_private.score_ledger
      for each row execute function pg_temp.reject_automation();
  `)
  try {
    await expire(game)
    expect(active(await room.engine()).phase).toBe('revealed')
    expect((await room.engine()).completedModules).toEqual([])
    expect(await ledger()).toBe(0)
    expect(accepted(await diagnostics()).lastError?.code).toBe('23514')
  } finally {
    await db.exec('drop trigger reject_ledger on game25_private.score_ledger')
  }
  await Promise.all([tick(), tick(), tick()])
  expect(await ledger()).toBe(14)
  expect((await room.engine()).completedModules).toEqual(['minority'])
  expect(accepted(await diagnostics()).lastSuccessAt).not.toBeNull()
  await expire(game)
})

it('odzyskuje aktualny kod tylko dla bieżącej sesji i zachowuje głos po przeniesieniu', async () => {
  const room = await localTournament(db, 14)
  const original = room.players[0]
  const replacement = await createLocalActor(db)
  const getCode = (actor: LocalActor) => localRpc<{ recoveryCode: string }>(db, actor, 'game25_player_recovery_code', [room.id])
  const code = accepted(await getCode(original)).recoveryCode
  expect(code).toMatch(/^[A-Z2-9]{8}$/)
  expect(await getCode(room.tv)).toEqual({ error: 'session_revoked' })
  expect(await getCode(room.admin)).toEqual({ error: 'forbidden' })
  accepted(await room.command('prepare', { module: 'minority' }))
  accepted(await room.command('begin_game'))
  accepted(await room.command('open_vote'))
  const game = active(await room.engine())
  const round = game.round!.id
  const before = accepted(await localRpc<{ participant: { id: string } }>(db, original, 'game25_player_snapshot', [room.roomCode, false]))
  accepted(await room.vote(original, 'green', game.id, round))
  const recovery = accepted(await localRpc<{ recoveryCode: string }>(
    db, replacement, 'game25_player_submit', [room.roomCode, randomUUID(), 'recover', code],
  ))
  expect(await getCode(original)).toEqual({ error: 'session_revoked' })
  expect(await getCode(replacement)).toEqual({ recoveryCode: recovery.recoveryCode })
  const ballots = await Promise.all([room.vote(original, 'red', game.id, round), room.vote(replacement, 'green', game.id, round)])
  expect(ballots).toEqual([{ error: 'forbidden' }, { ok: true }])
  expect(await room.vote(replacement, 'red', game.id, round)).toEqual({ error: 'already_voted' })
  expect(active(await room.engine(replacement))).toMatchObject({ yourVoted: true, round: { submitted: 1 } })
  expect(accepted(await localRpc(db, replacement, 'game25_player_snapshot', [room.roomCode, false]))).toMatchObject({ participant: before.participant })
  accepted(await room.command('cancel', { reason: 'Koniec próby' }))
})

it('serwer sam rozgrywa próbę i pięć rund dla uczestnika oraz 13 botów', async () => {
  const admin = await createLocalActor(db, 'admin')
  const human = await createLocalActor(db)
  const { id } = accepted(await localRpc<{ id: string }>(db, admin, 'game25_test_create', [randomUUID()]))
  const lobby = accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [id]))
  accepted(await localRpc(db, human, 'game25_player_submit', [lobby.roomCode, randomUUID(), 'join', 'Człowiek']))
  accepted(await localRpc(db, admin, 'game25_admin_change', [id, randomUUID(), 'start', lobby.version, null, null]))
  const engine = async (viewer: LocalActor = admin) => accepted(await localRpc<EngineSnapshot>(db, viewer, 'game25_engine_snapshot', [id]))
  async function command(action: EngineAction, options: EngineOptions = {}) {
    const state = await engine()
    accepted(await localRpc(db, admin, 'game25_engine_change', [id, state.game?.id ?? null, state.version, randomUUID(), action, options]))
  }

  await command('prepare', { module: 'minority' })
  await command('fast_profile')
  accepted(await localRpc(db, admin, 'game25_test_change', [id, randomUUID(), 'scenario', { mode: 'counts', red: 13, blue: 0, green: 0 }]))
  await tick()
  await command('begin_trial')
  const game = active(await engine()).id
  await expire(game)
  for (let number = 0; number <= 5; number++) {
    const state = active(await engine(human))
    const round = state.round!.id
    expect(state.round?.number).toBe(number)
    await db.query("update game25_private.bot_jobs set due_at = now() - interval '1 second' where round_id = $1", [round])
    accepted(await localRpc(db, human, 'game25_minority_vote', [id, game, round, 'green']))
    await tick()
    const revealed = active(await engine(human))
    expect(revealed.phase).toBe('revealed')
    expect(revealed.rounds.at(-1)?.result).toMatchObject({ winner: 'green', validVotes: 14 })
    expect(revealed.rounds.at(-1)?.ballots).toBeNull()
    await expire(game)
  }
  expect((await engine()).game?.standings?.[0]).toMatchObject({ name: 'Człowiek', score: 20, units: 3603600 })
  await expire(game)
  expect(await engine()).toMatchObject({ game: null, showRanking: true })
}, 20_000)

it('sprzątanie wymaga zgodnego podglądu i chroni aktywne, zakończone i bieżące pokoje właściwe', async () => {
  const admin = await createLocalActor(db, 'admin')
  const other = await createLocalActor(db, 'admin')
  const create = async (test = false) => accepted(await localRpc<{ id: string }>(db, admin,
    test ? 'game25_test_create' : 'game25_admin_create', [randomUUID()])).id
  const move = async (id: string, action: string) => {
    const room = accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [id]))
    accepted(await localRpc(db, admin, 'game25_admin_change', [id, randomUUID(), action, room.version, null, null]))
  }
  const regularFinished = await create()
  await move(regularFinished, 'start')
  await move(regularFinished, 'finish')
  const empty = await create()
  await db.query("update game25_private.tournaments set created_at = now() - interval '1 day' where id = $1", [empty])
  const current = await create()
  const test = await create(true)
  const replacement = accepted(await localRpc<{ id: string }>(db, admin, 'game25_test_reset', [test, randomUUID()]))
  const preview = accepted(await localRpc<{ items: CleanupTarget[] }>(db, admin, 'game25_cleanup_preview'))
  expect(preview.items.map(({ id }) => id).sort()).toEqual([empty, test].sort())
  const targets = preview.items.map(({ id, fingerprint }) => ({ id, fingerprint }))
  expect(await localRpc(db, other, 'game25_cleanup_apply', [targets])).toEqual({ error: 'cleanup_changed' })
  expect(await localRpc(db, admin, 'game25_cleanup_apply', [[...targets, { id: current, fingerprint: '0'.repeat(64) }]]))
    .toEqual({ error: 'cleanup_changed' })

  await move(empty, 'open_registration')
  expect(await localRpc(db, admin, 'game25_cleanup_apply', [targets])).toEqual({ error: 'cleanup_changed' })
  await move(empty, 'close_registration')
  const refreshed = accepted(await localRpc<{ items: CleanupTarget[] }>(db, admin, 'game25_cleanup_preview'))
  expect(await localRpc(db, admin, 'game25_cleanup_apply', [refreshed.items.map(({ id, fingerprint }) => ({ id, fingerprint }))]))
    .toEqual({ deleted: 2 })
  expect(await localRpc(db, admin, 'game25_admin_snapshot', [test])).toEqual({ error: 'forbidden' })
  expect(accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [replacement.id])).participants).toHaveLength(13)
  expect(accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [regularFinished])).status).toBe('finished')
  expect(accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [current])).status).toBe('lobby')
})

it('reset testowego pokoju podczas prezentacji zachowuje zaksięgowane wyniki', async () => {
  const admin = await createLocalActor(db, 'admin')
  const { id } = accepted(await localRpc<{ id: string }>(db, admin, 'game25_test_create', [randomUUID()]))
  const lobby = accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [id]))
  accepted(await localRpc(db, admin, 'game25_admin_change', [id, randomUUID(), 'start', lobby.version, null, null]))
  const state = async () => accepted(await localRpc<EngineSnapshot>(db, admin, 'game25_engine_snapshot', [id]))
  async function command(action: EngineAction, options: EngineOptions = {}) {
    const snapshot = await state()
    accepted(await localRpc(db, admin, 'game25_engine_change', [id, snapshot.game?.id ?? null, snapshot.version, randomUUID(), action, options]))
  }
  await command('prepare', { module: 'minority' })
  await command('configure', { ...active(await state()).config, rounds: 1 })
  await tick()
  await command('begin_game')
  const game = active(await state()).id
  await expire(game)
  expect(await command('skip_phase', { reason: 'Próba awaryjnego zamknięcia' })).toBeUndefined()
  expect(active(await state()).rounds[0]).toMatchObject({ reason: 'Próba awaryjnego zamknięcia', result: { validVotes: 0 } })
  await expire(game)
  const settled = await state()
  expect(settled.game?.phase).toBe('completed')
  expect(settled.game?.timerEnd).not.toBeNull()
  accepted(await localRpc(db, admin, 'game25_test_reset', [id, randomUUID()]))
  expect(await state()).toMatchObject({ game: { phase: 'completed', timerEnd: null }, ranking: settled.ranking })
})
