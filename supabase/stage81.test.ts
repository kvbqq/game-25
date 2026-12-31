import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { accepted, createLocalActor, localRpc, migrateLocalDb, openLocalDb } from './local-db'
import { localTournament } from './local-engine'

it('aktualizacja zachowuje wersję i czas istniejących instancji oraz stan zakończonych turniejów', async () => {
  const db = await openLocalDb('20261203003300')
  try {
    const ongoing = await localTournament(db, 12)
    await db.query('select game25_private.run_automation()')
    accepted(await ongoing.command('prepare', { module: 'minority', mode: 'automatic' }))
    accepted(await ongoing.command('begin_game'))
    const before = (await ongoing.engine()).game!
    const old = await localTournament(db, 0)
    accepted(await old.lobbyChange('finish'))

    await migrateLocalDb(db, '20261203003400')
    const after = await ongoing.engine()
    expect(after.game).toMatchObject({ rulesVersion: 1, config: before.config, timerEnd: before.timerEnd })
    expect((await old.engine()).finale).toBeNull()
    await db.query("update game25_private.game_instances set timer_end = now() - interval '1 second' where id = $1", [before.id])
    await db.query('select game25_private.run_automation()')
    expect((await ongoing.engine()).game?.phase).toBe('negotiation')
  } finally { await db.close() }
}, 25_000)

it('początek i pominięcie finału są trwałe, ograniczone do właściciela i nie zmieniają rankingu', async () => {
  const db = await openLocalDb()
  try {
    const room = await localTournament(db, 12)
    const other = await createLocalActor(db, 'admin')
    const skip = (actor = room.admin) => localRpc(db, actor, 'game25_finale_skip', [room.id])
    expect(await skip()).toEqual({ error: 'invalid_phase' })
    const version = (await room.lobby()).version
    const request = randomUUID()
    const finish = () => localRpc(db, room.admin, 'game25_admin_change', [room.id, request, 'finish', version, null, null])
    accepted(await finish())
    const finished = await room.engine(room.tv)
    expect(finished.finale).toMatchObject({ startedAt: expect.any(String), skippedAt: null })
    accepted(await finish())
    expect((await room.engine()).finale).toEqual(finished.finale)
    expect(await skip(other)).toEqual({ error: 'forbidden' })
    expect(await skip(room.tv)).toEqual({ error: 'forbidden' })
    accepted(await skip())
    const skipped = await room.engine(room.tv)
    accepted(await skip())
    expect(skipped.finale).toMatchObject({ startedAt: finished.finale?.startedAt, skippedAt: expect.any(String) })
    expect((await room.engine()).finale).toEqual(skipped.finale)
    expect((await room.engine()).ranking).toEqual(finished.ranking)
    expect(skipped.version).toBe(finished.version + 1)
  } finally { await db.close() }
}, 25_000)
