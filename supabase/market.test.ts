import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { GameSnapshot } from '../src/domain/engine'
import { FRUITS, priceTicks } from '../src/domain/market'
import type { Fruit, MarketOptions } from '../src/domain/market'
import { accepted, createLocalActor, localRpc, openLocalDb } from './local-db'
import type { LocalActor } from './local-db'
import { localTournament } from './local-engine'

let db: PGlite
beforeAll(async () => { db = await openLocalDb() }, 20_000)
afterAll(async () => { await db?.close() })

const tick = () => db.query('select game25_private.run_automation()')
const active = (game: GameSnapshot | null) => {
  if (!game?.market) throw new Error('Brakuje projekcji Targu.')
  return { ...game, market: game.market }
}

async function setup(count = 14, trial = false, rounds = 1) {
  const room = await localTournament(db, count)
  await tick()
  accepted(await room.command('prepare', { module: 'market', mode: 'automatic' }))
  const config = active((await room.engine()).game).config
  expect(config).toMatchObject({ rounds: 5, rulesSeconds: 20, negotiationSeconds: 300, votingSeconds: 60, resultSeconds: 25,
    summarySeconds: 60, rewardSeconds: 60, awardSeconds: 15, standingsSeconds: 60 })
  accepted(await room.configure({ ...config, rounds }))
  accepted(await room.command(trial ? 'begin_trial' : 'begin_game'))
  const read = async (viewer?: LocalActor) => active((await room.engine(viewer)).game)
  const id = (await read()).id
  async function expire(late = false) {
    await db.query('update game25_private.game_instances set timer_end = now() - $2::interval where id = $1',
      [id, late ? '6 hours' : '1 millisecond'])
    await tick()
  }
  const action = (player: LocalActor, round: string | null, kind: string, options: MarketOptions) =>
    localRpc<{ ok: boolean }>(db, player, 'game25_market_decide', [room.id, id, round, kind, options])
  const prices = (fruits: readonly Fruit[], value: number) => Object.fromEntries(fruits.map((fruit) => [fruit, value]))
  const ledger = async () => (await db.query<{ count: number }>(
    'select count(*)::integer as count from game25_private.score_ledger where game_id = $1', [id],
  )).rows[0].count
  return { ...room, gameId: id, read, expire, action, prices, ledger }
}

for (const count of [10, 11, 12, 13, 14, 15]) {
  it(`losuje unikalne, zbalansowane pary dla ${count} graczy`, async () => {
    const room = await setup(count)
    const roster = (await room.read()).market.roster
    const sizes = FRUITS.map((fruit) => roster.filter(({ fruits }) => fruits.includes(fruit)).length)
    expect(new Set(roster.map(({ fruits }) => [...fruits].sort().join(','))).size).toBe(count)
    const base = Math.floor(2 * count / 6)
    const larger = 2 * count % 6
    expect(sizes.slice().sort()).toEqual([...Array(6 - larger).fill(base), ...Array(larger).fill(base + 1)])
    if (count === 14) {
      const low = FRUITS.filter((_, index) => sizes[index] === 4)
      const lowProducts = roster.map(({ fruits }) => fruits.filter((fruit) => low.includes(fruit)).length)
      expect(lowProducts.filter((number) => number === 1)).toHaveLength(8)
      expect(lowProducts.filter((number) => number === 0)).toHaveLength(6)
    }
    accepted(await room.command('cancel', { reason: 'Koniec weryfikacji przydziału' }))
  })
}

it('czeka po 00:00, chroni SEKRET, zamraża składy i rozlicza nagrodę wyłącznie raz', async () => {
  const room = await setup(14, false, 2)
  const [winner, ally, changer, secondChanger, ...rest] = room.players
  await room.expire()
  const negotiation = await room.read(changer)
  const from = negotiation.market.own!.fruits[0]
  const to = FRUITS.find((fruit) => !negotiation.market.own!.fruits.includes(fruit))!
  const second = (await room.read(secondChanger)).market.own!.fruits
  const secondTarget = FRUITS.find((fruit) => !second.includes(fruit) && fruit !== to)!
  const round = negotiation.round!.id
  await db.query("update game25_private.game_instances set timer_end = now() + interval '900 milliseconds' where id = $1", [room.gameId])
  const changes = await Promise.all([
    room.action(changer, round, 'change', { from, to }),
    room.action(changer, round, 'change', { from, to }),
    room.action(secondChanger, round, 'change', { from: second[0], to: secondTarget }),
  ])
  expect(changes).toEqual([{ ok: true }, { ok: true }, { ok: true }])
  expect((await room.read(room.tv)).market.changes).toHaveLength(2)
  await db.query("update game25_private.game_instances set timer_end = now() - interval '100 milliseconds' where id = $1", [room.gameId])
  expect(await room.action(winner, round, 'change', { from, to })).toEqual({ error: 'invalid_phase' })
  await tick()
  await room.expire(true)
  expect(await room.read(room.tv)).toMatchObject({ phase: 'voting', paused: false, round: { submitted: 0 } })
  const own = (await room.read(winner)).market.own!
  const secret = FRUITS.find((fruit) => !own.fruits.includes(fruit))!
  expect(await room.action(winner, round, 'prices', { prices: { [own.fruits[0]]: 1 }, secret })).toEqual({ error: 'invalid_prices' })
  expect(await room.action(winner, round, 'prices', { prices: room.prices(own.fruits, 51), secret })).toEqual({ error: 'invalid_prices' })
  expect(await room.action(changer, round, 'prices', {
    prices: room.prices((await room.read(changer)).market.own!.fruits, 50), secret,
  })).toEqual({ error: 'ability_used' })

  async function vote(player: LocalActor, currentRound: string, value: number, hidden: Fruit | null = null) {
    const fruits = (await room.read(player)).market.own!.fruits
    return room.action(player, currentRound, 'prices', { prices: room.prices(fruits, value), secret: hidden })
  }
  await Promise.all(room.players.slice(0, -1).map(async (player, index) =>
    accepted(await vote(player, round, index === 0 ? 49 : 50, index < 2 ? secret : null))))
  await room.expire(true)
  expect(await room.read(room.tv)).toMatchObject({ phase: 'voting', paused: false, round: { submitted: 13 } })
  expect((await room.read()).market.own).toBeNull()
  expect((await room.read(room.tv)).market).toMatchObject({ rounds: [], positions: null, own: null })
  expect(await vote(winner, round, 48, secret)).toEqual({ error: 'already_voted' })
  accepted(await vote(winner, round, 49, secret))
  const missing = rest.at(-1)!
  accepted(await vote(missing, round, 50))
  await Promise.all([tick(), tick()])
  const revealed = await room.read(room.tv)
  expect(revealed.market.rounds[0].markets.find(({ fruit }) => fruit === secret)).toEqual({ fruit: secret, secret: true })
  expect(revealed.market.positions).toBeNull()
  expect((await room.engine()).ranking.every(({ units }) => units === 0)).toBe(true)
  expect(await vote(winner, round, 49, secret)).toEqual({ error: 'invalid_phase' })

  await room.expire()
  const next = await room.read()
  const nextRound = next.round!.id
  expect(next.market.rounds).toHaveLength(1)
  expect((await room.read(winner)).market.rounds).toEqual([])
  await db.query("update game25_private.market_abilities set occurred_at = now() - interval '9 seconds' where game_id = $1 and kind = 'change'", [room.gameId])
  expect((await room.read(winner)).market.changes).toEqual([])
  expect((await room.read(room.tv)).market.changes).toHaveLength(2)
  const savedMarket = revealed.market.rounds[0].markets.find(({ fruit, offers }) => fruit === to && offers)
  expect(savedMarket?.offers?.some(({ name }) => name === 'Gracz 3') ?? (to === secret)).toBe(true)
  await room.expire()
  const untouched = rest[0]
  accepted(await vote(untouched, nextRound, 50, (await room.read(untouched)).market.own!.fruits[0]))
  await Promise.all(room.players.filter((player) => player !== untouched).map(async (player) =>
    accepted(await vote(player, nextRound, player === winner ? 49 : 50))))
  await tick()
  await room.expire()
  expect((await room.read()).phase).toBe('market_summary')
  const summary = await room.read(room.tv)
  const fullSecret = summary.market.rounds[0].markets.find(({ fruit }) => fruit === secret)
  expect(fullSecret?.offers).toBeDefined()
  expect(fullSecret?.authors).toHaveLength(2)
  const phone = (await room.read(winner)).market
  expect(phone.rounds.flatMap(({ markets }) => markets)).toHaveLength(2)
  expect(phone.rounds.flatMap(({ markets }) => markets).every(({ secret, offers }) => secret && offers?.length)).toBe(true)
  expect(phone.changes).toEqual([])
  expect(summary.market.positions?.[0]).toMatchObject({ name: 'Gracz 1', place: 1, standardUnits: 3603600, units: null })
  expect(await room.ledger()).toBe(0)
  await room.expire()
  const pending = await room.read(winner)
  const last = pending.market.positions!.at(-1)!
  expect(await room.command('skip_phase', { reason: 'Próba pominięcia nagrody' })).toEqual({ error: 'invalid_phase' })
  await room.expire(true)
  expect(await room.read(winner)).toMatchObject({ phase: 'reward', paused: false, market: { own: { canAward: true } } })
  expect(await room.action(ally, null, 'reward', { recipient: last.id })).toEqual({ error: 'not_eligible' })
  expect(await room.action(winner, null, 'reward', { recipient: pending.market.positions![0].id })).toEqual({ error: 'invalid_reward' })
  const newSession = await createLocalActor(db)
  const { recoveryCode } = accepted(await localRpc<{ recoveryCode: string }>(db, winner, 'game25_player_recovery_code', [room.id]))
  accepted(await localRpc(db, newSession, 'game25_player_submit', [room.roomCode, randomUUID(), 'recover', recoveryCode]))
  expect(await room.action(winner, null, 'reward', { recipient: last.id })).toEqual({ error: 'forbidden' })
  accepted(await room.action(newSession, null, 'reward', { recipient: last.id }))
  accepted(await room.action(newSession, null, 'reward', { recipient: last.id }))
  expect(await room.action(newSession, null, 'reward', { recipient: null })).toEqual({ error: 'already_voted' })
  expect((await room.read(room.tv)).market.rewardRecipient).toBeNull()
  expect(await room.ledger()).toBe(0)
  await Promise.all([tick(), tick()])
  expect(await room.ledger()).toBe(14)
  const final = await room.read(room.tv)
  expect(final).toMatchObject({ phase: 'completed', timerRemainingMs: 75_000 })
  expect(final.market.rewardRecipient).toBe(last.id)
  expect(final.market.positions?.at(-1)).toMatchObject({ id: last.id, score: last.score, place: last.place, units: 3603600 })
  expect(final.market.positions?.[0].units).toBe(3603600)
  await room.expire()
  expect((await room.engine()).game).toBeNull()
  expect((await room.engine(room.tv)).lastCompleted).toBeNull()
  accepted(await room.command('prepare', { module: 'dictator', mode: 'automatic' }))
  const nextGame = await room.engine(room.tv)
  expect(nextGame.lastCompleted).toBeNull()
  expect(nextGame.history).toContainEqual({ id: final.id, key: 'market', number: 1 })
  const previous = accepted(await localRpc<GameSnapshot>(db, room.tv, 'game25_game_history', [room.id, final.id]))
  expect(previous.market?.positions).toEqual(final.market.positions)
}, 25_000)

it('izoluje zdolność i zarobki próby oraz zamyka awaryjnie rynek bez dopisywania ofert', async () => {
  const room = await setup(12, true)
  const player = room.players[0]
  await room.expire()
  const trial = await room.read(player)
  const fruits = trial.market.own!.fruits
  const to = FRUITS.find((fruit) => !fruits.includes(fruit))!
  accepted(await room.action(player, trial.round!.id, 'change', { from: fruits[0], to }))
  await room.expire()
  accepted(await room.command('skip_phase', { reason: 'Zamknięcie próby bez ofert' }))
  expect((await room.read()).market.rounds[0].markets.every(({ offers }) => offers?.every(({ price, earned }) => price === null && earned === 0))).toBe(true)
  await room.expire()
  expect((await room.read(player)).market.own).toMatchObject({ fruits, ability: null, canChange: true })
  accepted(await room.command('cancel', { reason: 'Zakończono test próby' }))
  expect(await room.ledger()).toBe(0)
  expect((await room.engine()).completedModules).toEqual([])
})

it('rozlicza dokładne ułamki, zero i granice cen na niezależnych rynkach', async () => {
  expect(['0', '4.90', '5,00', '4.95', '', '5.10'].map(priceTicks)).toEqual([0, 49, 50, undefined, undefined, undefined])
  const room = await setup(15)
  await room.expire()
  await room.expire()
  const game = await room.read()
  const round = game.round!.id
  const marketPrices: Partial<Record<Fruit, number[]>> = { apple: [49, 49, 49, 50, 50], grape: [40, 40, 50, 50, 50],
    banana: [0, 50, 50, 50, 50], pineapple: [49, 50, 50, 50, 50] }
  const indices = new Map<Fruit, number>()
  for (const player of room.players) {
    const fruits = (await room.read(player)).market.own!.fruits
    const prices = Object.fromEntries(fruits.map((fruit) => {
      const index = indices.get(fruit) ?? 0
      indices.set(fruit, index + 1)
      return [fruit, marketPrices[fruit]?.at(index) ?? 50]
    }))
    accepted(await room.action(player, round, 'prices', { prices, secret: null }))
  }
  await tick()
  const results = (await room.read()).market.rounds[0].markets
  const earnings = (fruit: Fruit) => results.find((result) => result.fruit === fruit)?.offers?.filter(({ winner }) => winner).map(({ earned }) => earned)
  expect(earnings('apple')).toEqual(Array(3).fill(49 * 5 * 360360 / 3))
  expect(earnings('grape')).toEqual([36_036_000, 36_036_000])
  expect(earnings('banana')).toEqual([0])
  expect(earnings('pineapple')).toEqual([88_288_200])
  expect(earnings('watermelon')).toEqual(Array(5).fill(18_018_000))
  accepted(await room.command('cancel', { reason: 'Test dokładności' }))
})

it('obsługuje rynek bez sprzedawców, jednego sprzedawcę i brak oferty', async () => {
  const room = await setup(15)
  await room.expire()
  const round = (await room.read()).round!.id
  let appleSeller: LocalActor | undefined
  for (const player of room.players) {
    const { fruits } = (await room.read(player)).market.own!
    const shared = fruits.includes('banana') && fruits.includes('apple')
    if (shared) appleSeller = player
    const from = fruits.includes('banana') ? 'banana' : fruits.includes('apple') ? 'apple' : null
    if (from) {
      const to = FRUITS.find((fruit) => fruit !== 'apple' && fruit !== 'banana' && !fruits.includes(fruit))!
      accepted(await room.action(player, round, 'change', { from, to }))
    }
  }
  expect(appleSeller).toBeDefined()
  await room.expire()
  const fruits = (await room.read(appleSeller)).market.own!.fruits
  accepted(await room.action(appleSeller!, round, 'prices', { prices: room.prices(fruits, 50), secret: null }))
  accepted(await room.command('skip_phase', { reason: 'Awaryjne zamknięcie po jednej kompletnej decyzji' }))
  const roundResult = (await room.read()).market.rounds[0]
  expect(roundResult.markets.find(({ fruit }) => fruit === 'banana')).toMatchObject({ lowest: null, offers: [], value: 0 })
  expect(roundResult.markets.find(({ fruit }) => fruit === 'apple')).toMatchObject({
    lowest: 50, value: 50, offers: [{ price: 50, earned: 18_018_000, winner: true }],
  })
  expect(roundResult.markets.some(({ offers }) => offers?.some(({ price }) => price === null))).toBe(true)
  accepted(await room.command('cancel', { reason: 'Test skrajnych liczebności' }))
})

for (const outcome of ['unanimous', 'different', 'decline', 'all-winners'] as const) {
  it(`rozstrzyga remis na pierwszym miejscu i decyzje nagrody: ${outcome}`, async () => {
    const room = await setup(15)
    await room.expire()
    await room.expire()
    const round = (await room.read()).round!.id
    const winnerA = room.players[0]
    const pair = (await room.read(winnerA)).market.own!.fruits
    let winnerB: LocalActor | undefined
    for (const player of room.players) {
      const fruits = (await room.read(player)).market.own!.fruits
      if (!winnerB && fruits.every((fruit) => !pair.includes(fruit))) winnerB = player
    }
    for (const player of room.players) {
      const fruits = (await room.read(player)).market.own!.fruits
      const price = outcome !== 'all-winners' && (player === winnerA || player === winnerB) ? 48 : 50
      accepted(await room.action(player, round, 'prices', { prices: room.prices(fruits, price), secret: null }))
    }
    await tick()
    await room.expire()
    await room.expire()
    if (outcome !== 'all-winners') {
      const voting = await room.read(winnerA)
      const secondPlace = voting.market.positions!.find(({ place }) => place > 1)!
      const lastPlace = voting.market.positions!.at(-1)!
      expect(voting.market.positions?.filter(({ place }) => place === 1)).toHaveLength(2)
      const recipient = outcome === 'decline' ? null : secondPlace.id
      accepted(await room.action(winnerA, null, 'reward', { recipient }))
      await room.expire(true)
      expect(await room.ledger()).toBe(0)
      accepted(await room.action(winnerB!, null, 'reward', { recipient: outcome === 'different' ? lastPlace.id : recipient }))
      await tick()
      const result = await room.read()
      expect(result.market.rewardRecipient).toBe(outcome === 'unanimous' ? secondPlace.id : null)
      expect(result.market.positions?.find(({ id }) => id === secondPlace.id)).toMatchObject({
        place: secondPlace.place, units: outcome === 'unanimous' ? 3603600 : secondPlace.standardUnits,
      })
    }
    const settled = await room.read()
    expect(settled.phase).toBe('completed')
    expect(settled.market.positions?.filter(({ place }) => place === 1).every(({ units }) => units === 3603600)).toBe(true)
    expect(await room.ledger()).toBe(15)
    await room.expire()
    if (outcome === 'all-winners') {
      const { ranking } = await room.engine()
      accepted(await room.command('prepare', { module: 'market', mode: 'automatic' }))
      const replay = await room.engine()
      expect(replay.game).toMatchObject({ key: 'market', round: null, configLocked: false })
      expect(replay.game?.id).not.toBe(room.gameId)
      expect(replay.history).toEqual([{ id: room.gameId, key: 'market', number: 1 }])
      expect(replay.ranking).toEqual(ranking)
      expect(await room.ledger()).toBe(15)
    }
  })
}
