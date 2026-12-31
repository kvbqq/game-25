import { useEffect, useState } from 'react'
import type { TimedEngineSnapshot } from '../data/engine-hooks'
import { gameNames } from '../domain/engine'
import type { GameModule, FilmPlayback } from '../domain/engine'
import { estimatedServerTime, monotonicNow } from '../domain/server-clock'

export function filmPosition(film: FilmPlayback, now: number) {
  const elapsed = film.state==='playing' ? Math.max(0,now-Date.parse(film.at)) : 0
  return Math.min(film.duration, film.offset+elapsed)
}
function time(ms: number) {
  const s=Math.floor(ms/1000)
  return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
}

function Progress({state,film}:{state:TimedEngineSnapshot;film:FilmPlayback}) {
  const [stamp,setStamp]=useState(monotonicNow)
  useEffect(()=>{
    const interval=setInterval(()=>setStamp(monotonicNow()),500)
    return ()=>clearInterval(interval)
  },[])
  const now=estimatedServerTime(state.clock,stamp)
  const position=filmPosition(film,now)
  const labels={
    loading:'Oczekiwanie na odtwarzacz TV', playing:'Odtwarzanie', paused:'Pauza',
    blocked:'Na TV kliknij „Odtwórz film z dźwiękiem”.',
    buffering:'Buforowanie na TV', failed:'TV nie odtworzył filmu. Ponów lub pomiń film.',
  }
  const delayed=now-Date.parse(film.at)>12000 && (film.state==='loading'||film.state==='buffering'||
    (film.state==='playing' && position===film.duration))
  return <>
    <p>{time(position)} / {time(film.duration)} · {labels[film.state]}</p>
    {delayed && <p className="notice">Sprawdź połączenie TV. Możesz pominąć film.</p>}
  </>
}

export function FilmPanel({state,disabled,act,bypass}:{
  state:TimedEngineSnapshot; disabled:boolean; act:(action:string)=>void; bypass:()=>void
}) {
  const {film,films,game,filmsEnabled}=state
  if (filmsEnabled===undefined) return null
  return <section className="panel panel-stack" aria-label="Filmy instruktażowe">
    <h2>Filmy instruktażowe</h2>
    {film && game ? <>
      <strong>{gameNames[game.key]}</strong>
      <Progress state={state} film={film}/>
      <div className="actions">
        {['paused','failed','blocked','buffering'].includes(film.state)
          ? <button className="button" disabled={disabled} onClick={()=>act('resume')}>Wznów film</button>
          : <button className="button" disabled={disabled} onClick={()=>act('pause')}>Pauza filmu</button>}
        <button className="button button--secondary" disabled={disabled} onClick={()=>act('restart')}>Odtwórz od początku</button>
        <button className="button button--secondary" disabled={disabled} onClick={()=>act('skip')}>Pomiń film i przejdź do zasad</button>
      </div>
    </> : <>
      <label><input type="checkbox" checked={filmsEnabled} disabled={disabled}
        onChange={()=>act(filmsEnabled?'disable':'enable')}/> Pokazuj filmy przed konkurencjami</label>
      <p className="muted">{(Object.keys(gameNames) as GameModule[]).map(key=>
        gameNames[key]+' — '+(films?.[key] ? time(films[key].duration) : 'bez filmu')).join(' · ')}</p>
      {state.filmPending && <button className="button button--secondary" disabled={disabled||!state.automationReady}
        onClick={bypass}>Rozpocznij bez filmu</button>}
    </>}
  </section>
}
