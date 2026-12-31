import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { DictatorRole } from '../src/domain/dictator'
import type { EngineOptions, GameSnapshot, Phase } from '../src/domain/engine'
import { accepted, createLocalActor, localRpc, migrateLocalDb, openLocalDb, asLocalActor } from './local-db'
import type { LocalActor } from './local-db'
import { localTournament } from './local-engine'

let db: PGlite
beforeAll(async () => { db = await openLocalDb() }, 20_000)
afterAll(async () => { await db?.close() })

const tick = () => db.query('select game25_private.run_automation()')

async function setup(count = 14, detective?: 'faction' | 'role', version = 2) {
  const room = await localTournament(db,count)
  await tick()
  accepted(await room.command('prepare',{ module: 'dictator', mode: 'automatic' }))
  const prepared = (await room.engine()).game!
  expect(prepared.rulesVersion).toBe(4)
  if (version < 4) await db.query('update game25_private.game_instances set rules_version=$2 where id=$1',[prepared.id,version])
  if (detective) accepted(await room.command('configure',{ detective }))
  accepted(await room.command('begin_game'))
  const game = (await room.engine()).game!
  const id = game.id
  async function expectPhase(phase: Phase) {
    const current = (await room.engine()).game
    expect(current?.phase).toBe(phase)
    return current!
  }
  async function expire(phase?: Phase) {
    await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[id])
    await tick()
    if (phase) await expectPhase(phase)
  }
  async function act(actor: LocalActor, kind: string, value: string, request = randomUUID()) {
    const state = (await room.engine()).game!
    return localRpc(db,actor,'game25_dictator_decide',[room.id,id,state.dictator!.turn,state.phase,request,kind,value])
  }
  const members = await db.query<{ participant_id: string; user_id: string; role: DictatorRole; seat: number }>(
    'select m.participant_id,m.role,m.seat,s.user_id from game25_private.dictator_members m join game25_private.player_sessions s on s.participant_id=m.participant_id where m.game_id=$1 order by m.seat',[id])
  const people = members.rows.map((member) => ({ ...member, actor: room.players.find((actor) => actor.id === member.user_id)! }))
  const role = (key: DictatorRole) => people.find((person) => person.role === key)!
  const actor = (participant: string) => people.find((person) => person.participant_id === participant)!.actor
  return { ...room,id,tournamentId:room.id,expectPhase,expire,act,people,role,actor }
}
type Room = Awaited<ReturnType<typeof setup>>

async function nominate(room: Room) {
  const game = await room.expectPhase('dict_nominate')
  const leader = room.actor(game.dictator!.leader!)
  const own = (await room.engine(leader)).game!.dictator!.own!
  accepted(await room.act(leader,'nominate',own.candidates[0]))
  await tick()
  return room.expectPhase('dict_vote')
}

for (const count of [10,11,12,13,14,15]) {
  it(`przydziela role i właściwą wiedzę dla ${count} uczestników`, async () => {
    const room = await setup(count)
    expect(room.people.filter(({ role }) => role === 'democrat')).toHaveLength(count - 7 - Number(count >= 14))
    expect(room.people.filter(({ role }) => role === 'politician')).toHaveLength(2)
    expect(room.people.filter(({ role }) => role === 'fascist')).toHaveLength(Number(count >= 14))
    expect((await room.engine(room.players[0])).game!.dictator!.own).toBeNull()
    await room.expire('dict_roles')
    for (const { role,actor } of room.people) {
      const own = (await room.engine(actor)).game!.dictator!.own!
      expect(own.role).toBe(role)
      expect(own.known).toHaveLength(role === 'politician' || role === 'fascist' ? 2 + Number(count >= 14) : 0)
    }
    expect((await room.engine()).game?.config.detective).toBe('role')
    for (const viewer of [room.admin,room.tv]) {
      const publicView = (await room.engine(viewer)).game!.dictator!
      expect(publicView).toMatchObject({ own:null,roles:null,identity:null,history:null,abilities:null })
    }
    await expect(asLocalActor(db,room.players[0],'select deck from game25_private.dictator_state')).rejects.toThrow('permission denied')
    accepted(await room.command('cancel',{reason:'Koniec próby ról'}))
  })
}

it('rozlicza remis 7:7, ochronę, spóźnioną ochronę, karty oraz dwa odrzucenia bez podwójnego pobrania', async () => {
  const room = await setup(14,'faction')
  const police = room.people.filter(({ role }) => role === 'politician')
  await room.expire('dict_roles')
  await room.expire('negotiation')
  const negotiation = (await room.engine()).game!
  const leader = room.actor(negotiation.dictator!.leader!)
  const target = room.people.find(({ role,participant_id }) => role === 'maverick' && participant_id !== negotiation.dictator!.leader)
    ?? room.people.find(({ role,participant_id }) => role === 'democrat' && participant_id !== negotiation.dictator!.leader)!
  const guard = room.role('doctor')
  const agent = room.role('agent')
  const protectedTarget = room.role('dictator')
  const before = (await room.engine()).version
  const request = randomUUID()
  accepted(await room.act(guard.actor,'ability',protectedTarget.participant_id,request))
  accepted(await room.act(guard.actor,'ability',protectedTarget.participant_id,request))
  accepted(await room.act(police[0].actor,'ability',protectedTarget.participant_id))
  expect(await room.act(police[1].actor,'ability',protectedTarget.participant_id)).toEqual({error:'ability_used'})
  accepted(await room.act(police[1].actor,'ability',target.participant_id))
  accepted(await room.act(agent.actor,'ability',protectedTarget.participant_id))
  const penalty = room.people.find(({ role }) => role === 'democrat')!
  accepted(await room.act(agent.actor,'ability',penalty.participant_id))
  expect(await room.act(agent.actor,'ability',penalty.participant_id)).toEqual({error:'ability_used'})
  accepted(await room.act(room.role('detective').actor,'ability',protectedTarget.participant_id))
  expect((await room.engine(room.role('detective').actor)).game!.dictator!.own!.actions[0].result).toBe('democrat')
  expect((await room.engine()).version).toBe(before)
  expect((await room.engine(room.tv)).game!.dictator!.roster.find(({id}) => id === target.participant_id)!.convicted).toBe(false)
  const due = await db.query<{seconds:number}>("select extract(epoch from reveal_due-occurred_at)::int seconds from game25_private.dictator_abilities where game_id=$1 and reveal_due is not null",[room.id])
  expect(due.rows[0].seconds).toBeGreaterThanOrEqual(45)
  expect(due.rows[0].seconds).toBeLessThanOrEqual(90)
  expect(await room.act(leader,'plan',target.participant_id)).toEqual({error:'nomination_rejected'})
  const shifted = (await room.engine()).game!
  expect(Date.parse(shifted.timerEnd!) - Date.parse(negotiation.timerEnd!)).toBe(60_000)
  expect(shifted.dictator!.events.at(-1)).toMatchObject({kind:'nomination_rejected',target:target.participant_id})
  expect(await room.act(leader,'plan',target.participant_id)).toEqual({error:'invalid_target'})
  expect((await room.engine()).game!.timerEnd).toBe(shifted.timerEnd)
  await room.expire('dict_nominate')
  const voting = await nominate(room)
  const deputy = room.actor(voting.dictator!.deputy!)
  for (const [i,player] of room.players.entries()) {
    if (i===13) break
    accepted(await room.act(player,'vote',i<7 ? 'yes' : 'no'))
  }
  await room.expire('dict_vote')
  accepted(await room.act(room.players[13],'vote','no'))
  await tick()
  const counted = await room.expectPhase('dict_result')
  expect(counted.dictator!.government).toEqual({yes:7,no:7,approved:true})
  await room.expire('dict_discard')
  expect((await room.engine(leader)).game!.dictator!.own!.hand).toHaveLength(3)
  expect((await room.engine(deputy)).game!.dictator!.own!.hand).toEqual([])
  expect((await room.engine(room.tv)).game!.dictator!.history).toBeNull()
  const transfer = await createLocalActor(db)
  const { recoveryCode } = accepted(await localRpc<{recoveryCode:string}>(db,leader,'game25_player_recovery_code',[room.tournamentId]))
  accepted(await localRpc(db,transfer,'game25_player_submit',[room.roomCode,randomUUID(),'recover',recoveryCode]))
  expect(await room.act(leader,'discard','1')).toEqual({error:'forbidden'})
  const discard = randomUUID()
  accepted(await room.act(transfer,'discard','1',discard))
  accepted(await room.act(transfer,'discard','1',discard))
  await tick()
  await room.expectPhase('dict_enact')
  const hand = (await room.engine(deputy)).game!.dictator!.own!.hand
  expect(hand).toHaveLength(2)
  accepted(await room.act(deputy,'enact',String(hand[0].index)))
  await tick()
  await room.expectPhase('dict_law')
  await room.expire('negotiation')
  expect((await room.engine()).game!.dictator!.failed).toBe(0)
  accepted(await room.act(guard.actor.id === leader.id ? transfer : guard.actor,'ability',protectedTarget.participant_id))
  for (let attempt=0;attempt<2;attempt++) {
    await room.expire('dict_nominate')
    const game = (await room.engine()).game!
    const candidate = room.actor(game.dictator!.leader!)
    const active = candidate.id === leader.id ? transfer : candidate
    const options = (await room.engine(active)).game!.dictator!.own!.candidates
    expect(options).not.toContain(voting.dictator!.leader)
    expect(options).not.toContain(voting.dictator!.deputy)
    accepted(await room.act(active,'nominate',options[0]))
    await tick()
    for (const player of room.players) accepted(await room.act(player.id===leader.id ? transfer : player,'vote','no'))
    await tick()
    await room.expectPhase('dict_result')
    await room.expire(attempt===0 ? 'negotiation' : 'dict_law')
  }
  const after = await room.expectPhase('dict_law')
  expect(after.dictator!.laws.at(-1)).toMatchObject({number:2,random:true})
  expect(after.dictator!.failed).toBe(0)
  const cursor = await db.query<{drawn:number}>('select drawn from game25_private.dictator_state where game_id=$1',[room.id])
  expect(cursor.rows[0].drawn).toBe(4)
  accepted(await room.command('cancel',{reason:'Koniec próby kart'}))
})


for (const outcome of ['laws','plurality','tie'] as const) {
  it(`rozgrywa pięć ustaw, finał ${outcome}, ujawnienie po kolei i księgę ze znakiem`, async () => {
    const room = await setup(14,'role')
    const variant = outcome === 'laws' ? 'democrat' : 'fascist'
    await db.query(`update game25_private.dictator_state set deck = case when $2 = 'democrat' then
      array['democrat','fascist','fascist','democrat','fascist','fascist','democrat','fascist','fascist','democrat','fascist','fascist','democrat','fascist','fascist']
      || array_fill('democrat'::text,array[5]) || array_fill('fascist'::text,array[10])
      else array_fill('fascist'::text,array[20]) || array_fill('democrat'::text,array[10]) end where game_id=$1`,[room.id,variant])
    await room.expire('dict_roles')
    await room.expire('negotiation')
    const mad = room.role('maverick')
    const doctor = room.role('doctor')
    const agent = room.role('agent')
    const dictator = room.role('dictator')
    const detective = room.role('detective')
    const police = room.people.filter(({role})=> role === 'politician')
    await room.act(agent.actor,'ability',mad.participant_id).then(accepted)
    await room.act(doctor.actor,'ability',mad.participant_id).then(accepted)
    await room.act(detective.actor,'ability',dictator.participant_id).then(accepted)
    expect((await room.engine(detective.actor)).game!.dictator!.own!.actions[0].result).toBe('democrat')
    const liveGame = await room.expectPhase('negotiation')
    const secondTarget = room.people.find(({participant_id,role}) => role==='democrat' && participant_id !== liveGame.dictator!.leader)!
    if (police[0].participant_id === liveGame.dictator!.leader) police.reverse()
    await room.act(police[0].actor,'ability',liveGame.dictator!.leader!).then(accepted)
    // An incumbent continues. A privately convicted candidate causes immediate public correction.
    expect((await room.engine()).game!.dictator!.leader).toBe(liveGame.dictator!.leader)
    await room.act(room.actor(liveGame.dictator!.leader!),'plan',secondTarget.participant_id).then(accepted)
    await room.act(police[1].actor,'ability',secondTarget.participant_id).then(accepted)
    expect((await room.engine(room.tv)).game!.dictator!.deputy).toBeNull()
    await db.query("update game25_private.dictator_abilities set reveal_due=now()-interval '1 second' where game_id=$1 and revealed_at is null and reveal_due is not null",[room.id])
    await tick()
    const expectedScandals = liveGame.dictator!.leader === mad.participant_id ? 1 : 2
    expect((await room.engine(room.tv)).game!.dictator!.events.filter(({kind})=>kind==='scandal')).toHaveLength(expectedScandals)

    for (let number=1;number<=5;number++) {
      await room.expire('dict_nominate')
      const voting = await nominate(room)
      for (const player of room.players) accepted(await room.act(player,'vote','yes'))
      await tick()
      await room.expectPhase('dict_result')
      await room.expire('dict_discard')
      accepted(await room.act(room.actor(voting.dictator!.leader!),'discard','3'))
      await tick()
      await room.expectPhase('dict_enact')
      accepted(await room.act(room.actor(voting.dictator!.deputy!),'enact','1'))
      await tick()
      const law = await room.expectPhase('dict_law')
      expect(law.dictator!.laws.at(-1)).toMatchObject({number,law:variant})
      await room.expire(number < 5 ? 'negotiation' : outcome === 'laws' ? 'dict_winner' : 'dict_final_talk')
    }
    if (outcome !== 'laws') {
      await room.expire('dict_final_vote')
      const democrats = room.people.filter(({role}) => ['democrat','doctor','detective'].includes(role))
      const names = [police[0].participant_id,police[1].participant_id,mad.participant_id]
      for (const [i,person] of democrats.entries()) accepted(await room.act(person.actor,'identify',
        i < (outcome==='plurality' ? 3 : 4) ? dictator.participant_id :
          outcome==='tie' ? names[0] : names[(i-3)%3]))
      for (const person of room.people.filter((person)=>!democrats.includes(person))) {
        accepted(await room.act(person.actor,'identify',outcome==='tie' && person.role==='agent' ? dictator.participant_id : names[0]))
      }
      await tick()
    }
    const winner = await room.expectPhase('dict_winner')
    expect(winner.dictator!.winner).toBe(outcome === 'tie' ? 'fascist' : 'democrat')
    expect(winner.dictator!.identity).toBeNull()
    expect(winner.dictator!.roles).toBeNull()
    expect(winner.dictator!.finalCounts?.[dictator.participant_id]).toBe(outcome==='laws' ? undefined : outcome==='plurality' ? 3 : 4)
    if (outcome !== 'laws') {
      expect(Object.values(winner.dictator!.finalCounts!).reduce((total,count)=>total+count,0)).toBe(8)
    }
    await room.expire('dict_identity')
    expect((await room.engine(room.tv)).game!.dictator!.identity).toBe(dictator.participant_id)
    await room.expire('dict_reveal_roles')
    expect((await room.engine(room.tv)).game!.dictator!.roles).toHaveLength(14)
    await room.expire('dict_history')
    const history = (await room.engine(room.tv)).game!.dictator!.history!
    expect(history).toHaveLength(5)
    expect(history[0].attempts[0]).toMatchObject({cards:expect.any(Array),discarded:3,enacted:1,yes:14,no:0})
    expect(JSON.stringify(history)).not.toContain('ballots')
    for (let index=0;index<4;index++) await room.expire('dict_history')
    await room.expire('dict_abilities')
    expect((await room.engine(room.tv)).game!.dictator!.abilities).toEqual(expect.arrayContaining([
      expect.objectContaining({kind:'agent',points:-1,maverick:true}),expect.objectContaining({kind:'doctor',late:true}),
    ]))
    await room.expire('dict_scoring')
    const scoring = (await room.engine(room.tv)).game!.dictator!.scores!
    expect(scoring.find(({id})=>id===mad.participant_id)?.score).toBe(6)
    const agentScore = outcome==='tie' ? -1 : 0
    const agentStanding = scoring.find(({id})=>id===agent.participant_id)!
    expect(agentStanding.score).toBe(agentScore)
    expect(scoring.find(({id})=>id===dictator.participant_id)?.score).toBe(outcome==='tie' ? 4 : 0)
    expect((await room.engine()).completedModules).toEqual([])
    await room.expire('completed')
    await Promise.all([tick(),tick()])
    const ledger = await db.query<{n:number}>('select count(*)::int as n from game25_private.score_ledger where game_id=$1',[room.id])
    expect(ledger.rows[0].n).toBe(14)
    expect((await room.engine()).completedModules).toEqual(['dictator'])
    expect((await room.engine()).ranking.find(({id})=>id===agent.participant_id)?.units).toBe(agentStanding.units)
    await room.expire()
    expect((await room.engine()).game).toBeNull()
  })
}


it('odrzuca wymuszanie roli w zwykłym pokoju, a pominięty Lider nie liczy się jako przegrana',async ()=>{
  const room=await setup()
  expect(await room.command('configure',{forcedRole:'agent'})).toEqual({error:'config_locked'})
  const regular=await localTournament(db,14)
  accepted(await regular.command('prepare',{module:'dictator',mode:'automatic'}))
  expect(await regular.command('configure',{forcedRole:'agent'})).toEqual({error:'test_only'})
  expect(await regular.command('fast_profile')).toEqual({error:'test_only'})
  accepted(await regular.command('cancel',{reason:'Koniec zwykłej próby konfiguracji'}))
  await room.expire('dict_roles')
  await room.expire('negotiation')
  await room.expire('dict_nominate')
  const former=(await room.engine()).game!.dictator!.leader
  expect(await room.command('skip_leader')).toEqual({error:'invalid_reason'})
  accepted(await room.command('skip_leader',{reason:'Lider nie wrócił do gry'}))
  const next=await room.expectPhase('negotiation')
  expect(next.dictator!.failed).toBe(0)
  expect(next.dictator!.leader).not.toBe(former)
  await room.expire('dict_nominate')
  await nominate(room)
  accepted(await room.command('skip_phase',{reason:'Brak wszystkich głosów'}))
  const rejected=await room.expectPhase('dict_result')
  expect(rejected.dictator!.government).toEqual({yes:0,no:0,approved:false})
  accepted(await room.command('cancel',{reason:'Koniec próby awaryjnej'}))
})

it('utrzymuje zawieszone skazanie po zmianie rundy i pozwala zaatakowanemu Zastępcy dokończyć ustawę',async ()=>{
  const room=await setup()
  await room.expire('dict_roles')
  await room.expire('negotiation')
  await room.expire('dict_nominate')
  const voting=await nominate(room)
  const deputy=voting.dictator!.deputy!
  const police=room.people.find(({participant_id,role})=>participant_id!==deputy && role==='politician')!
  const doctor=room.role('doctor')
  accepted(await room.act(doctor.actor,'ability',doctor.participant_id))
  const target=deputy===doctor.participant_id ? voting.dictator!.leader! : deputy
  const attacker=police.participant_id===target ? room.people.find(({role,participant_id})=>role==='politician'&&participant_id!==target)! : police
  accepted(await room.act(attacker.actor,'ability',target))
  await Promise.all(room.players.map(async player=>accepted(await room.act(player,'vote','yes'))))
  await tick()
  await room.expectPhase('dict_result')
  await room.expire('dict_discard')
  accepted(await room.act(room.actor(voting.dictator!.leader!),'discard','1'))
  await tick()
  await room.expectPhase('dict_enact')
  accepted(await room.act(room.actor(deputy),'enact','2'))
  await tick()
  await room.expectPhase('dict_law')
  // Move the deadline across a round boundary while retaining the booked scandal.
  await room.expire('negotiation')
  await db.query("update game25_private.dictator_abilities set reveal_due=now()-interval '1 second' where game_id=$1 and reveal_due is not null",[room.id])
  await tick()
  expect((await room.engine(room.tv)).game!.dictator!.roster.find(({id})=>id===target)?.convicted).toBe(true)
  expect((await room.engine(room.tv)).game!.round?.number).toBe(2)
  accepted(await room.command('cancel',{reason:'Koniec próby skazania'}))
})


it('sumuje trafienia, błędy i bonus za wygraną Demokratów oraz blokuje punkty od ochrony', async () => {
  const room = await setup()
  expect((await room.engine()).game).toMatchObject({rulesVersion:2,config:{detective:'role'}})
  await room.expire('dict_roles')
  await room.expire('negotiation')
  const agent = room.role('agent')
  const detective = room.role('detective')
  const doctor = room.role('doctor')
  const dictator = room.role('dictator')
  const fascist = room.role('fascist')
  const politicians = room.people.filter(({role})=>role==='politician')
  accepted(await room.act(detective.actor,'ability',doctor.participant_id))
  expect((await room.engine(detective.actor)).game!.dictator!.own!.actions[0].result).toBe('doctor')
  accepted(await room.act(doctor.actor,'ability',fascist.participant_id))
  for (const target of [fascist,dictator,...politicians]) {
    accepted(await room.act(agent.actor,'ability',target.participant_id))
  }
  expect((await room.engine(agent.actor)).game!.dictator).toMatchObject({scores:null,abilities:null})
  const points = await db.query<{points:number}>('select points from game25_private.dictator_abilities where game_id=$1 and actor=$2 order by id',
    [room.id,agent.participant_id])
  expect(points.rows.map((row)=>row.points)).toEqual([0,-1,2,2])
  const score = () => db.query<{score:number}>('select score::int from game25_private.dict_scores($1) where participant_id=$2',[room.id,agent.participant_id])
  await db.query("update game25_private.dictator_state set winner='democrat' where game_id=$1",[room.id])
  expect((await score()).rows[0].score).toBe(4)
  await db.query("update game25_private.dictator_state set winner='fascist' where game_id=$1",[room.id])
  expect((await score()).rows[0].score).toBe(3)
  await db.query('update game25_private.dictator_state set winner=null where game_id=$1',[room.id])
  accepted(await room.command('cancel',{reason:'Koniec próby punktów'}))
})

it('dodaje punkt Agentowi bez ataków tylko po zwycięstwie Demokratów', async () => {
  const room = await setup()
  const agent = room.role('agent')
  const score = () => db.query<{score:number}>('select score::int from game25_private.dict_scores($1) where participant_id=$2',[room.id,agent.participant_id])
  await db.query("update game25_private.dictator_state set winner='democrat' where game_id=$1",[room.id])
  expect((await score()).rows[0].score).toBe(1)
  await db.query("update game25_private.dictator_state set winner='fascist' where game_id=$1",[room.id])
  expect((await score()).rows[0].score).toBe(0)
  await db.query('update game25_private.dictator_state set winner=null where game_id=$1',[room.id])
  accepted(await room.command('cancel',{reason:'Koniec próby bonusu'}))
})

it('po migracji zachowuje rozliczony wynik, historię ataku i ranking gry w wersji 1', async () => {
  const oldDb = await openLocalDb('20261203002500')
  try {
    const room = await localTournament(oldDb,14)
    await oldDb.query('select game25_private.run_automation()')
    accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
    accepted(await room.command('begin_game'))
    const game = (await room.engine()).game!
    expect(game).toMatchObject({rulesVersion:1,config:{detective:'faction'}})
    for (let step=0;step<2;step++) {
      await oldDb.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
      await oldDb.query('select game25_private.run_automation()')
    }
    const agent = (await oldDb.query<{participant_id:string;user_id:string}>(
      "select m.participant_id,s.user_id from game25_private.dictator_members m join game25_private.player_sessions s using (participant_id) where m.game_id=$1 and m.role='agent'",
      [game.id])).rows[0]
    const target = (await oldDb.query<{participant_id:string}>(
      "select participant_id from game25_private.dictator_members where game_id=$1 and role='dictator'",[game.id])).rows[0]
    accepted(await localRpc(oldDb,room.players.find(({id})=>id===agent.user_id)!,'game25_dictator_decide',
      [room.id,game.id,1,'negotiation',randomUUID(),'ability',target.participant_id]))
    await oldDb.query("update game25_private.dictator_state set winner='democrat' where game_id=$1",[game.id])
    await oldDb.query('select game25_private.dict_post_scores($1)',[game.id])
    await oldDb.query("update game25_private.game_instances set phase='completed',timer_end=null where id=$1",[game.id])
    await oldDb.query('update game25_private.tournaments set current_game_id=null where id=$1',[room.id])
    const before = await room.engine(room.tv)
    expect(before.lastCompleted?.dictator?.scores?.find(({id})=>id===agent.participant_id)?.score).toBe(-2)
    expect(before.lastCompleted?.dictator?.abilities?.[0].points).toBe(-2)
    await migrateLocalDb(oldDb,'20261203002700')
    const after = await room.engine(room.tv)
    expect(after.ranking).toEqual(before.ranking)
    expect(after.lastCompleted).toBeNull()
    const history = accepted(await localRpc<GameSnapshot>(oldDb, room.tv, 'game25_game_history', [room.id,game.id]))
    expect(history).toEqual(before.lastCompleted)
  } finally { await oldDb.close() }
}, 20_000)

function governmentVoters(room: Room, game: Awaited<ReturnType<Room['expectPhase']>>) {
  return room.people.filter(({ participant_id }) => ![game.dictator!.leader,game.dictator!.deputy].includes(participant_id))
}

async function nominateDuringNegotiation(room: Room, avoid: string[] = []) {
  const phase = (await room.engine()).game!
  const leader = room.actor(phase.dictator!.leader!)
  const candidate = (await room.engine(leader)).game!.dictator!.own!.candidates.find((id)=>!avoid.includes(id))!
  accepted(await room.act(leader,'nominate',candidate))
  return room.expectPhase('dict_vote')
}

for (const count of [10,11,12,13,14,15]) {
  it(`w wersji 3 odlicza ${count - 2} głosujących i rozlicza wymagany próg dla ${count} osób`, async () => {
    const room = await setup(count,undefined,3)
    await room.expire('dict_roles')
    await room.expire('negotiation')
    const original = (await room.engine()).game!
    if (count === 13) {
      await room.expire('dict_nominate')
      await tick()
      const waiting = await room.expectPhase('dict_nominate')
      expect(waiting.dictator).toMatchObject({leader:original.dictator!.leader,deputy:null})
      expect(Date.parse(waiting.timerEnd!)).toBeLessThan(Date.now())
    } else {
      expect(Date.parse(original.timerEnd!)).toBeGreaterThan(Date.now())
    }
    const game = await nominateDuringNegotiation(room)
    expect(game.round).toMatchObject({eligible:count-2,submitted:0})
    for (const id of [game.dictator!.leader!,game.dictator!.deputy!]) {
      expect(game.readiness?.some((entry)=>entry.id===id)).toBe(false)
      expect(await room.act(room.actor(id),'vote','yes')).toEqual({error:'not_eligible'})
      expect((await room.engine(room.actor(id))).game!.dictator!.own!.canDecide).toBe(false)
    }
    const voters = governmentVoters(room,game)
    const threshold = Math.ceil(voters.length / 2)
    for (const [index,{actor}] of voters.slice(0,-1).entries()) {
      accepted(await room.act(actor,'vote',index<threshold ? 'yes' : 'no'))
    }
    await room.expire('dict_vote')
    accepted(await room.act(voters.at(-1)!.actor,'vote','no'))
    await tick()
    expect((await room.expectPhase('dict_result')).dictator!.government).toEqual({approved:true,yes:threshold,no:voters.length-threshold})
    const publicGame = (await room.engine(room.tv)).game!.dictator!
    expect(publicGame.history).toBeNull()
    expect(publicGame.publicHistory).toHaveLength(1)
    expect(publicGame.publicHistory?.[0].attempts[0]).toMatchObject({approved:true,yes:threshold})
    expect(publicGame.publicHistory?.[0].attempts[0]).not.toHaveProperty('cards')
    accepted(await room.command('cancel',{reason:'Koniec próby progu głosowania'}))
  })
}

it('skazanie w oczekiwaniu na nominację cofa do negocjacji, dodaje raz 60 sekund i nie zmienia Lidera', async () => {
  const room = await setup(14,undefined,3)
  await room.expire('dict_roles')
  await room.expire('negotiation')
  await room.expire('dict_nominate')
  const waiting = await room.expectPhase('dict_nominate')
  const leader = room.actor(waiting.dictator!.leader!)
  const policeman = room.role('politician')
  const target = room.people.find(({participant_id})=>![policeman.participant_id,waiting.dictator!.leader].includes(participant_id))!
  accepted(await room.act(policeman.actor,'ability',target.participant_id))
  expect((await room.engine(room.tv)).game!.dictator!.roster.find(({id})=>id===target.participant_id)?.convicted).toBe(false)
  expect(await room.act(leader,'nominate',target.participant_id)).toEqual({error:'nomination_rejected'})
  const returned = await room.expectPhase('negotiation')
  expect(returned.dictator).toMatchObject({leader:waiting.dictator!.leader,turn:waiting.dictator!.turn,failed:0,deputy:null})
  expect(Date.parse(returned.timerEnd!) - Date.now()).toBeGreaterThan(58_000)
  expect(await room.act(leader,'nominate',target.participant_id)).toEqual({error:'invalid_target'})
  expect((await room.expectPhase('negotiation')).timerEnd).toBe(returned.timerEnd)
  const vote = await nominateDuringNegotiation(room)
  expect(governmentVoters(room,vote).some(({participant_id})=>participant_id===target.participant_id)).toBe(true)
  accepted(await room.act(target.actor,'vote','yes'))
  const scandals = vote.dictator!.events.filter(({kind})=>kind==='scandal' || kind==='nomination_rejected')
  expect(scandals.map(({kind})=>kind)).toEqual(['scandal','nomination_rejected'])
  accepted(await room.command('cancel',{reason:'Koniec próby nominacji'}))
})

it('odtwarza prywatny wynik Detektywa po przejęciu sesji i utrzymuje maskowanie Dyktatora',async () => {
  const room = await setup(14,undefined,3)
  await room.expire('dict_roles')
  await room.expire('negotiation')
  const detective = room.role('detective')
  const dictator = room.role('dictator')
  const request = randomUUID()
  accepted(await room.act(detective.actor,'ability',dictator.participant_id,request))
  accepted(await room.act(detective.actor,'ability',dictator.participant_id,request))
  for (const viewer of [room.tv,room.admin,dictator.actor]) {
    const snapshot = (await room.engine(viewer)).game!.dictator!
    expect(snapshot.own?.actions ?? []).toEqual([])
    expect(snapshot.abilities).toBeNull()
    expect(snapshot.history).toBeNull()
  }
  const { recoveryCode } = accepted(await localRpc<{recoveryCode:string}>(db,detective.actor,'game25_player_recovery_code',[room.tournamentId]))
  const recovered = await createLocalActor(db)
  accepted(await localRpc(db,recovered,'game25_player_submit',[room.roomCode,randomUUID(),'recover',recoveryCode]))
  expect((await room.engine(recovered)).game!.dictator!.own!.actions).toEqual([
    {round:1,target:dictator.participant_id,result:'democrat'},
  ])
  expect(await room.act(detective.actor,'ability',room.people[0].participant_id)).toEqual({error:'forbidden'})
  accepted(await room.command('cancel',{reason:'Koniec próby odzyskania śledztwa'}))
})

it('pomija dwóch kolejnych skazanych przy zawinięciu kolejki i rozlicza dwie porażki jako losową ustawę', async () => {
  const room = await setup(14,undefined,3)
  await room.expire('dict_roles')
  await room.expire('negotiation')
  const bySeat = room.people
  // Force the cursor to the end and place two unannounced convictions at the start of the queue.
  const firstTwo = bySeat.slice(0,2)
  await db.query('update game25_private.dictator_state set seat=$2 where game_id=$1',[room.id,bySeat.length])
  for (const [index,member] of firstTwo.entries()) {
    const attacker = bySeat.filter(({role})=>role==='politician')[index]
    await db.query(`insert into game25_private.dictator_abilities(game_id,round,actor,target,kind,occurred_at,reveal_due)
      values($1,1,$2,$3,'politician',now(),now()+interval '60 seconds')`,[room.id,attacker.participant_id,member.participant_id])
  }
  expect((await room.engine(room.tv)).game!.dictator!.roster.every(({convicted})=>!convicted)).toBe(true)
  const firstVote = await nominateDuringNegotiation(room,firstTwo.map(({participant_id})=>participant_id))
  // The already serving incumbent can finish this attempt, including if convicted.
  expect(firstVote.dictator!.leader).toBe(bySeat[0].participant_id)
  for (const voter of governmentVoters(room,firstVote)) accepted(await room.act(voter.actor,'vote','no'))
  await tick()
  await room.expectPhase('dict_result')
  await room.expire('negotiation')
  const second = await room.expectPhase('negotiation')
  expect(second.dictator?.leader).toBe(bySeat[2].participant_id)
  expect(second.dictator?.roster.slice(0,2).every(({convicted})=>convicted)).toBe(true)
  const next = await nominateDuringNegotiation(room)
  for (const voter of governmentVoters(room,next)) accepted(await room.act(voter.actor,'vote','no'))
  await tick()
  await room.expire('dict_law')
  const law = (await room.engine(room.tv)).game!.dictator!
  expect(law.laws).toMatchObject([{random:true}])
  expect(law.publicHistory?.[0].attempts.map(({approved})=>approved)).toEqual([false,false])
  expect(law.roster.filter(({convicted})=>convicted)).toHaveLength(2)
  expect(law.events.filter(({kind})=>kind==='scandal')).toHaveLength(2)
  accepted(await room.command('cancel',{reason:'Koniec próby kolejki'}))
})

it('odrzuca ustawę Zastępcy, zamyka punktację przed podsumowaniem i kończy je raz wyłącznie na żądanie administratora', async () => {
  const room = await setup(15,undefined,3)
  await room.expire('dict_roles')
  await room.expire('negotiation')
  const deck = [...Array(5).fill(['fascist','fascist','democrat']).flat(),...Array(10).fill('fascist'),...Array(5).fill('democrat')]
  await db.query('update game25_private.dictator_state set deck=$2 where game_id=$1',[room.id,deck])
  for (let round=1;round<=5;round++) {
    const voting = await nominateDuringNegotiation(room)
    for (const voter of governmentVoters(room,voting)) accepted(await room.act(voter.actor,'vote','yes'))
    await tick()
    await room.expectPhase('dict_result')
    await room.expire('dict_discard')
    accepted(await room.act(room.actor(voting.dictator!.leader!),'discard','1'))
    await tick()
    await room.expectPhase('dict_enact')
    const deputy = room.actor(voting.dictator!.deputy!)
    expect(await room.act(deputy,'enact','2')).toEqual({error:'invalid_phase'})
    expect(await room.act(deputy,'discard_deputy','1')).toEqual({error:'invalid_vote'})
    accepted(await room.act(deputy,'discard_deputy','2'))
    await tick()
    expect((await room.expectPhase('dict_law')).dictator!.laws.at(-1)).toMatchObject({law:'democrat',number:round})
    await room.expire(round===5 ? 'dict_winner' : 'negotiation')
  }
  const scores = () => db.query<{n:number}>('select count(*)::int as n from game25_private.score_ledger where game_id=$1',[room.id])
  expect((await scores()).rows[0].n).toBe(15)
  expect((await room.engine(room.tv)).game?.dictator?.roles).toBeNull()
  expect((await room.engine()).ranking.every(({units})=>units===0)).toBe(true)
  await room.expire('dict_identity')
  await room.expire('dict_summary')
  await db.query("update game25_private.dictator_state set phase_at=now()-interval '5 minutes' where game_id=$1",[room.id])
  await tick()
  const summary = await room.expectPhase('dict_summary')
  expect(summary.timerEnd).toBeNull()
  expect(summary.dictator?.history).toHaveLength(5)
  expect(summary.dictator!.history?.[0].attempts[0]).toMatchObject({discarded:1,deputyDiscarded:2,enacted:3})
  expect(summary.dictator?.roles).toHaveLength(15)
  expect(await room.command('skip_phase',{reason:'Sprawdzenie blokady podsumowania'})).toEqual({error:'invalid_phase'})
  expect(await localRpc(db,room.players[0],'game25_engine_change',
    [room.tournamentId,room.id,(await room.engine()).version,randomUUID(),'finish_dictator_summary',{}])).toEqual({error:'forbidden'})
  accepted(await room.command('finish_dictator_summary'))
  expect(await room.command('finish_dictator_summary')).toEqual({error:'invalid_phase'})
  await room.expectPhase('completed')
  expect((await scores()).rows[0].n).toBe(15)
  await room.expire()
  expect((await room.engine()).game).toBeNull()
  const {ranking}=await room.engine()
  expect(ranking.some(({units})=>units>0)).toBe(true)
  accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
  const replay=await room.engine()
  expect(replay.game).toMatchObject({key:'dictator',round:null,configLocked:false,rulesVersion:4})
  expect(replay.game?.id).not.toBe(room.id)
  expect(replay.history).toEqual([{id:room.id,key:'dictator',number:1}])
  expect(replay.ranking).toEqual(ranking)
})

for (const forcedRole of ['', 'democrat', 'detective', 'doctor', 'fascist', 'politician', 'dictator', 'agent', 'maverick'] as const) {
  it(`ustawienia testera zapisują rolę ${forcedRole || 'losową'} i pierwsze miejsce w pokoju z 13 botami`, async () => {
    const room = await localTournament(db,1,{test:true})
    const person = (await room.lobby()).participants.find(({isBot})=>!isBot)!
    await tick()
    accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
    accepted(await room.command('configure',{forcedRole,leaderPosition:1}))
    const game = (await room.engine()).game!
    expect(game.config.testerId).toBe(person.id)
    expect((await room.engine(room.tv)).game?.config).not.toHaveProperty('testerId')
    accepted(await room.command('begin_game'))
    const assigned = (await db.query<{role:string; seat:number; participant_id:string}>(
      'select role,seat,participant_id from game25_private.dictator_members where game_id=$1 order by seat',[game.id])).rows
    expect(assigned.map(({role})=>role).sort()).toEqual(
      ['democrat','democrat','democrat','democrat','democrat','democrat','detective','doctor','fascist','politician','politician','dictator','agent','maverick'].sort())
    expect(assigned[0].participant_id).toBe(person.id)
    if (forcedRole) expect(assigned[0].role).toBe(forcedRole)
    accepted(await room.command('skip_phase'))
    accepted(await room.command('skip_phase'))
    const current = (await room.engine(room.players[0])).game!
    expect(current.dictator!.leader).toBe(person.id)
    expect(current.dictator!.own!.role).toBe(assigned[0].role)
    expect(current.config).not.toHaveProperty('testerId')
    expect((await room.engine()).game?.config).not.toHaveProperty('forcedRole')
    expect(await room.command('configure',{testerId:person.id,forcedRole:'dictator'})).toEqual({error:'config_locked'})
    accepted(await room.command('cancel',{reason:'Koniec próby ustawień testera'}))
  })
}

it('wymusza rolę drugiego zarejestrowanego uczestnika i zachowuje względną kolejność pozostałych', async () => {
  const room = await localTournament(db,2,{test:true})
  const [first,second] = (await room.lobby()).participants.filter(({isBot})=>!isBot).sort((a,b)=>a.name.localeCompare(b.name))
  const previous = (await db.query<{id:string}>(`insert into game25_private.game_instances
    (tournament_id,module_code,rules_version,config,phase) values($1,'minority',1,'{}','completed') returning id`,[room.id])).rows[0].id
  // Distinct scores make the original seat of every participant deterministic.
  const participants = [first,second,...(await room.lobby()).participants.filter(({isBot})=>isBot)]
  for (const [index,member] of participants.entries()) {
    await db.query('insert into game25_private.game_roster values($1,$2,$3)',[previous,room.id,member.id])
    await db.query('insert into game25_private.score_ledger(game_id,participant_id,score,place,units) values($1,$2,0,$3,$4)',
      [previous,member.id,index+1,15-index])
  }
  expect((await room.engine()).ranking.slice(0,2).map(({id})=>id)).toEqual([first.id,second.id])
  await tick()
  accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
  expect(await room.command('configure',{forcedRole:'detective'})).toEqual({error:'dict_choose_tester'})
  expect(await room.command('configure',{testerId:participants[2].id,forcedRole:'detective'})).toEqual({error:'dict_invalid_tester'})
  expect(await room.command('configure',{testerId:randomUUID(),leaderPosition:2})).toEqual({error:'dict_invalid_tester'})
  expect(await room.command('configure',{testerId:second.id,leaderPosition:16})).toEqual({error:'dict_invalid_position'})
  accepted(await room.command('configure',{testerId:second.id,forcedRole:'detective',leaderPosition:7}))
  accepted(await room.command('fast_profile'))
  accepted(await room.command('begin_game'))
  const original = (await room.engine()).game!
  expect(original.dictator?.roster.slice(0,7).map(({id})=>id)).toEqual([first.id,...participants.slice(2,7).map(({id})=>id),second.id])
  accepted(await room.command('skip_phase'))
  expect((await room.engine(room.players[1])).game?.dictator?.own?.role).toBe('detective')
  expect((await room.engine(room.players[0])).game?.dictator?.own?.role).not.toBe('detective')
  expect((await room.engine(room.tv)).game?.dictator).toMatchObject({own:null,roles:null,history:null,abilities:null})
  accepted(await room.command('cancel',{reason:'Koniec próby jawnego wyboru testera'}))
})

it('blokuje zwykłego Faszystę przy 13 osobach i wymuszanie testowe w zwykłym pokoju', async () => {
  const room = await localTournament(db,1,{test:true,start:false})
  const bot = (await room.lobby()).participants.find(({isBot})=>isBot)!
  accepted(await localRpc(db,room.admin,'game25_test_change',[room.id,randomUUID(),'remove',{participant:bot.id}]))
  accepted(await room.lobbyChange('start'))
  await tick()
  accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
  expect(await room.command('configure',{forcedRole:'fascist'})).toEqual({error:'dict_role_unavailable'})
  accepted(await room.command('cancel',{reason:'Koniec próby małego składu'}))

  const regular = await localTournament(db,14)
  const person = (await regular.lobby()).participants[0]
  accepted(await regular.command('prepare',{module:'dictator',mode:'automatic'}))
  const options: EngineOptions[] = [{testerId:person.id},{forcedRole:'doctor'},{leaderPosition:1}]
  for (const config of options) {
    expect(await regular.command('configure',config)).toEqual({error:'test_only'})
  }
  accepted(await regular.command('begin_game'))
  expect(await regular.command('skip_phase')).toEqual({error:'invalid_reason'})
  accepted(await regular.command('skip_phase',{reason:'Próba zwykłego sterowania'}))
  accepted(await regular.command('cancel',{reason:'Koniec próby zwykłego pokoju'}))
})

for (const module of ['minority','market','dictator'] as const) {
  it(`pozwala pominąć czas ${module} w pokoju testowym i wymaga powodu dla awaryjnej decyzji`, async () => {
    const room = await localTournament(db,1,{test:true})
    await tick()
    accepted(await room.command('prepare',{module,mode:'automatic'}))
    accepted(await room.command('begin_game'))
    const original = await room.engine()
    const request = randomUUID()
    accepted(await room.command('skip_phase',{},request,original))
    accepted(await room.command('skip_phase',{},request,original))
    let state = await room.engine()
    expect(state.game?.phase).toBe(module==='dictator' ? 'dict_roles' : module === 'minority' ? 'voting' : 'negotiation')
    const reasons = (await db.query<{reason:string}>("select reason from game25_private.engine_events where action='skip_phase' and tournament_id=$1",[room.id])).rows
    expect(reasons).toEqual([{reason:'Test rozgrywki'}])
    if (module !== 'minority') accepted(await room.command('skip_phase'))
    if (module === 'dictator') {
      accepted(await room.command('skip_phase'))
      state = await room.engine()
      expect(state.game?.phase).toBe('dict_nominate')
      expect(await room.command('skip_phase',{reason:'Próba pominięcia nominacji'})).toEqual({error:'invalid_phase'})
    } else {
      state = await room.engine()
      expect(state.game?.phase).toBe('voting')
      expect(await room.command('skip_phase')).toEqual({error:'invalid_reason'})
    }
    accepted(await room.command('cancel',{reason:'Koniec próby faz testowych'}))
  })
}

it('Agent wersji 4 zużywa jeden atak również po ochronie i odzyskuje go dopiero w nowej rundzie',async()=>{
  const room=await setup(14,undefined,4)
  await room.expire('dict_roles')
  await room.expire('negotiation')
  const agent=room.role('agent'), doctor=room.role('doctor'), target=room.role('dictator')
  accepted(await room.act(doctor.actor,'ability',target.participant_id))
  const request=randomUUID()
  accepted(await room.act(agent.actor,'ability',target.participant_id,request))
  accepted(await room.act(agent.actor,'ability',target.participant_id,request))
  expect((await room.engine(agent.actor)).game?.dictator?.own).toMatchObject({abilityAvailable:false,actions:[{result:null}]})
  expect(await room.act(agent.actor,'ability',doctor.participant_id)).toEqual({error:'ability_used'})
  const recovery=accepted(await localRpc<{recoveryCode:string}>(db,agent.actor,'game25_player_recovery_code',[room.tournamentId]))
  const restored=await createLocalActor(db)
  accepted(await localRpc(db,restored,'game25_player_submit',[room.roomCode,randomUUID(),'recover',recovery.recoveryCode]))
  expect(await room.act(restored,'ability',doctor.participant_id)).toEqual({error:'ability_used'})
  agent.actor=restored
  const first=await nominateDuringNegotiation(room)
  accepted(await room.command('skip_phase',{reason:'Rząd bez ważnych głosów'}))
  expect((await room.expectPhase('dict_result')).dictator?.government?.approved).toBe(false)
  await room.expire('negotiation')
  expect(await room.act(restored,'ability',doctor.participant_id)).toEqual({error:'ability_used'})
  const second=await nominateDuringNegotiation(room)
  expect(second.dictator?.leader).not.toBe(first.dictator?.leader)
  for(const entry of governmentVoters(room,second)) accepted(await room.act(entry.participant_id===agent.participant_id?restored:entry.actor,'vote','yes'))
  await tick()
  await room.expire('dict_discard')
  const actor=(id:string)=>id===agent.participant_id?restored:room.actor(id)
  accepted(await room.act(actor(second.dictator!.leader!),'discard','1'))
  await tick()
  accepted(await room.act(actor(second.dictator!.deputy!),'discard_deputy','2'))
  await tick()
  await room.expire('negotiation')
  expect((await room.engine(restored)).game?.dictator?.own?.abilityAvailable).toBe(true)
  expect(await room.act(restored,'ability',target.participant_id)).toEqual({error:'ability_used'})
  accepted(await room.act(restored,'ability',doctor.participant_id))
  const points=await db.query<{points:number}>('select points from game25_private.dictator_abilities where game_id=$1 and actor=$2 order by id',[room.id,agent.participant_id])
  expect(points.rows.map(({points})=>points)).toEqual([0,-1])
  accepted(await room.command('cancel',{reason:'Koniec próby zdolności'}))
})

for (const outcome of ['win','tie','wrong','empty'] as const) {
  it(`finał wersji 4 publikuje wyłącznie ważny zbiorczy wynik po zamknięciu: ${outcome}`,async()=>{
    const room=await setup(14,undefined,4)
    await room.expire('dict_roles')
    await room.expire('negotiation')
    const game=await room.expectPhase('negotiation')
    await db.query("update game25_private.game_instances set phase='dict_final_vote' where id=$1",[room.id])
    const dictator=room.role('dictator')
    const democrat=room.people.filter(({role})=>role==='democrat')
    if(outcome!=='empty') {
      accepted(await room.act(democrat[0].actor,'identify',outcome==='wrong'?democrat[2].participant_id:dictator.participant_id))
      if(outcome==='tie') accepted(await room.act(democrat[1].actor,'identify',democrat[2].participant_id))
    }
    accepted(await room.act(room.role('agent').actor,'identify',dictator.participant_id))
    expect((await room.engine(room.tv)).game?.dictator).toMatchObject({identity:null,roles:null,finalCounts:null,turn:game.dictator?.turn})
    accepted(await room.command('skip_phase',{reason:'Kontrolowane zamknięcie finału'}))
    const result=(await room.engine(room.tv)).game?.dictator
    expect(result).toMatchObject({identity:dictator.participant_id,winner:outcome==='win'?'democrat':'fascist',roles:null,abilities:null})
    const expected=outcome==='empty' ? {} : outcome==='tie'
      ? {[dictator.participant_id]:1,[democrat[2].participant_id]:1}
      : {[outcome==='wrong'?democrat[2].participant_id:dictator.participant_id]:1}
    expect(result?.finalCounts).toEqual(expected)
  })
}
