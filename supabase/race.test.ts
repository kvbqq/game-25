import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { accepted, asLocalActor, createLocalActor, localRpc, migrateLocalDb, openLocalDb } from './local-db'
import type { LocalActor } from './local-db'
import { localTournament } from './local-engine'
import { RACE_POINT_UNIT } from '../src/domain/race'
import type { Phase } from '../src/domain/engine'

let db:PGlite
beforeAll(async()=>{ db=await openLocalDb() },20_000)
afterAll(async()=>{ await db?.close() })
const tick = () => db.query('select game25_private.run_automation()')

async function setup(count=14,bots=false) {
  const room = await localTournament(db,bots ? 1 : count,{test:bots})
  await tick()
  accepted(await room.command('prepare',{module:'race',mode:'automatic'}))
  expect(await room.command('begin_trial')).toEqual({error:'invalid_phase'})
  accepted(await room.command('begin_game'))
  const id = (await room.engine()).game!.id
  const people = (await room.lobby()).participants
  const ids = Array.from({length:count},(_,i)=>people.find(({name})=>name===`Gracz ${i+1}`)?.id ?? '')
  const phase = async (target:Phase) => expect((await room.engine()).game?.phase).toBe(target)
  async function expire(target?:Phase) {
    await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[id])
    await tick()
    if (target) await phase(target)
  }
  async function move(actor:LocalActor,card:number,direction:number,target:string,req=randomUUID(),round?:string) {
    round ??= (await room.engine()).game?.round?.id
    return localRpc(db,actor,'game25_race_move',[room.id,id,round,req,card,direction,target])
  }
  return {...room,gameId:id,ids,move,phase,expire}
}
const tables = [
  [0,1,3,6,10,10,6,3,1,0],
  [0,1,2,4,7,10,7,4,2,1,0],
  [0,1,2,4,7,10,10,7,4,2,1,0],
  [0,1,2,3,5,7,10,7,5,3,2,1,0],
  [0,1,2,3,5,7,10,10,7,5,3,2,1,0],
  [0,1,2,3,4,5,7,10,7,5,4,3,2,1,0],
]

for (const points of tables) {
  it(`przydział, środek i dokładna punktacja dla ${points.length} uczestników`,async()=>{
    const room=await setup(points.length)
    const members=(await db.query<{participant_id:string;ally:string}>(
      'select participant_id,ally from game25_private.race_members where game_id=$1',[room.gameId])).rows
    const mapping = new Map(members.map(({participant_id,ally})=>[participant_id,ally]))
    expect(mapping.size).toBe(points.length)
    expect(new Set(mapping.values()).size).toBe(points.length)
    for (const [id,ally] of mapping) {
      expect(id).not.toBe(ally)
      expect(mapping.get(ally)).not.toBe(id)
    }
    const positions = () => db.query<{own_units:number;middle:boolean}>(
      'select own_units::int,middle from game25_private.race_positions($1) order by track_position desc',[room.gameId])
    const average = points.reduce((a,b)=>a+b,0)*RACE_POINT_UNIT/points.length
    expect((await positions()).rows.every(({own_units,middle})=>own_units===average && middle)).toBe(true)
    for (const [i,id] of room.ids.entries()) await db.query('update game25_private.race_members set track_position=$3 where game_id=$1 and participant_id=$2',[room.gameId,id,40-i])
    expect((await positions()).rows.map(({own_units})=>own_units)).toEqual(points.map((point)=>point*RACE_POINT_UNIT))
    expect((await positions()).rows.filter(({middle})=>middle)).toHaveLength(points.length%2 ? 1 : 2)
    if (points.length===14) {
      await db.query('update game25_private.race_members set track_position=35 where game_id=$1 and participant_id=any($2::uuid[])',[room.gameId,room.ids.slice(5,8)])
      expect((await positions()).rows.slice(5,8).map(({own_units,middle})=>[own_units,middle])).toEqual(Array(3).fill([9*RACE_POINT_UNIT,true]))
    }
    const publicGame = (await room.engine(room.tv)).game
    expect(publicGame).toMatchObject({phase:'rules',rulesVersion:2,config:{rulesSeconds:30,votingSeconds:180}})
    expect(publicGame?.race?.highlights).toBeNull()
    expect(publicGame?.race?.own).toBeNull()
    expect(publicGame?.race?.history).toBeNull()
    expect(publicGame?.race?.roster.every(({ally,ownUnits,totalUnits})=>ally===null && ownUnits===null && totalUnits===null)).toBe(true)
    if(points.length===14) expect(publicGame?.race?.roster.filter(({position})=>position===35).map(({positionUnits})=>positionUnits))
      .toEqual(Array(3).fill(9*RACE_POINT_UNIT))
    expect((await room.engine(room.players[0])).game?.race?.own).toEqual({ally:mapping.get(room.ids[0]),moves:[]})
    await expect(asLocalActor(db,room.players[0],'select ally from game25_private.race_members')).rejects.toThrow('permission denied')
    accepted(await room.command('cancel',{reason:'Koniec próby stołu punktacji'}))
  })
}

it('sześć rund przyjmuje każdą kartę raz, rozlicza równocześnie i zachowuje powtórki oraz tajność',async()=>{
  const room=await setup(14)
  const {ids,players,gameId} = room
  accepted(await room.command('skip_phase',{reason:'Koniec prezentacji zasad'}))
  await room.phase('voting')
  const original = (await room.engine()).game!.round!.id
  const request = randomUUID()
  const second=await room.engine(players[1])
  expect(second.game?.race?.own?.moves).toEqual([])
  expect(second.game?.race?.roster.every(({ally})=>ally===null)).toBe(true)
  await expect(asLocalActor(db,room.tv,'select card from game25_private.race_moves')).rejects.toThrow('permission denied')
  await expect(asLocalActor(db,players[1],'select card from game25_private.race_moves')).rejects.toThrow('permission denied')
  expect(await room.move(players[0],4,-1,ids[0])).toEqual({error:'invalid_target'})
  expect(await room.move(players[0],1,0,ids[0])).toEqual({error:'invalid_move'})
  expect(await room.move(room.tv,1,1,ids[0])).toEqual({error:'forbidden'})
  accepted(await room.move(players[0],1,1,ids[0],request))
  accepted(await room.move(players[0],1,1,ids[0],request))
  expect(await room.move(players[0],2,-1,ids[0],request)).toEqual({error:'invalid_request'})
  expect((await room.engine(players[1])).game?.race?.own).toEqual(second.game?.race?.own)
  expect((await room.engine()).game?.race).toMatchObject({own:null,history:null})
  expect(await room.move(players[0],2,-1,ids[0])).toEqual({error:'already_moved'})
  const recovery = accepted(await localRpc<{recoveryCode:string}>(db,players[0],'game25_player_recovery_code',[room.id]))
  const restored = await createLocalActor(db)
  accepted(await localRpc(db,restored,'game25_player_submit',[room.roomCode,randomUUID(),'recover',recovery.recoveryCode]))
  expect(await room.move(players[0],1,1,ids[0],request)).toEqual({error:'forbidden'})
  expect((await room.engine(restored)).game?.race?.own?.moves).toEqual([{round:1,card:1,direction:1,target:ids[0]}])
  players[0]=restored
  await room.expire('voting')
  expect(await room.command('skip_phase',{reason:'Awaryjna próba bez kompletu'})).toEqual({error:'missing_moves'})
  expect((await room.engine(players[1])).game?.race?.own?.moves).toHaveLength(0)
  expect((await room.engine(room.tv)).game?.race?.roster.every(({position})=>position===0)).toBe(true)
  const expected = ids.map(()=>0)
  const steps:number[][] = []
  let fifth:number[] = []
  expected[0]=1
  for (let card=1;card<=6;card++) {
    if (card>1) {
      await room.expire('voting')
      if (card===2) {
        expect(await room.move(restored,1,1,ids[0])).toEqual({error:'card_used'})
        expect(await room.move(restored,2,-1,ids[0],randomUUID(),original)).toEqual({error:'invalid_phase'})
      }
    }
    const indexes=ids.map((_,i)=>i)
    const step=ids.map(()=>0)
    if(card===1) step[0]=1
    if (card%2===0) indexes.reverse()
    for (const i of indexes) {
      if (card===1 && i===0) continue
      const target = card<=3 ? i : i===0 ? 1 : 0
      const direction = card<6 && i%2 ? -1 : 1
      const delta=direction*((card-1)%3+1)
      expected[target]+=delta
      step[target]+=delta
      accepted(await room.move(players[i],card,direction,ids[target]))
    }
    await room.phase('revealed')
    expect((await room.engine(room.tv)).game?.race?.roster.map(({id,position})=>[id,position]).sort())
      .toEqual(ids.map((id,i)=>[id,expected[i]]).sort())
    steps.push(step)
    if(card===5) fifth=[...expected]
  }
  for(const phase of ['race_positions','race_results','race_highlights','race_summary'] as const) {
    await room.expire(phase)
    const result=(await room.engine(room.tv)).game!.race!
    if (phase==='race_positions') expect(result.roster.every(({ownUnits,ally})=>ownUnits===null && ally===null)).toBe(true)
    if (phase==='race_results') {
      expect(result.roster.every(({ally,totalUnits})=>ally!==null && totalUnits!==null)).toBe(true)
      expect(result).toMatchObject({highlights:null,history:null})
    }
    if (phase==='race_summary') {
      expect(result.history).toHaveLength(84)
      for (const row of result.roster) expect(row.totalUnits).toBe(row.ownUnits!+result.roster.find(({id})=>id===row.ally)!.ownUnits!)
      expect(result.highlights?.targeted).toEqual({value:39,people:['Gracz 1']})
      const travelled=ids.map((_,i)=>steps.reduce((total,row)=>total+Math.abs(row[i]),0))
      const minimum=Math.min(...travelled)
      expect(result.highlights?.steady.value).toBe(minimum)
      expect(new Set(result.highlights?.steady.people)).toEqual(new Set(travelled.flatMap((sum,i)=>sum===minimum?[`Gracz ${i+1}`]:[])))
      const sorted=[...fifth].sort((a,b)=>b-a)
      const points=fifth.map((position)=>{
        const first=sorted.indexOf(position), last=sorted.lastIndexOf(position)
        return tables.find((table)=>table.length===ids.length)!.slice(first,last+1).reduce((a,b)=>a+b,0)*RACE_POINT_UNIT/(last-first+1)
      })
      const previous=result.roster.map(({id,ally})=>points[ids.indexOf(id)]+points[ids.indexOf(ally!)])
      const changes=result.roster.map(({name,place},i)=>({name,from:1+previous.filter((score)=>score>previous[i]).length,to:place!}))
      const best=Math.max(...changes.map(({from,to})=>from-to))
      expect(best).toBeGreaterThan(0)
      expect(result.highlights?.twist).toMatchObject({kind:'climb',value:best})
      expect(result.highlights?.twist.people).toEqual(changes.filter(({from,to})=>from-to===best).sort((a,b)=>a.name.localeCompare(b.name,'pl')))
    }
  }
  const scoreCount = async()=> (await db.query<{n:number}>('select count(*)::int n from game25_private.score_ledger where game_id=$1',[gameId])).rows[0].n
  expect(await scoreCount()).toBe(14)
  await tick()
  expect((await room.engine()).game?.timerEnd).toBeNull()
  expect((await room.engine()).ranking.every(({units})=>units===0)).toBe(true)
  accepted(await room.command('finish_race_summary'))
  expect(await room.command('finish_race_summary')).toEqual({error:'invalid_phase'})
  await room.expire()
  expect((await room.engine()).game).toBeNull()
  const history=accepted(await localRpc<{race:{history:unknown[]}}>(db,room.tv,'game25_game_history',[room.id,gameId]))
  expect(history.race.history).toHaveLength(84)
  accepted(await room.command('prepare',{module:'race',mode:'automatic'}))
  expect((await room.engine()).game?.id).not.toBe(gameId)
  expect((await room.engine()).history).toEqual([{id:gameId,key:'race',number:1}])
  expect(await scoreCount()).toBe(14)
},20_000)

it('boty grają według tego samego limitu kart',async()=>{
  const room=await setup(14,true)
  await room.expire('voting')
  const r=(await room.engine()).game!.round!.id
  await db.query(`update game25_private.game_rounds set result=jsonb_build_object('openedAt',now()-interval '6 seconds') where id=$1`,[r])
  await tick()
  expect((await room.engine(room.tv)).game?.round).toMatchObject({submitted:13,eligible:14})
  accepted(await room.move(room.players[0],1,-1,room.ids[0]))
  await room.phase('revealed')
  accepted(await room.command('cancel',{reason:'Koniec próby botów'}))
})

for (const cancelLast of [false,true]) {
  it(`pokazuje wszystkie współrekordy, gdy nikt nie awansuje i ostatni ruch ${cancelLast?'się znosi':'zmienia pozycję'}`,async()=>{
    const room=await setup(12)
    for (let card=1;card<=6;card++) {
      await room.expire('voting')
      for (let index=0;index<12;index++) {
        const target=card<=3 ? index : card===6 && cancelLast ? (Math.floor(index/2)*2+2)%12 : (index+1)%12
        const direction=card===6 && index%2 ? -1 : 1
        accepted(await room.move(room.players[index],card,direction,room.ids[target]))
      }
      await room.phase('revealed')
    }
    await room.expire('race_positions')
    await room.expire('race_results')
    await room.expire('race_highlights')
    const stats=(await room.engine(room.tv)).game?.race?.highlights
    expect(stats?.twist).toMatchObject({kind:cancelLast?'game_move':'last_move',value:3})
    expect(stats?.twist.people).toHaveLength(12)
    if(cancelLast) {
      expect(stats?.targeted).toMatchObject({value:4})
      expect(stats?.targeted.people).toHaveLength(6)
      expect(stats?.steady).toMatchObject({value:9})
      expect(stats?.steady.people).toHaveLength(12)
    }
  })
}

it('zachowuje przebieg i konfigurację uruchomionej instancji wersji 1 po migracji',async()=>{
  const old=await openLocalDb('20261203003100')
  try {
    const room=await localTournament(old,12)
    await old.query('select game25_private.run_automation()')
    accepted(await room.command('prepare',{module:'race',mode:'automatic'}))
    accepted(await room.command('begin_game'))
    const game=(await room.engine()).game!
    expect(game.rulesVersion).toBe(1)
    await migrateLocalDb(old,'20261203003200')
    expect((await room.engine(room.players[0])).game?.race?.own).toBeNull()
    await old.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
    await old.query('select game25_private.run_automation()')
    expect((await room.engine(room.players[0])).game).toMatchObject({phase:'race_allies',rulesVersion:1,config:game.config,
      race:{own:{ally:expect.any(String),moves:[]},highlights:null}})
  } finally { await old.close() }
})
