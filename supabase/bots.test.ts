import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { EngineAction, EngineOptions, EngineSnapshot } from '../src/domain/engine'
import type { AdminLobbySnapshot, PublicLobbySnapshot, RoomSummary } from '../src/domain/tournament'
import { accepted, asLocalActor, createLocalActor, localRpc, migrateLocalDb, openLocalDb } from './local-db'
import type { LocalActor } from './local-db'
import { localTournament } from './local-engine'

let db: PGlite
beforeAll(async () => { db = await openLocalDb() }, 20_000)
afterAll(async () => { await db?.close() })

async function fixture() {
  const admin = await createLocalActor(db, 'admin')
  const request = randomUUID()
  const create = () => localRpc<{ id: string }>(db, admin, 'game25_test_create', [request])
  const { id } = accepted(await create())
  expect(await create()).toEqual({ id })
  expect(await localRpc(db, admin, 'game25_admin_create', [request])).toEqual({ error: 'invalid_request' })

  const lobby = async () => accepted(await localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [id]))
  const engine = async (viewer: LocalActor = admin) => accepted(await localRpc<EngineSnapshot>(db, viewer, 'game25_engine_snapshot', [id]))
  const testChange = (action: string, options: EngineOptions, key = randomUUID()) =>
    localRpc<{ ok: boolean }>(db, admin, 'game25_test_change', [id, key, action, options])
  const command = async (action: EngineAction, options: EngineOptions = {}) => {
    const state = await engine()
    return accepted(await localRpc<{ ok: boolean }>(db, admin, 'game25_engine_change', [id, state.game?.id ?? null, state.version, randomUUID(), action, options]))
  }
  const status = async (action: 'start' | 'finish') => {
    const current = await lobby()
    return accepted(await localRpc<{ ok: boolean }>(db, admin, 'game25_admin_change', [id, randomUUID(), action, current.version, null, null]))
  }
  const tick = (round: string) => localRpc<{ submitted: number }>(db, admin, 'game25_test_tick', [id, round])

  return { admin, id, lobby, engine, testChange, command, status, tick }
}

it.each([11, 13])('rozlicza pięć rund Mniejszości dla jednej sesji człowieka i %i botów', async (bots) => {
  const room = await fixture()
  const human = await createLocalActor(db)
  const tv = await createLocalActor(db)
  const before = await room.lobby()
  expect(before).toMatchObject({ isTest: true, registrationOpen: true })
  expect(before.participants.filter(({ isBot }) => isBot)).toHaveLength(13)
  for (const bot of before.participants.slice(bots)) accepted(await room.testChange('remove', { participant: bot.id }))

  accepted(await localRpc(db, human, 'game25_player_submit', [before.roomCode, randomUUID(), 'join', 'Człowiek']))
  accepted(await localRpc(db, tv, 'game25_display_authorize', [room.id, before.displayToken]))
  const sessions = await db.query<{ count: number }>('select count(*)::integer as count from game25_private.player_sessions where tournament_id = $1', [room.id])
  expect(sessions.rows[0].count).toBe(1)
  const publicLobby = accepted(await localRpc<PublicLobbySnapshot>(db, tv, 'game25_display_snapshot', [room.id]))
  expect(publicLobby.isTest).toBe(true)
  expect(publicLobby.participants.filter(({ isBot }) => isBot)).toHaveLength(bots)
  expect((await room.engine()).ranking).toHaveLength(bots + 1)

  await room.status('start')
  await room.command('prepare', { module: 'minority', mode: 'manual' })
  accepted(await room.testChange('scenario', { mode: 'counts', red: bots, blue: 0, green: 0 }))
  await room.command('begin_game')
  for (let number = 1; number <= 5; number++) {
    await room.command('open_vote')
    const game = (await room.engine()).game!
    const round = game.round!.id
    expect(await room.testChange('scenario', { mode: 'random' })).toEqual({ error: 'bot_scenario_locked' })
    expect(await room.testChange('fill', { count: 15 })).toEqual({ error: 'game_active' })
    const queued = await db.query<{ count: number; intervals: number }>(
      'select count(*)::integer as count, count(distinct due_at)::integer as intervals from game25_private.bot_jobs where round_id = $1', [round],
    )
    expect(queued.rows[0]).toMatchObject({ count: bots })
    expect(queued.rows[0].intervals).toBeGreaterThan(1)
    expect(await localRpc(db, human, 'game25_test_tick', [room.id, round])).toEqual({ error: 'forbidden' })
    expect((await room.engine(tv)).game?.rounds).toHaveLength(number - 1)
    await expect(asLocalActor(db, room.admin, 'select payload from game25_private.bot_jobs')).rejects.toThrow('permission denied')

    await db.query("update game25_private.bot_jobs set due_at = now() + interval '1 minute' where round_id = $1", [round])
    expect(await room.tick(round)).toEqual({ submitted: 0 })
    if (number === 1) {
      await room.command('pause')
      await db.query("update game25_private.bot_jobs set due_at = now() - interval '1 minute' where round_id = $1", [round])
      expect(await room.tick(round)).toEqual({ submitted: 0 })
      await room.command('resume')
      expect((await room.engine()).game?.round?.submitted).toBe(0)
    }
    await db.query("update game25_private.bot_jobs set due_at = now() - interval '1 minute' where round_id = $1", [round])
    const ticks = await Promise.all([room.tick(round), room.tick(round)])
    expect(ticks.map((entry) => accepted(entry).submitted).sort((a, b) => a - b)).toEqual([0, bots])
    expect((await room.engine()).game?.round?.submitted).toBe(bots)
    accepted(await localRpc(db, human, 'game25_minority_vote', [room.id, game.id, round, 'green']))
    await room.command('close_vote')
    expect((await room.engine()).game?.rounds).toHaveLength(number - 1)
    await room.command('reveal')
    const result = (await room.engine(tv)).game?.rounds.at(-1)
    expect(result).toMatchObject({ ballots: null, result: {
      counts: { red: bots, blue: 0, green: 1 }, winner: 'green', pointsPerWinner: Math.floor((bots + 1) / 3),
    } })
    if (number < 5) await room.command('next')
  }
  await room.command('finish_game')
  const result = await room.engine()
  expect(result.ranking[0]).toMatchObject({ name: 'Człowiek', units: 3603600 })
  expect(result.game?.standings).toHaveLength(bots + 1)
  expect(result.game?.rounds.every((round) => round.ballots === null)).toBe(true)
  await room.status('finish')
}, 20_000)

it('zarządza składem, resetuje tylko testowy pokój i nie tworzy sesji Auth dla botów', async () => {
  const room = await fixture()
  const original = await room.lobby()
  const ordinaryKey = randomUUID()
  const ordinary = accepted(await localRpc<{ id: string }>(db, room.admin, 'game25_admin_create', [ordinaryKey]))
  expect(await localRpc(db, room.admin, 'game25_test_create', [ordinaryKey])).toEqual({ error: 'invalid_request' })
  for (const [action, options] of [['add', { count: 2 }], ['fill', { count: 15 }], ['remove', { participant: original.participants[0].id }], ['scenario', { mode: 'random' }]]) {
    expect(await localRpc(db, room.admin, 'game25_test_change', [ordinary.id, randomUUID(), action, options])).toEqual({ error: 'test_only' })
  }
  expect(await localRpc(db, room.admin, 'game25_test_tick', [ordinary.id, randomUUID()])).toEqual({ error: 'test_only' })
  expect(await localRpc(db, room.admin, 'game25_test_reset', [ordinary.id, randomUUID()])).toEqual({ error: 'test_only' })
  const outsider = await createLocalActor(db, 'admin')
  expect(await localRpc(db, outsider, 'game25_test_change', [room.id, randomUUID(), 'fill', { count: 15 }])).toEqual({ error: 'forbidden' })
  const beforeAuth = await db.query('select count(*) from auth.users')

  const initialBot = original.participants[0]
  const remove = randomUUID()
  accepted(await room.testChange('remove', { participant: initialBot.id }, remove))
  accepted(await room.testChange('remove', { participant: initialBot.id }, remove))
  expect((await room.lobby()).participants.find(({ id }) => id === initialBot.id)?.presence).toBe('withdrawn')
  accepted(await room.testChange('add', { count: 1 }))
  accepted(await room.testChange('fill', { count: 15 }))
  expect(await room.testChange('add', { count: 1 })).toEqual({ error: 'capacity' })
  expect(await room.testChange('scenario', { mode: 'counts', red: 0, blue: 14, green: 0 })).toEqual({ error: 'bot_scenario_count' })
  await expect(localRpc(db, room.admin, 'game25_admin_change', [room.id, randomUUID(), 'reset', original.version, initialBot.id, null]))
    .rejects.toThrow('bot_identity')

  await room.status('start')
  await room.command('prepare', { module: 'minority', mode: 'manual' })
  await room.command('begin_game')
  await room.command('open_vote')
  const old = (await room.engine()).game!
  const reset = randomUUID()
  const replacement = accepted(await localRpc<{ id: string }>(db, room.admin, 'game25_test_reset', [room.id, reset]))
  expect(await localRpc(db, room.admin, 'game25_test_reset', [room.id, reset])).toEqual(replacement)
  expect(await localRpc(db, room.admin, 'game25_test_reset', [room.id, randomUUID()])).toEqual({ error: 'test_archived' })
  expect(await room.tick(old.round!.id)).toEqual({ submitted: 0 })
  expect((await room.engine()).game?.phase).toBe('cancelled')
  expect((await room.lobby()).participants).toHaveLength(16)
  const replacementLobby = accepted(await localRpc<AdminLobbySnapshot>(db, room.admin, 'game25_admin_snapshot', [replacement.id]))
  expect(replacementLobby).toMatchObject({ status: 'lobby', isTest: true, registrationOpen: true })
  expect(replacementLobby.roomCode).not.toBe(original.roomCode)
  expect(replacementLobby.participants).toHaveLength(13)
  const list = accepted(await localRpc<{ rooms: RoomSummary[] }>(db, room.admin, 'game25_admin_rooms'))
  expect(list.rooms.map(({ id }) => id).sort()).toEqual([ordinary.id, replacement.id].sort())
  expect((await db.query('select count(*) from auth.users')).rows).toEqual(beforeAuth.rows)
})

it('zachowuje prawdziwy turniej z otwartym głosowaniem podczas aktualizacji migracji', async () => {
  const previous = await openLocalDb('20261203000600')
  try {
    await previous.exec('update game25_private.engine_settings set allow_small_games = true')
    const room = await localTournament(previous, 3)
    accepted(await room.command('prepare', { module: 'minority' }))
    accepted(await room.command('begin_game'))
    accepted(await room.command('open_vote'))
    const game = (await room.engine()).game!
    const round = game.round!.id
    accepted(await room.vote(room.players[0], 'green', game.id, round))

    await migrateLocalDb(previous, '20261203000700')
    expect(await localRpc(previous, room.admin, 'game25_test_tick', [room.id, round])).toEqual({ error: 'test_only' })
    expect(await localRpc(previous, room.admin, 'game25_test_reset', [room.id, randomUUID()])).toEqual({ error: 'test_only' })
    expect((await room.lobby()).participants).toHaveLength(3)
    accepted(await room.vote(room.players[0], 'green', game.id, round))
    expect((await room.engine()).game?.round?.submitted).toBe(1)
    accepted(await room.vote(room.players[1], 'red', game.id, round))
    accepted(await room.vote(room.players[2], 'red', game.id, round))
    accepted(await room.command('close_vote'))
    accepted(await room.command('reveal'))
    accepted(await room.command('finish_game', { reason: 'Jedna pełna runda' }))
    expect((await room.engine()).ranking[0]).toMatchObject({ name: 'Gracz 1', units: 3603600 })
    expect((await previous.query('select * from game25_private.bot_jobs')).rows).toEqual([])
  } finally { await previous.close() }
}, 20_000)
