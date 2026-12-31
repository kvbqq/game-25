import { useEffect, useState } from 'react'
import { blobOrigin, filmKeys, filmUrl, scanFilms } from '../data/film-files'
import { LobbyError, lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import type { TimedEngineSnapshot } from '../data/engine-hooks'
import { gameNames } from '../domain/engine'
import type { FilmPlayback } from '../domain/engine'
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

export function FilmPanel({state,disabled,act,bypass,client,tournament,refresh}:{
  client:LobbyClient; tournament:string; refresh:()=>void
  state:TimedEngineSnapshot; disabled:boolean; act:(action:string)=>void; bypass:()=>void
}) {
  const {film,films,game,filmsEnabled}=state
  const [scanning,setScanning]=useState(false)
  const [notice,setNotice]=useState('')
  async function sync() {
    setScanning(true)
    setNotice('')
    try {
      const durations=await scanFilms()
      const missing=filmKeys.filter(key=>!durations[key])
      if (missing.length<filmKeys.length) {
        await lobbyRpc(client,'game25_sync_films',{p_tournament:tournament,p_durations:durations})
        refresh()
      }
      setNotice(missing.length
        ? 'Nie udało się odczytać plików: '+missing.map(key=>key+'.mp4').join(', ')+'. Sprawdź nazwy, format i dostęp. Poprzednie wpisy dla tych gier pozostały bez zmian.'
        : 'Wczytano wszystkie 5 filmów. Możesz sprawdzić je poniżej.')
    } catch (error) {
      setNotice(error instanceof LobbyError ? error.message : 'Nie udało się wczytać filmów. Spróbuj ponownie.')
    } finally { setScanning(false) }
  }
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
      {blobOrigin ? <>
        <p className="muted">Wgraj MP4 do głównego folderu Vercel Blob pod nazwami z listy. Po wgraniu kliknij przycisk. Lista filmów jest wspólna dla wszystkich pokojów.</p>
        <button className="button button--secondary" disabled={disabled||scanning} onClick={()=>void sync()}>
          {scanning ? 'Sprawdzam filmy…' : 'Wczytaj filmy z Vercela'}
        </button>
        {notice && <p role="status">{notice}</p>}
        <ul>{filmKeys.map(key=>{
          const file=films?.[key]
          return <li key={key}>{gameNames[key]} — {file
            ? <a href={filmUrl(file.path)} target="_blank" rel="noreferrer">{file.path} ({time(file.duration)})</a>
            : key+'.mp4 (bez filmu)'}</li>
        })}</ul>
      </> : <p className="muted">{filmKeys.map(key=>
        gameNames[key]+' — '+(films?.[key] ? time(films[key].duration) : 'bez filmu')).join(' · ')}</p>}
      {state.filmPending && <button className="button button--secondary" disabled={disabled||!state.automationReady}
        onClick={bypass}>Rozpocznij bez filmu</button>}
    </>}
  </section>
}
