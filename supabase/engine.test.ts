import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COLORS } from '../src/domain/engine'
import type { BallotColor, EngineSnapshot, GameSnapshot } from '../src/domain/engine'
import { accepted, asLocalActor, createLocalActor, localRpc, migrateLocalDb, openLocalDb } from './local-db'
import { localTournament } from './local-engine'

let db: PGlite

beforeAll(async () => { db = await openLocalDb() }, 20_000)
afterAll(async () => { await db?.close() })

function rules(red: number, blue: number, green: number) {
  const counts = { red, blue, green }
  const occupied = COLORS.filter((color) => counts[color] > 0)
  const validVotes = red + blue + green
  const smallest = Math.min(...occupied.map((color) => counts[color]))
  const candidates = occupied.filter((color) => counts[color] === smallest)
  const winner = occupied.length > 1 && candidates.length === 1 ? candidates[0] : null
  return { counts, winner, validVotes, pointsPerWinner: winner ? Math.max(1, Math.floor(validVotes / 3) - smallest + 1) : 0 }
}

function activeGame(snapshot: EngineSnapshot): GameSnapshot {
  if (!snapshot.game) throw new Error('Brakuje instancji testowej')
  return snapshot.game
}

function roundId(game: GameSnapshot): string {
  if (!game.round) throw new Error('Brakuje rundy testowej')
  return game.round.id
}

describe('Mniejszość i ranking na PostgreSQL', () => {
  it.each([10, 11, 12, 13, 14, 15])('rozlicza wszystkie trójkolorowe rozkłady i brakujące głosy dla %i uczestników', async (size) => {
    const { rows } = await db.query<{ red: number; blue: number; green: number; result: ReturnType<typeof rules> }>(`
      select red, blue, green, game25_private.minority_result(red, blue, green) as result
      from generate_series(0, $1::integer) as red cross join lateral generate_series(0, $1 - red) as blue
      cross join lateral generate_series(0, $1 - red - blue) as green`, [size])
    expect(rows).toHaveLength((size + 1) * (size + 2) * (size + 3) / 6)
    expect(rows.filter(({ red, blue, green }) => red + blue + green === size)).toHaveLength((size + 1) * (size + 2) / 2)
    for (const { red, blue, green, result } of rows) expect(result).toEqual(rules(red, blue, green))
  })

  it.each([10, 11, 12, 13, 14, 15])('rozgrywa pięć rund dla %i uczestników, zachowuje tajność i księguje ranking raz', async (size) => {
    const game = await localTournament(db, size)
    accepted(await game.command('prepare', { module: 'minority' }))
    const revealMode = size % 2 === 0 ? 'after_game' : 'each_round'
    accepted(await game.configure({ rounds: 5, reveal: revealMode, negotiationSeconds: 30, votingSeconds: 15 }))
    accepted(await game.command('begin_game'))
    const expected = Array<number>(size).fill(0)
    for (let number = 1; number <= 5; number++) {
      accepted(await game.command('open_vote'))
      const current = activeGame(await game.engine())
      const round = roundId(current)
      expect(current.round?.number).toBe(number)
      const colors = game.players.map((_, index): BallotColor => {
        const shifted = (index + number) % size
        if (number === 2) return shifted === 0 ? 'red' : shifted === 1 ? 'green' : 'blue'
        if (number === 3) return 'green'
        if (shifted < number) return 'red'
        return number === 4 ? 'blue' : shifted < size - 5 ? 'blue' : 'green'
      })
      const results = await Promise.all(game.players.map((player, index) => game.vote(player, colors[index], current.id, round)))
      for (const result of results) expect(result).toEqual({ ok: true })
      expect(await game.vote(game.players[0], colors[0], current.id, round)).toEqual({ ok: true })
      expect(await game.vote(game.players[0], COLORS.find((color) => color !== colors[0]) ?? 'red', current.id, round)).toEqual({ error: 'already_voted' })
      const admin = activeGame(await game.engine())
      expect(admin.round?.submitted).toBe(size)
      expect(admin.readiness?.every(({ submitted }) => submitted)).toBe(true)
      expect(JSON.stringify(admin.readiness)).not.toContain('"color"')
      expect(activeGame(await game.engine(game.tv)).readiness).toEqual(admin.readiness)

      accepted(await game.command('close_vote'))
      expect(activeGame(await game.engine(game.players[0])).rounds).toHaveLength(number - 1)
      expect(activeGame(await game.engine()).rounds).toHaveLength(number - 1)
      accepted(await game.command('reveal'))

      const result = rules(...COLORS.map((color) => colors.filter((each) => each === color).length) as [number, number, number])
      colors.forEach((color, index) => { if (color === result.winner) expected[index] += result.pointsPerWinner })
      const published = activeGame(await game.engine(game.tv)).rounds.at(-1)
      expect(published?.result).toEqual(result)
      expect(published?.ballots).toBeNull()
      expect((await game.engine()).ranking.every(({ units }) => units === 0)).toBe(true)
      if (number < 5) accepted(await game.command('next'))
    }
    const state = await game.engine()
    const request = randomUUID()
    accepted(await game.command('finish_game', {}, request, state))
    expect(await game.command('finish_game', {}, request, state)).toEqual({ ok: true })
    expect(await game.command('finish_game')).toEqual({ error: 'invalid_phase' })

    const finished = await game.engine(game.tv)
    const settled = activeGame(finished)
    expect(settled.rounds.every((round) => round.ballots === null)).toBe(true)
    expect(settled.standings).toHaveLength(size)
    const rankedScores = [...expected].sort((left, right) => right - left)
    for (const player of settled.standings ?? []) {
      const score = expected[Number(player.name.split(' ').at(-1)) - 1]
      const first = rankedScores.indexOf(score) + 1
      const last = rankedScores.lastIndexOf(score) + 1
      expect(player).toMatchObject({ score, place: first, units: 1801800 * (2 * size - first - last) / (size - 1) })
      expect(finished.ranking.find(({ id }) => id === player.id)?.units).toBe(player.units)
    }
    accepted(await game.command('menu'))
    for (const actor of [game.admin, game.tv, game.players[0], game.players[1]]) {
      const history = accepted(await localRpc<GameSnapshot>(db, actor, 'game25_game_history', [game.id, settled.id]))
      expect(history.rounds).toEqual(settled.rounds)
      expect(history.standings).toEqual(settled.standings)
      expect(JSON.stringify(history)).not.toContain('"color"')
      expect((await game.engine(actor)).lastCompleted).toBeNull()
    }
    accepted(await game.command('show_ranking'))
    expect((await game.engine(game.tv)).showRanking).toBe(true)
    expect((await game.engine(game.players[0])).history?.[0].id).toBe(settled.id)
    accepted(await game.command('prepare', { module: 'minority' }))
    const replay = await game.engine()
    expect(replay.game?.id).not.toBe(settled.id)
    expect(replay.game?.rounds).toEqual([])
    expect(replay.ranking).toEqual(finished.ranking)
    accepted(await game.command('cancel', { reason: 'Koniec próby ponownego przygotowania' }))
    const historical = finished.ranking[0]
    accepted(await game.lobbyChange('withdraw', historical.id))
    accepted(await game.lobbyChange('open_registration'))
    const newcomer = await createLocalActor(db)
    accepted(await localRpc(db, newcomer, 'game25_player_submit', [game.roomCode, randomUUID(), 'join', 'Nowy']))
    expect((await game.engine()).ranking.find(({ id }) => id === historical.id)?.units).toBe(historical.units)
    expect((await game.engine()).ranking.find(({ name }) => name === 'Nowy')?.units).toBe(0)
    accepted(await game.lobbyChange('finish'))
  }, 20_000)

  it('chroni karty głosowania, odrzuca złą fazę i po zamknięciu z brakami pozwala wznowić głosowanie', async () => {
    const room = await localTournament(db, 12)
    const stranger = await createLocalActor(db)
    expect(await localRpc(db, stranger, 'game25_engine_snapshot', [room.id])).toEqual({ error: 'forbidden' })
    expect(await localRpc(db, room.tv, 'game25_engine_change', [room.id, null, 0, randomUUID(), 'prepare', { module: 'minority' }]))
      .toEqual({ error: 'forbidden' })
    accepted(await room.command('prepare', { module: 'minority' }))
    await expect(room.lobbyChange('finish')).rejects.toThrow('game_active')
    await expect(room.lobbyChange('open_registration')).rejects.toThrow('game_active')
    accepted(await room.command('begin_game'))
    expect(await room.configure({ rounds: 4, reveal: 'each_round', negotiationSeconds: 10, votingSeconds: 10 })).toEqual({ error: 'config_locked' })
    const game = activeGame(await room.engine())
    const round = roundId(game)
    expect(await room.vote(room.players[0], 'red', game.id, round)).toEqual({ error: 'invalid_phase' })
    accepted(await room.command('open_vote'))
    expect(await room.vote(room.admin, 'green', game.id, round)).toEqual({ error: 'forbidden' })
    expect(await room.vote(room.tv, 'green', game.id, round)).toEqual({ error: 'forbidden' })
    await expect(asLocalActor(db, room.admin, 'select color from game25_private.minority_votes')).rejects.toThrow('permission denied')
    const publication = await db.query<{ tablename: string }>("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")
    expect(publication.rows).toEqual([{ tablename: 'game25_updates' }])
    accepted(await room.vote(room.players[0], 'green', game.id, round))
    expect(await room.command('close_vote')).toEqual({ error: 'missing_votes' })
    accepted(await room.command('close_vote', { reason: 'Przerwa w połączeniu' }))
    expect(activeGame(await room.engine()).rounds).toEqual([])
    expect(await room.vote(room.players[1], 'red', game.id, round)).toEqual({ error: 'invalid_phase' })
    accepted(await room.command('reopen_vote'))
    expect(activeGame(await room.engine()).round?.submitted).toBe(1)
    accepted(await room.vote(room.players[1], 'blue', game.id, round))
    accepted(await room.vote(room.players[2], 'blue', game.id, round))
    accepted(await room.command('close_vote', { reason: 'Zamknięcie z trzema ważnymi głosami' }))
    accepted(await room.command('reveal'))
    const publicRound = activeGame(await room.engine(room.tv)).rounds[0]
    expect(publicRound.result).toEqual(rules(0, 2, 1))
    expect(publicRound.ballots).toBeNull()
    expect(await room.command('finish_game')).toEqual({ error: 'invalid_reason' })
    accepted(await room.command('finish_game', { reason: 'Koniec po pełnej rundzie' }))
    const winner = activeGame(await room.engine()).standings?.find(({ name }) => name === 'Gracz 1')
    expect(winner).toMatchObject({ place: 1, score: 1, units: 3603600 })
  })

  it('obsługuje rundę próbną, timer i pauzę oraz anuluje bez punktów', async () => {
    const room = await localTournament(db, 12)
    accepted(await room.command('prepare', { module: 'minority' }))
    accepted(await room.command('begin_trial'))
    accepted(await room.command('timer_start'))
    expect(activeGame(await room.engine()).timerEnd).not.toBeNull()
    accepted(await room.command('timer_stop'))
    const stopped = activeGame(await room.engine()).timerRemainingMs
    expect(activeGame(await room.engine()).timerEnd).toBeNull()
    accepted(await room.command('timer_extend', { seconds: 15 }))
    expect(activeGame(await room.engine()).timerRemainingMs).toBe(stopped + 15000)
    accepted(await room.command('timer_start'))
    accepted(await room.command('pause'))
    expect(activeGame(await room.engine()).timerEnd).toBeNull()
    expect(await room.command('open_vote')).toEqual({ error: 'game_paused' })
    accepted(await room.command('resume'))
    expect(activeGame(await room.engine()).timerEnd).not.toBeNull()
    accepted(await room.command('open_vote'))
    const game = activeGame(await room.engine())
    await db.query("update game25_private.game_instances set timer_end = now() - interval '1 second' where id = $1", [game.id])
    expect(activeGame(await room.engine()).phase).toBe('voting')
    accepted(await room.vote(room.players[0], 'green', game.id, roundId(game)))
    accepted(await room.vote(room.players[1], 'blue', game.id, roundId(game)))
    accepted(await room.vote(room.players[2], 'blue', game.id, roundId(game)))
    accepted(await room.command('close_vote', { reason: 'Test' }))
    accepted(await room.command('reveal'))
    expect(await room.command('finish_game')).toEqual({ error: 'invalid_phase' })
    accepted(await room.command('next'))
    expect(activeGame(await room.engine()).phase).toBe('rules')
    accepted(await room.command('begin_game'))
    accepted(await room.command('cancel', { reason: 'Koniec próby' }))
    expect((await room.engine()).ranking.every(({ units }) => units === 0)).toBe(true)
    accepted(await room.command('menu'))
    accepted(await room.command('prepare', { module: 'minority' }))
    accepted(await room.command('cancel', { reason: 'Koniec turnieju' }))
    accepted(await room.lobbyChange('finish'))
    const lobbyAudit = await db.query<{ action: string }>('select action from game25_private.lobby_events where tournament_id = $1 order by id', [room.id])
    expect(lobbyAudit.rows.map(({ action }) => action)).toEqual(['create', 'open_registration', 'start', 'close_registration', 'finish'])
    const gameAudit = await db.query<{ action: string }>('select action from game25_private.engine_events where tournament_id = $1 order by version', [room.id])
    expect(gameAudit.rows.filter(({ action }) => action === 'cancel')).toHaveLength(2)
  })

  it('nie dolicza wyników próby i dzieli miejsca w remisie powszechnym', async () => {
    const room = await localTournament(db, 12)
    accepted(await room.command('prepare', { module: 'minority' }))
    accepted(await room.command('begin_trial'))
    accepted(await room.command('open_vote'))
    const game = activeGame(await room.engine())
    accepted(await room.vote(room.players[0], 'green', game.id, roundId(game)))
    accepted(await room.vote(room.players[1], 'red', game.id, roundId(game)))
    accepted(await room.vote(room.players[2], 'red', game.id, roundId(game)))
    accepted(await room.command('close_vote', { reason: 'Próba' }))
    accepted(await room.command('reveal'))
    expect(activeGame(await room.engine()).rounds[0].result.winner).toBe('green')
    accepted(await room.command('next'))
    accepted(await room.command('begin_game'))
    accepted(await room.command('open_vote'))
    accepted(await room.command('close_vote', { reason: 'Brak głosów' }))
    accepted(await room.command('reveal'))
    accepted(await room.command('finish_game', { reason: 'Ostatnia runda' }))
    expect(activeGame(await room.engine()).standings?.every(({ units, place, score }) => units === 1801800 && place === 1 && score === 0)).toBe(true)
  })

  it('odblokowuje niepełny skład tylko z konfiguracji bazy testowej i chroni dzielenie przez zero', async () => {
    const room = await localTournament(db, 2)
    accepted(await room.command('prepare', { module: 'minority' }))
    expect(await room.command('begin_game')).toEqual({ error: 'too_few_players' })
    await db.exec('update game25_private.engine_settings set allow_small_games = true')
    try { accepted(await room.command('begin_game')) } finally {
      await db.exec('update game25_private.engine_settings set allow_small_games = false')
    }
    const { rows } = await db.query<{ zero: number; single: number }>('select game25_private.placement_units(0, 1, 1) as zero, game25_private.placement_units(1, 1, 1) as single')
    expect(rows).toEqual([{ zero: 0, single: 0 }])
  })
})

it('migracja zachowuje stary kod pokoju, kod odzyskiwania i ponowienie starego żądania', async () => {
  const legacy = await openLocalDb('20261203000300')
  try {
    const room = await localTournament(legacy, 0)
    accepted(await room.lobbyChange('open_registration'))
    const player = await createLocalActor(legacy)
    const replacement = await createLocalActor(legacy)
    const args = [room.roomCode, randomUUID(), 'join', 'Ada']
    const before = accepted(await localRpc<{ recoveryCode: string }>(legacy, player, 'game25_player_submit', args))
    expect(room.roomCode).toMatch(/^[0-9A-F]{8}$/)
    expect(before.recoveryCode).toMatch(/^[0-9a-f]{32}$/)

    await migrateLocalDb(legacy, '20261203000400')
    expect(await localRpc(legacy, player, 'game25_player_submit', args)).toEqual(before)
    const updated = accepted(await localRpc<{ recoveryCode: string }>(legacy, replacement, 'game25_player_submit', [
      room.roomCode, randomUUID(), 'recover', before.recoveryCode.toUpperCase(),
    ]))
    expect(updated.recoveryCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/)
    expect(await localRpc(legacy, player, 'game25_player_snapshot', [room.roomCode, false])).toEqual({ error: 'session_revoked' })
  } finally { await legacy.close() }
}, 20_000)
