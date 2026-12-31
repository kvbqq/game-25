import { expect, it } from 'vitest'
import { accepted, localRpc, openLocalDb } from './local-db'
import { localTournament } from './local-engine'
import type {LocalActor} from './local-db'

it('separates video from the game clock, binds TV to one start and preserves fallback',async()=>{
  const db=await openLocalDb()
  try{
    await db.exec("insert into game25_private.film_catalog values ('minority','minority-'||repeat('a',64)||'.mp4',110000)")
    const r=await localTournament(db,14)
    const control=async(actor:LocalActor,action:string,from= r.engine())=>{
      const s=await from
      return localRpc(db,actor,'game25_presentation',[r.id,s.game?.id??null,s.version,action,null])
    }
    await db.exec('select game25_private.run_automation()')
    accepted(await r.command('prepare',{mode:'automatic',module:'minority'}))
    expect((await r.engine()).filmPending).toBe(true)
    accepted(await control(r.admin,'begin_game'))
    expect((await r.engine(r.players[0])).film?.path).toBeNull()
    expect((await r.engine(r.tv)).film?.path).toContain('minority-')
    expect(await control(r.players[0],'playing')).toEqual({error:'forbidden'})
    expect(await control(r.tv,'skip')).toEqual({error:'forbidden'})
    accepted(await control(r.tv,'blocked'))
    accepted(await control(r.tv,'playing'))
    expect(await control(r.tv,'ended')).toEqual({error:'invalid_phase'})
    accepted(await control(r.admin,'pause'))
    accepted(await control(r.admin,'resume'))
    accepted(await control(r.admin,'restart'))
    accepted(await control(r.tv,'playing'))
    await db.exec("update game25_private.film_sessions set changed_at=now()-interval '110 seconds'; select game25_private.run_automation()")
    const end=r.engine()
    expect((await end).game).toMatchObject({timerEnd:null,configLocked:false})
    accepted(await control(r.tv,'ended',end))
    expect(await control(r.admin,'skip',end)).toEqual({error:'state_changed'})
    expect(await control(r.tv,'ended',end)).toEqual({error:'state_changed'})
    const start=async(phase:string)=>{
      const state=await r.engine()
      expect(state.game).toMatchObject({phase:'rules',configLocked:true,timerEnd:null,timerRemainingMs:0,paused:false})
      expect(state.film).toBeFalsy()
      await db.exec('select game25_private.run_automation(); select game25_private.run_automation()')
      expect((await r.engine(r.tv)).game?.phase).toBe('rules')
      expect((await r.engine(r.players[0])).game?.timerEnd).toBeNull()
      expect(await control(r.tv,'start_play')).toEqual({error:'forbidden'})
      expect(await control(r.players[0],'start_play')).toEqual({error:'forbidden'})
      accepted(await control(r.admin,'start_play',Promise.resolve(state)))
      expect(await control(r.admin,'start_play',Promise.resolve(state))).toEqual({error:'state_changed'})
      expect(await control(r.admin,'start_play')).toEqual({error:'invalid_phase'})
      expect((await r.engine()).game).toMatchObject({phase,configLocked:true,timerEnd:expect.any(String),config:state.game!.config})
    }
    await start('voting')
    expect((await db.query('select * from game25_private.game_roster')).rows).toHaveLength(14)
    for(const [module,phase,mode] of [
      ['dictator','dict_roles','missing'],['race','voting','missing'],['market','negotiation','missing'],
      ['mutiny','mutiny_expedition','missing'],['minority','voting','failed'],['minority','voting','skip'],
      ['minority','voting','without_film'],['minority','voting','disabled'],
    ]){
      accepted(await r.command('cancel',{reason:'Koniec próby'}))
      accepted(await r.command('prepare',{mode:'automatic',module}))
      if(mode==='disabled')accepted(await control(r.admin,'disable'))
      accepted(await control(r.admin,mode==='failed'?'begin_trial':mode==='without_film'?mode:'begin_game'))
      if(mode==='failed')accepted(await control(r.tv,'failed'))
      if(mode==='skip')accepted(await control(r.admin,'skip'))
      await start(phase)
    }
  }finally{await db.close()}
},30000)
