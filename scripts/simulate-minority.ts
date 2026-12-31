import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { COLORS } from '../src/domain/engine.ts'
import type { BallotColor, GameSnapshot } from '../src/domain/engine.ts'
import { accepted, openLocalDb } from '../supabase/local-db.ts'
import { localTournament } from '../supabase/local-engine.ts'

const scenarios = ['mixed', 'balanced', 'single', 'unanimous', 'random'] as const
type Scenario = typeof scenarios[number]

function ballotPlan(scenario: Scenario, size: number, round: number, random: () => number): BallotColor[] {
  if (scenario === 'mixed') {
    if (round === 1) return ballotPlan('single', size, round, random)
    if (round === 2) return ballotPlan('unanimous', size, round, random)
    if (round === 3) return Array.from({ length: size }, (_, index) => index === 0 ? 'red' : index === 1 ? 'green' : 'blue')
    return ballotPlan('random', size, round, random)
  }
  return Array.from({ length: size }, (_, index) => {
    switch (scenario) {
      case 'balanced': return COLORS[(index + round) % 3]
      case 'single': return index === round % size ? 'green' : 'blue'
      case 'unanimous': return COLORS[round % 3]
      case 'random': return COLORS[Math.floor(random() * 3)]
    }
  })
}

function randomGenerator(seed: number) {
  let state = seed
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
}

function currentRound(game: GameSnapshot | null) {
  if (!game?.round) throw new Error('Silnik nie zwrócił aktywnej rundy.')
  return { game: game.id, round: game.round.id }
}

async function main() {
  const { values } = parseArgs({ options: {
    players: { type: 'string', default: '14' }, scenario: { type: 'string', default: 'mixed' },
    seed: { type: 'string', default: '25' },
    trial: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
  } })
  if (values.help) {
    console.log('npm run simulate -- --players=14 --scenario=mixed --seed=25 --trial')
    console.log(`Gracze: 2–15. Scenariusze: ${scenarios.join(', ')}.`)
    return
  }

  const size = Number(values.players)
  const seed = Number(values.seed)
  const scenario = scenarios.find((value) => value === values.scenario)
  if (!Number.isInteger(size) || size < 2 || size > 15 || !scenario || !Number.isInteger(seed) || seed < 1 || seed > 4294967295) throw new Error('Nieprawidłowe opcje. Uruchom npm run simulate -- --help.')
  const selectedScenario: Scenario = scenario

  const db = await openLocalDb()
  try {
    if (size < 12) await db.exec('update game25_private.engine_settings set allow_small_games = true')
    const room = await localTournament(db, size)
    const random = randomGenerator(seed)
    const expected = Array<number>(size).fill(0)
    accepted(await room.command('prepare', { module: 'minority' }))
    accepted(await room.configure({ rounds: 5, reveal: 'after_game', negotiationSeconds: 120, votingSeconds: 45 }))

    async function play(number: number) {
      accepted(await room.command('open_vote'))
      const current = currentRound((await room.engine()).game)
      const ballots = ballotPlan(selectedScenario, size, number, random)
      const actions = await Promise.all(room.players.map((actor, index) => room.vote(actor, ballots[index], current.game, current.round)))
      actions.forEach(accepted)
      accepted(await room.command('close_vote'))
      accepted(await room.command('reveal'))

      const counts = COLORS.map((color) => ballots.filter((ballot) => ballot === color).length)
      const ordered = counts.filter((count) => count > 0).sort((a, b) => a - b)
      const smallest = ordered[0]
      const winner = ordered.length > 1 && smallest < ordered[1] ? COLORS[counts.indexOf(smallest)] : null
      const points = winner ? Math.max(1, Math.floor(size / 3) - smallest + 1) : 0
      const publicRound = (await room.engine(room.tv)).game?.rounds.at(-1)
      assert.deepEqual(publicRound?.result, {
        counts: { red: counts[0], blue: counts[1], green: counts[2] }, winner, validVotes: size, pointsPerWinner: points,
      })
      if (number > 0) ballots.forEach((ballot, index) => { if (ballot === winner) expected[index] += points })
      console.log(`${number === 0 ? 'Próba' : `Runda ${number}`} · ${counts.join(' / ')} · ${winner ?? 'brak zwycięzcy'} · ${points} pkt`)
    }

    console.log(`Mniejszość · ${size} graczy · ${scenario} · seed ${seed}`)
    if (values.trial) {
      accepted(await room.command('begin_trial'))
      await play(0)
      accepted(await room.command('next'))
    }
    accepted(await room.command('begin_game'))
    for (let number = 1; number <= 5; number++) {
      await play(number)
      if (number < 5) accepted(await room.command('next'))
    }
    accepted(await room.command('finish_game'))

    const final = await room.engine()
    const sorted = [...expected].sort((a, b) => b - a)
    assert.equal(final.ranking.length, size)
    assert.equal(final.game?.standings?.length, size)
    const scores = new Map(final.game?.standings?.map((row) => [row.id, row.score]))
    for (const row of final.ranking) {
      const index = Number(row.name.split(' ').at(-1)) - 1
      const score = expected[index]
      const place = sorted.indexOf(score) + 1
      const last = sorted.lastIndexOf(score) + 1
      assert.equal(scores.get(row.id), score)
      assert.equal(row.place, place)
      assert.equal(row.units, 1801800 * (2 * size - place - last) / (size - 1))
    }
    console.table(final.ranking.map(({ place, name, units, id }) => ({ miejsce: place, gracz: name,
      wynik: scores.get(id), ranking: (units / 360360).toFixed(1), jednostki: units })))
    console.log('Rozkłady głosów, wyniki rund i ranking zgodne z oczekiwaniami.')
  } finally { await db.close() }
}

try { await main() } catch (error) {
  console.error(error instanceof Error ? error.message : 'Błąd symulacji.')
  process.exitCode = 1
}
