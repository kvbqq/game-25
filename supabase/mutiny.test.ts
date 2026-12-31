import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { MutinyDecision } from '../src/domain/mutiny'
import { accepted, asLocalActor, createLocalActor, localRpc, openLocalDb } from './local-db'
import type { LocalActor } from './local-db'
import { localTournament } from './local-engine'

let db:PGlite
beforeAll(async()=>{db=await openLocalDb()},20_000)
afterAll(async()=>{await db?.close()})
const point=360360
const tick=()=>db.query('select game25_private.run_automation()')

async function fixture(count=14,test=false) {
  const room=await localTournament(db,count,{test})
  await tick()
  accepted(await room.command('prepare',{module:'mutiny',mode:'automatic'}))
  const game=(await room.engine()).game!
  const people=(await room.lobby()).participants
  const actors=new Map(room.players.map((actor,i)=>[people.find(({name})=>name===`Gracz ${i+1}`)!.id,actor]))
  const expire=async()=>{
    await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
    await tick()
    return (await room.engine()).game
  }
  const action=(actor:LocalActor,round:string,kind:MutinyDecision,value:string,request=randomUUID())=>
    localRpc(db,actor,'game25_mutiny_decide',[room.id,game.id,round,request,kind,value])
  return {...room,game,actors,expire,action}
}

for(const count of [10,11,12,13,14,15]) it(`losuje 15 miejsc kapitańskich bez powtórzenia w tej samej rundzie przy ${count} graczach`,async()=>{
  const room=await fixture(count)
  expect(room.game.config).toMatchObject({rounds:5,rulesSeconds:30,expeditionSeconds:30,recruitSeconds:180,crewsSeconds:10,mutinySeconds:120,resultSeconds:20})
  accepted(await room.command('begin_game'))
  expect((await room.engine(room.tv)).game?.mutiny?.ships).toEqual([])
  const schedule=(await db.query<{captain:string;round_no:number}>('select captain,round_no from game25_private.mutiny_captains where game_id=$1',[room.game.id])).rows
  expect(schedule).toHaveLength(15)
  expect(new Set(schedule.map(({captain})=>captain)).size).toBe(count)
  for(let round=1;round<=5;round++) expect(new Set(schedule.filter(({round_no})=>round_no===round).map(({captain})=>captain)).size).toBe(3)
  const totals=[...new Set(schedule.map(({captain})=>captain))].map((id)=>schedule.filter(({captain})=>captain===id).length)
  expect(Math.max(...totals)).toBeLessThanOrEqual(2)
  expect(totals.filter((n)=>n===2)).toHaveLength(15-count)
  accepted(await room.command('cancel',{reason:'Koniec próby losowania'}))
})

it('liczy dokładnie wszystkie warianty i nie rozdaje utraconych udziałów',async()=>{
  const values=(await db.query<{points:number}>(`
    select game25_private.mutiny_award(treasure,size,rebels,is_rebel,sailed)::int as points
    from (values (42,7,0,false,true),(42,7,3,false,true),(42,7,3,true,true),
      (42,7,4,true,true),(42,7,4,false,true),(42,7,6,true,true),
      (20,6,3,true,true),(20,6,3,false,true),(6,2,0,false,false),
      (6,13,0,false,true)) spec(treasure,size,rebels,is_rebel,sailed)
  `)).rows.map(({points})=>points)
  expect(values).toEqual([6,6,0,10.5,0,7,0,20/6,0,6/13].map((score)=>Math.round(score*point)))
})

it('chroni tajne decyzje, czeka po terminie, obsługuje karty i zamyka pięć rund dokładnie raz',async()=>{
  const room=await fixture()
  accepted(await room.command('begin_game'))
  let current=(await room.expire())!
  let anyExhausted=false
  for(let number=1;number<=5;number++) {
    expect(current).toMatchObject({phase:'mutiny_expedition',round:{number,eligible:3,submitted:0}})
    const round=current.round!.id
    const captains=current.mutiny!.ships.map(({captain})=>captain)
    const sailors=[...room.actors.keys()].filter((id)=>!captains.includes(id))
    const expedition=number===2 || number===3?'cursed':'safe'
    if(number===1) {
      expect(await room.command('skip_phase',{reason:'Próba awaryjna'})).toEqual({error:'missing_decisions'})
      await room.expire()
      expect((await room.engine()).game?.phase).toBe('mutiny_expedition')
      await expect(asLocalActor(db,room.players[0],'select * from game25_private.mutiny_choices')).rejects.toThrow('permission denied')
      await expect(asLocalActor(db,room.tv,'select * from game25_private.mutiny_captains')).rejects.toThrow('permission denied')
      expect(await room.action(room.tv,round,'expedition','safe')).toEqual({error:'forbidden'})
      expect(await room.action(room.actors.get(sailors[0])!,round,'expedition','safe')).toEqual({error:'not_eligible'})
    }
    for(const [index,captain] of captains.entries()) {
      const request=randomUUID()
      const actor=room.actors.get(captain)!
      accepted(await room.action(actor,round,'expedition',expedition,request))
      accepted(await room.action(actor,round,'expedition',expedition,request))
      if(index===0) {
        expect((await room.engine(room.tv)).game?.mutiny?.ships.every(({expedition,crew})=>expedition===null&&crew===null)).toBe(true)
        expect((await room.engine(actor)).game?.mutiny?.own).toMatchObject({choice:expedition,canDecide:false})
        expect(await room.action(actor,round,'expedition','treasure')).toEqual({error:'already_decided'})
      }
    }
    expect((await room.engine(room.tv)).game).toMatchObject({phase:'mutiny_recruit',round:{eligible:11}})
    expect(await room.action(room.actors.get(captains[0])!,round,'recruit',captains[1])).toEqual({error:'not_eligible'})
    for(const [index,id] of sailors.entries()) {
      const actor=room.actors.get(id)!
      const target=captains[number===2?index%3:0]
      accepted(await room.action(actor,round,'recruit',target))
      if(index===0 && number===1) {
        expect((await room.engine()).game?.mutiny?.ships.every(({crew,sailed})=>crew===null&&sailed===null)).toBe(true)
        const code=accepted(await localRpc<{recoveryCode:string}>(db,actor,'game25_player_recovery_code',[room.id]))
        const transfer=await createLocalActor(db)
        accepted(await localRpc(db,transfer,'game25_player_submit',[room.roomCode,randomUUID(),'recover',code.recoveryCode]))
        expect(await room.action(actor,round,'recruit',target)).toEqual({error:'forbidden'})
        expect((await room.engine(transfer)).game?.mutiny?.own).toMatchObject({ship:target,choice:target,canDecide:false})
        room.actors.set(id,transfer)
      }
    }
    const fleets=(await room.engine(room.tv)).game!
    expect(fleets.phase).toBe('mutiny_crews')
    expect(fleets.mutiny?.ships.map(({crew})=>crew?.length).reduce<number>((a,b)=>a+(b??0),0)).toBe(14)
    current=(await room.expire())!
    if(number===2) {
      expect(current.phase).toBe('revealed')
      expect(current.mutiny?.ships.every(({outcome,crew})=>outcome==='stranded' && crew?.every(({units})=>units===0))).toBe(true)
    } else {
      expect(current.phase).toBe('mutiny_vote')
      expect(await room.action(room.actors.get(captains[0])!,round,'vote','mutiny')).toEqual({error:'not_eligible'})
      const eligible:string[]=[]
      for(const id of sailors) {
        const actor=room.actors.get(id)!
        const state=(await room.engine(actor)).game!.mutiny!.own!
        if(state.canDecide) eligible.push(id)
        else {
          expect(state.cards).toBe(0)
          expect(await room.action(actor,round,'vote','mutiny')).toEqual({error:'not_eligible'})
          anyExhausted=true
        }
      }
      const rebels=number===1?6:number===3?8:number===4?eligible.length:0
      for(const [index,id] of eligible.entries()) {
        const actor=room.actors.get(id)!
        accepted(await room.action(actor,round,'vote',index<rebels?'mutiny':'loyal'))
        if(index===0 && number===1) {
          expect((await room.engine(room.tv)).game?.mutiny?.ships[0].crew?.every(({decision,units})=>decision===null&&units===null)).toBe(true)
          expect((await room.engine(actor)).game?.mutiny?.own).toMatchObject({cards:1,choice:'mutiny'})
        }
      }
      current=(await room.engine(room.tv)).game!
      expect(current.phase).toBe('revealed')
      if(number===1) expect(current.mutiny?.ships[0]).toMatchObject({outcome:'defended',threshold:7})
      if(number===3) expect(current.mutiny?.ships[0].crew?.filter(({decision})=>decision==='mutiny').every(({units})=>units===5.25*point)).toBe(true)
    }
    current=(await room.expire())!
  }
  expect(anyExhausted).toBe(true)
  expect(current).toMatchObject({phase:'mutiny_summary',timerEnd:null})
  expect(current.mutiny?.history).toHaveLength(5)
  expect(current.mutiny?.records).toMatchObject({traitor:{value:expect.any(Number)},pirate:{value:expect.any(Number)},cursed:{value:expect.any(Number)}})
  expect((await room.engine()).ranking.every(({units})=>units===0)).toBe(true)
  accepted(await room.command('finish_mutiny_summary'))
  expect(await room.command('finish_mutiny_summary')).toEqual({error:'invalid_phase'})
  expect((await room.engine()).ranking.some(({units})=>units>0)).toBe(true)
  await room.expire()
  const ledger=await db.query<{n:number}>('select count(*)::int as n from game25_private.score_ledger where game_id=$1',[room.game.id])
  expect(ledger.rows[0].n).toBe(14)
  accepted(await room.command('prepare',{module:'mutiny',mode:'automatic'}))
  expect((await room.engine()).game?.id).not.toBe(room.game.id)
  expect((await room.engine()).history).toEqual([{id:room.game.id,key:'mutiny',number:1}])
},20_000)

it('wymusza miejsce kapitana wyłącznie w trybie testowym i daje botom zwykłe decyzje',async()=>{
  const real=await fixture(12)
  expect(await real.command('configure',{testerId:[...real.actors.keys()][0],captainRound:1})).toEqual({error:'test_only'})
  accepted(await real.command('cancel',{reason:'Koniec weryfikacji'}))
  const room=await fixture(1,true)
  const player=room.players[0]
  const id=[...room.actors.keys()][0]
  accepted(await room.command('configure',{testerId:id,captainRound:1}))
  accepted(await room.command('begin_game'))
  expect((await room.engine(room.tv)).game?.config).not.toHaveProperty('testerId')
  const current=(await room.expire())!
  expect(current.mutiny?.ships[0].captain).toBe(id)
  accepted(await room.action(player,current.round!.id,'expedition','treasure'))
  await db.query("update game25_private.game_rounds set result=jsonb_build_object('openedAt',now()-interval '6 seconds') where id=$1",[current.round!.id])
  await tick()
  expect((await room.engine()).game?.phase).toBe('mutiny_recruit')
  accepted(await room.command('cancel',{reason:'Koniec próby ustawień'}))
})

it('rozgrywa dwie instancje w jednym turnieju i obsługuje wspólne rekordy oraz brak łupu',async()=>{
  const room=await fixture(12)
  const finished:string[]=[]
  for(let match=1;match<=2;match++) {
    if(match===2) accepted(await room.command('prepare',{module:'mutiny',mode:'automatic'}))
    accepted(await room.command('begin_game'))
    const id=(await room.engine()).game!.id
    async function expire() {
      await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[id])
      await tick()
      return (await room.engine()).game
    }
    let active=(await expire())!
    for(let n=1;n<=5;n++) {
      const slots=active.mutiny!.ships.map(({captain})=>captain)
      const round=active.round!.id
      const send=(actor:string,kind:string,value:string)=>localRpc(db,room.actors.get(actor)!,'game25_mutiny_decide',
        [room.id,id,round,randomUUID(),kind,value])
      for(const actor of slots) accepted(await send(actor,'expedition','cursed'))
      const sailors=[...room.actors.keys()].filter((actor)=>!slots.includes(actor))
      for(const [index,actor] of sailors.entries()) accepted(await send(actor,'recruit',slots[index%3]))
      const result=(await expire())!
      expect(result.phase).toBe('revealed')
      expect(result.mutiny?.ships.map(({outcome})=>outcome)).toEqual(Array(3).fill('stranded'))
      active=(await expire())!
    }
    expect(active.mutiny?.records).toMatchObject({traitor:{value:0,people:[]},pirate:{value:0,people:[]},cursed:{value:5}})
    expect(active.mutiny?.records?.cursed.people).toHaveLength(12)
    accepted(await room.command('finish_mutiny_summary'))
    await expire()
    finished.push(id)
    expect((await room.engine()).ranking.every(({units})=>units===5*match*point)).toBe(true)
  }
  expect(new Set(finished).size).toBe(2)
  expect((await room.engine()).history?.map(({id,number})=>[id,number])).toEqual(finished.map((id,i)=>[id,i+1]))
},20_000)
