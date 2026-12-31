import { expect, it } from 'vitest'
import type { EngineAction, GameSnapshot } from '../src/domain/engine'
import type { Expedition } from '../src/domain/mutiny'
import { playAudit } from '../e2e/audit-live'
import { minority, mutinyShare, unitsFor } from '../scripts/audit/rules'
import { accepted, localRpc, openLocalDb } from './local-db'
import { localTournament } from './local-engine'

it('porównuje niezależne obliczenia Mniejszości, remisów i łupów z aktualnym SQL', async () => {
  const db=await openLocalDb()
  try {
    const votes=await db.query<{red:number;blue:number;green:number;result:{winner:string|null;pointsPerWinner:number}}>(`
      select r as red,b as blue,g as green,game25_private.minority_result(r,b,g) as result
      from generate_series(0,14) r cross join generate_series(0,14) b cross join generate_series(0,14) g where r+b+g<=14`)
    for (const {red,blue,green,result} of votes.rows) {
      const current=minority([...Array<number>(red).fill(0),...Array<number>(blue).fill(1),...Array<number>(green).fill(2)])
      expect(current.points).toBe(result.pointsPerWinner)
      expect(current.winner===null?null:['red','blue','green'][current.winner]).toBe(result.winner)
    }
    const ties=await db.query<{first:number;last:number;units:number}>(`
      select a as first,b as last,game25_private.placement_units(14,a,b)::int as units
      from generate_series(1,14) a cross join generate_series(1,14) b where a<=b`)
    for(const entry of ties.rows) expect(unitsFor(14,entry.first,entry.last)).toBe(entry.units)
    const ships=await db.query<{code:Expedition;size:number;rebels:number;rebel:boolean;units:number}>(`
      select e.code,s as size,r as rebels,b as rebel,game25_private.mutiny_award(e.treasure,s,r,b,s>=e.minimum)::int as units
      from game25_private.mutiny_expeditions() e cross join generate_series(1,14) s
      cross join generate_series(0,s-1) r cross join (values(false),(true)) k(b) where not b or r>0`)
    for(const entry of ships.rows) expect(mutinyShare(entry.code,entry.size,entry.rebels,entry.rebel)).toBe(entry.units)
  } finally { await db.close() }
}, 25_000)

it.each([10,14])('porównuje księgi pięciu gier z niezależnym przeliczeniem dla %i osób', async (size) => {
  const db=await openLocalDb()
  try {
    const room=await localTournament(db,size)
    const ids=room.players.map((_,n)=>(n+1).toString())
    const snapshot=await room.lobby()
    const members=ids.map((n)=>snapshot.participants.find(({name})=>name===`Gracz ${n}`)!.id)
    let seen=''
    const tick=()=>db.query('select game25_private.run_automation()')
    await tick()
    const commands=new Map([
      ['game25_minority_vote',['p_tournament','p_game','p_round','p_color']],
      ['game25_market_decide',['p_tournament','p_game','p_round','p_action','p_options']],
      ['game25_dictator_decide',['p_tournament','p_game','p_turn','p_phase','p_request','p_action','p_value']],
      ['game25_race_move',['p_tournament','p_game','p_round','p_request','p_card','p_direction','p_target']],
      ['game25_mutiny_decide',['p_tournament','p_game','p_round','p_request','p_kind','p_value']],
    ])
    const decision=new Set(['voting','reward','dict_vote','dict_discard','dict_enact','dict_final_vote','dict_summary',
      'race_summary','mutiny_expedition','mutiny_recruit','mutiny_vote','mutiny_summary'])
    const actorFor=(role:number|'tv'|'admin')=>role==='admin'?room.admin:role==='tv'?room.tv:room.players[role]
    const game=await playAudit({
      localClock:true,ids:members,target:{p_tournament:room.id},scenario:'skrajny',
      async read(role='admin') {
        const actor=actorFor(role)
        const state=await room.engine(actor)
        if (typeof role==='number'||!state.game?.timerEnd) return state
        const current=state.game
        const key=`${current.id}:${current.phase}:${current.round?.number}:${current.dictator?.turn}`
        if (key===seen&&!decision.has(current.phase)&&!(current.key==='dictator'&&current.phase==='negotiation')){
          await db.query("update game25_private.game_instances set timer_end=now()-interval '10 milliseconds' where id=$1",[current.id])
        }
        seen=key
        await tick()
        return state
      },
      async command(action,options){ accepted(await room.command(action as EngineAction,options)) },
      async readHistory(game){ return accepted(await localRpc<GameSnapshot>(db,room.tv,'game25_game_history',[room.id,game])) },
      async request(role,name,args,error) {
        const response=await localRpc(db,actorFor(role),name,commands.get(name)!.map((param)=>args[param]))
        if(error) expect(response).toEqual({error})
        else accepted(response)
      },
      async afterBegin(){},
      async minorityFault(_game,submit){ await submit() },
      observe(){},
    })
    expect(game.stages.map(({module})=>module)).toEqual(['minority','market','dictator','race','mutiny'])
    const { rows }=await db.query<{n:number}>(`select count(*)::int as n from game25_private.score_ledger l
      join game25_private.game_instances g on g.id=l.game_id where g.tournament_id=$1`,[room.id])
    expect(rows[0].n).toBe(5*size)
  } finally { await db.close() }
}, 110_000)
