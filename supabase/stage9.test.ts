import { expect, it } from 'vitest'
import type { GameModule, MinorityConfig } from '../src/domain/engine'
import { accepted, migrateLocalDb, openLocalDb } from './local-db'
import { localTournament } from './local-engine'

it('aktualizuje domyślne czasy nowych gier i zachowuje zegar wcześniej rozpoczętej gry', async () => {
  const db = await openLocalDb('20261203003400')
  try {
    const ongoing = await localTournament(db, 12)
    await db.query('select game25_private.run_automation()')
    accepted(await ongoing.command('prepare', { module: 'market', mode: 'automatic' }))
    accepted(await ongoing.command('begin_game'))
    const before = (await ongoing.engine()).game!
    expect(before.config.awardSeconds).toBeUndefined()
    await migrateLocalDb(db, '20261203003500')
    expect((await ongoing.engine()).game).toMatchObject({ config: before.config, timerEnd: before.timerEnd })
    expect((await ongoing.engine()).game?.config.awardSeconds).toBeUndefined()

    const defaults: Record<GameModule, Partial<MinorityConfig>> = {
      minority: { rulesSeconds: 20, votingSeconds: 180, resultSeconds: 15, standingsSeconds: 30 },
      market: { rulesSeconds: 20, negotiationSeconds: 300, votingSeconds: 60, resultSeconds: 25,
        summarySeconds: 60, standingsSeconds: 60, rewardSeconds: 60, awardSeconds: 15 },
      dictator: { rulesSeconds: 30, roleSeconds: 30, negotiationSeconds: 240, votingSeconds: 60, discardSeconds: 45,
        enactSeconds: 45, resultSeconds: 10, lawSeconds: 15, finalTalkSeconds: 240, finalVoteSeconds: 60 },
      race: { rounds: 6, rulesSeconds: 30, votingSeconds: 180, resultSeconds: 8 },
      mutiny: { rulesSeconds: 30, expeditionSeconds: 30, recruitSeconds: 180, crewsSeconds: 10, mutinySeconds: 120, resultSeconds: 20 },
    }
    const room = await localTournament(db, 12)
    for (const [module, expected] of Object.entries(defaults)) {
      accepted(await room.command('prepare', { module, mode: 'automatic' }))
      const { config } = (await room.engine()).game!
      expect(config).toMatchObject(expected)
      if (module === 'market') {
        expect(await room.configure({ ...config, standingsSeconds: 3600 })).toEqual({ error: 'invalid_config' })
        accepted(await room.configure({ ...config, awardSeconds: 21 }))
        expect((await room.engine()).game?.config.awardSeconds).toBe(21)
      }
      accepted(await room.command('cancel', { reason: 'Weryfikacja konfiguracji' }))
    }
  } finally { await db.close() }
}, 25_000)
