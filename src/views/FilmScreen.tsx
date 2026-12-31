import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import type { TimedEngineSnapshot } from '../data/engine-hooks'
import type { GameModule } from '../domain/engine'
import { gameNames } from '../domain/engine'
import { estimatedServerTime, monotonicNow } from '../domain/server-clock'
import { filmPosition } from './FilmPanel'

export function useFilmVolume() {
  const video=useRef<HTMLVideoElement>(null)
  const mix=useRef({volume:1,muted:false})
  const apply=useCallback((volume:number,muted:boolean)=>{
    mix.current={volume,muted}
    if(video.current){
      video.current.volume=volume
      video.current.muted=muted
    }
  },[])
  const attach=useCallback((node:HTMLVideoElement|null)=>{
    video.current=node
    if(node)apply(mix.current.volume,mix.current.muted)
  },[apply])
  return {apply,attach}
}

export function filmSource(state:TimedEngineSnapshot) {
  if(state.film) return state.film.path
  if(!state.filmsEnabled || !state.films || state.finale) return null
  const next=state.filmPending ? state.game?.key :
    (Object.keys(gameNames) as GameModule[]).find(key=>!state.completedModules.includes(key) && state.films?.[key])
  return next ? state.films[next]?.path : null
}

// One element for the next clip. The browser manages its HTTP range cache and buffer.
export function FilmScreen({client,tournament,state,refresh,source,attach}:{
  client:LobbyClient; tournament:string; state:TimedEngineSnapshot; refresh:()=>void
  source:string; attach:(node:HTMLVideoElement|null)=>void
}) {
  const video=useRef<HTMLVideoElement>(null)
  const bind=useCallback((node:HTMLVideoElement|null)=>{
    if(!node) video.current?.pause()
    video.current=node
    attach(node)
  },[attach])
  const {film,version,game}=state
  const [message,setMessage]=useState('')
  const url=import.meta.env.VITE_SUPABASE_URL.replace(/\/$/,'')+'/storage/v1/object/public/game25-instructions/'+source
  const phase=film?.state
  const at=film?.at
  const position=useEffectEvent(()=>film?filmPosition(film,estimatedServerTime(state.clock,monotonicNow())):0)
  const sync=useEffectEvent(()=>refresh())

  useEffect(()=>{
    const el=video.current
    if(!el || !phase || !game?.id) return
    const id=game.id
    let disposed=false
    let sending=false
    let stalled:ReturnType<typeof setTimeout>|undefined
    let retry:ReturnType<typeof setTimeout>|undefined
    let attempts=0
    const blocked='Odtwórz film z dźwiękiem'
    const failed='Nie można odtworzyć filmu. Prowadzący może go pominąć.'
    async function report(action:string){
      if(disposed || sending || action===phase || phase==='paused')return
      sending=true
      try {
        await lobbyRpc(client,'game25_presentation',{p_tournament:tournament,p_game:id,p_version:version,
          p_action:action,p_ms:Math.round((el?.currentTime??0)*1000)})
      } catch {
        if(disposed)return
        sending=false
        if(++attempts<3)retry=setTimeout(()=>void report(action),1300*attempts)
        else setMessage('Sprawdź połączenie TV. Prowadzący może pominąć film.')
      } finally { if(!disposed)sync() }
    }
    function failedPlay(){
      if(disposed)return
      setMessage(failed)
      void report('failed')
    }
    function playing(){
      if(disposed)return
      clearTimeout(stalled)
      setMessage('')
      void report('playing')
    }
    function waiting(){
      clearTimeout(stalled)
      stalled=setTimeout(()=>{
        if(disposed||el?.ended)return
        setMessage('Buforowanie filmu…')
        if(phase==='playing')void report('buffering')
        else stalled=setTimeout(failedPlay,10000)
      },phase==='playing'?2000:4500)
    }
    function ended(){
      clearTimeout(stalled)
      void report('ended')
      stalled=setTimeout(()=>{if(!disposed)setMessage('Sprawdź panel prowadzącego i przejdź do zasad.')},5000)
    }
    function play(){
      if(!el||disposed)return
      if(el.error)el.load()
      const seek=()=>{
        if(disposed||!el.duration)return
        const target=Math.min(position()/1000,Math.max(0,el.duration-.15))
        if(Math.abs(el.currentTime-target)>.45 || phase==='loading') el.currentTime=target
      }
      if(el.readyState>=1)seek()
      else el.addEventListener('loadedmetadata',seek,{once:true,signal:controller.signal})
      waiting()
      void el.play().then(playing).catch(error=>{
        if(disposed)return
        clearTimeout(stalled)
        if(error.name==='NotAllowedError'){
          setMessage(blocked)
          void report('blocked')
        }else failedPlay()
      })
    }
    const controller=new AbortController()
    const options={signal:controller.signal}
    el.addEventListener('ended',ended,options)
    el.addEventListener('error',failedPlay,options)
    el.addEventListener('waiting',waiting,options)
    el.addEventListener('playing',playing,options)
    const start=setTimeout(()=>{
      if(phase==='paused'||phase==='failed'||phase==='blocked'){
        el.pause()
        if(phase==='paused'&&el.readyState>=1)el.currentTime=position()/1000
        setMessage(phase==='failed'?failed:phase==='blocked'?blocked:'Pauza')
      }else if(phase==='loading'||el.paused) {
        setMessage('')
        play()
      }else if(el.readyState>=3)playing()
      else waiting()
    },phase==='loading'?300:0)
    return ()=>{
      disposed=true
      controller.abort()
      clearTimeout(start)
      clearTimeout(stalled)
      clearTimeout(retry)
    }
  },[phase,at,version,game?.id,client,tournament])

  return <div hidden={!film} style={film?{position:'fixed',inset:0,zIndex:9999,background:'black',display:'grid',placeItems:'center'}:undefined}>
    <video ref={bind} src={url} preload="auto" playsInline disablePictureInPicture disableRemotePlayback
      style={{width:'100%',height:'100%',position:'absolute',inset:0,objectFit:'contain'}}/>
    {film && message && <div style={{zIndex:1,background:'#000d',padding:'1rem',borderRadius:12}}>
      {message==='Odtwórz film z dźwiękiem'
        ? <button className="button" onClick={()=>void video.current?.play().catch(()=>setMessage('Nie udało się odtworzyć filmu. Powiadom prowadzącego.'))}>{message}</button>
        : <p role="status">{message}</p>}
    </div>}
  </div>
}
