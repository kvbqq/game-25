import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import type { EngineAction, EngineOptions, EngineSnapshot } from '../src/domain/engine.ts'
import { FRUITS, formatMoney, formatPrice, fruitLabels } from '../src/domain/market.ts'
import type { AdminLobbySnapshot } from '../src/domain/tournament.ts'
import { accepted, createLocalActor, localRpc, openLocalDb } from '../supabase/local-db.ts'

const { values } = parseArgs({ options: {
  players: { type: 'string', default: '14' }, seed: { type: 'string', default: '25' },
  scenario: { type: 'string', default: 'mixed' }, ability: { type: 'string', default: 'secret' },
  trial: { type: 'boolean', default: false }, decline: { type: 'boolean', default: false },
} })
const count = Number(values.players)
const seed = Number(values.seed)
const mixed = values.scenario === 'mixed'
if (!Number.isInteger(count) || count < 12 || count > 15 || !Number.isSafeInteger(seed)
  || !['mixed', 'high'].includes(values.scenario) || !['secret', 'change', 'none'].includes(values.ability)) {
  throw new Error('Dostępne opcje: --players=12..15 --seed=25 --scenario=mixed|high --ability=secret|change|none --trial --decline')
}

const db = await openLocalDb()
try {
  const admin = await createLocalActor(db, 'admin')
  const human = await createLocalActor(db)
  const { id } = accepted(await localRpc<{ id: string }>(db, admin, 'game25_test_create', [randomUUID()]))
  const lobby = () => localRpc<AdminLobbySnapshot>(db, admin, 'game25_admin_snapshot', [id]).then(accepted)
  accepted(await localRpc(db, human, 'game25_player_submit', [(await lobby()).roomCode, randomUUID(), 'join', 'Gracz']))
  if (count < 14) {
    const bots = (await lobby()).participants.filter(({ isBot }) => isBot)
    for (const bot of bots.slice(count - 1)) {
      accepted(await localRpc(db, admin, 'game25_test_change', [id, randomUUID(), 'remove', { participant: bot.id }]))
    }
  } else if (count > 14) {
    accepted(await localRpc(db, admin, 'game25_test_change', [id, randomUUID(), 'fill', { count }]))
  }
  accepted(await localRpc(db, admin, 'game25_admin_change', [id, randomUUID(), 'start', (await lobby()).version, null, null]))
  const tick = () => db.query('select game25_private.run_automation()')
  const state = () => localRpc<EngineSnapshot>(db, human, 'game25_engine_snapshot', [id]).then(accepted)
  async function command(action: EngineAction, options: EngineOptions = {}) {
    const { game, version } = await state()
    accepted(await localRpc(db, admin, 'game25_engine_change', [id, game?.id ?? null, version, randomUUID(), action, options]))
  }
  await tick()
  await command('prepare', { module: 'market' })
  await command('configure', { ...(await state()).game!.config, botMode: mixed ? 'mixed' : 'high' })
  await db.query('select setseed($1)', [(seed % 10000) / 10000])
  await command(values.trial ? 'begin_trial' : 'begin_game')
  const gameId = (await state()).game!.id
  async function expire() {
    await db.query("update game25_private.game_instances set timer_end = now() - interval '1 millisecond' where id = $1", [gameId])
    await tick()
  }
  async function runBots() {
    // The test clock advances locally. The same worker and decision RPCs run on Supabase.
    const { game } = await state()
    await db.query("update game25_private.engine_events set created_at = now() - interval '6 seconds' where game_id = $1 and phase = $2 and round_no is not distinct from $3", [
      gameId, game?.phase, game?.round?.number ?? null,
    ])
    await tick()
  }
  const decide = (round: string | null, kind: string, options: object) =>
    localRpc(db, human, 'game25_market_decide', [id, gameId, round, kind, options]).then(accepted)

  await expire()
  for (let round = values.trial ? 0 : 1; round <= 5; round++) {
    await runBots()
    const game = (await state()).game!
    const products = game.market!.own!.fruits
    const unusedFruit = FRUITS.find((fruit) => !products.includes(fruit))!
    if (round === 2 && values.ability === 'change') {
      await decide(game.round!.id, 'change', { from: products[0], to: unusedFruit })
    }
    await expire()
    const ballot = (await state()).game!
    const prices = Object.fromEntries(ballot.market!.own!.fruits.map((fruit, index) => [
      fruit, mixed ? 12 + Math.abs((seed + round * 7 + index * 19) % 37) : 49,
    ]))
    await decide(ballot.round!.id, 'prices', { prices, secret: round === 2 && values.ability === 'secret' ? unusedFruit : null })
    await runBots()
    if ((await state()).game?.phase !== 'revealed') throw new Error(`Runda ${round} nie została rozliczona.`)
    await expire()
  }
  await expire()
  const reward = (await state()).game!
  if (reward.phase === 'reward') {
    if (reward.market?.own?.canAward) {
      await decide(null, 'reward', { recipient: values.decline ? null : reward.market.positions!.at(-1)!.id })
    }
    await runBots()
  }
  const final = accepted(await localRpc<EngineSnapshot>(db, admin, 'game25_engine_snapshot', [id])).game!
  if (final.phase !== 'completed') throw new Error('Targ nie zakończył rozliczania.')
  const market = final.market!
  const names = new Map(market.roster.map(({ id: participant, name }) => [participant, name]))
  console.log(`Targ · ${count} graczy · ${values.scenario} · seed ${seed}`)
  for (const round of market.rounds) {
    console.log(`${round.number === 0 ? 'Próba' : `Runda ${round.number}`} · ${round.markets.map((result) =>
      `${fruitLabels[result.fruit]} ${result.lowest == null ? 'bez ofert' : formatPrice(result.lowest)}${result.secret ? ' (SEKRET)' : ''}`).join(' / ')}`)
  }
  for (const change of market.changes) console.log(`ZMIANA, runda ${change.round}: ${change.name} · ${fruitLabels[change.from]} → ${fruitLabels[change.to]}`)
  console.table(market.positions!.map(({ name, place, score, standardUnits, units }) => ({
    miejsce: place, gracz: name, zarobki: formatMoney(score),
    standard: (standardUnits / 360360).toFixed(2), punkty: ((units ?? 0) / 360360).toFixed(2),
  })))
  console.log(market.rewardRecipient ? `Nagroda: ${names.get(market.rewardRecipient)}` : 'Nagroda: brak')
  await expire()
  if ((await state()).game) throw new Error('Brakuje powrotu do lobby.')
} finally {
  await db.close()
}
