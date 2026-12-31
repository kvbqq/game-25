import type { ServerClock } from '../domain/server-clock'
 import { useState } from 'react'
import type { CSSProperties } from 'react'
import type { GameSnapshot } from '../domain/engine'
import { cardDistance, positionTone, raceColors, signedPosition, trackScale } from '../domain/race'
import type { RaceHighlights, RacePerson, RaceSnapshot } from '../domain/race'
import { ActionDisclosure } from './ActionDisclosure'
import { GameClock } from './GameClock'
import { phaseLabels, rankingPoints } from './TournamentGame'

function tone(row: RacePerson, previous = false) {
  return raceColors[positionTone((previous ? row.previousPositionUnits : row.positionUnits) ?? row.positionUnits ?? 0)]
}

function TrackScale({ rows, moving, finalTrack }: { rows: RacePerson[]; moving: boolean; finalTrack: boolean }) {
  const scale = trackScale(rows.map(({ position }) => position))
  const oldScale = trackScale(rows.map(({ position, delta }) => position - delta))
  const ticks = (axis: typeof scale) => axis.ticks.map((point) =>
    <b key={point} style={{ left: `${axis.percent(point)}%` }}>{signedPosition(point)}</b>)
  return <div className="race-scale"><strong>Zawodnicy</strong>
    <div className="race-axis">
      {moving && <span className="race-axis-before" aria-hidden="true">{ticks(oldScale)}</span>}
      <span className="race-axis-after">{ticks(scale)}</span>
    </div>
    {(moving || finalTrack) && <strong>{moving ? 'Zmiana' : 'Pole'}</strong>}
  </div>
}

function RaceBoard({ roster, moving, finalTrack }: { roster: RacePerson[]; moving: boolean; finalTrack: boolean }) {
  const rows = [...roster].sort((a,b)=>a.name.localeCompare(b.name,'pl') || a.id.localeCompare(b.id))
  const scale = trackScale(roster.map(({ position }) => position))
  const oldScale = trackScale(roster.map(({ position, delta }) => position - delta))
  const fields = [...new Map(roster.map((row) => [row.position, row])).values()].sort((a,b)=>a.position-b.position)
  const boundaries = [0, ...fields.slice(1).map((row, i) => scale.percent((fields[i].position+row.position)/2)), 100]
  const bands = fields.map((row,i)=>`color-mix(in srgb, ${tone(row)} 20%, #141625) ${boundaries[i]}% ${boundaries[i+1]}%`)
  const middle=roster.filter((row)=>row.middle).map(({position})=>position)
  const left=Math.min(...middle), right=Math.max(...middle)
  const best=Math.max(...roster.map(({positionUnits})=>positionUnits??0))
  const middleLabel=left===right ? signedPosition(left) : `${signedPosition(left)} … ${signedPosition(right)}`
  return <section className="race-board" aria-label="Tor wyścigu" data-moving={moving} data-final-track={finalTrack}
    style={{'--race-bands':`linear-gradient(90deg, ${bands.length===1 ? bands[0]+', '+bands[0] : bands.join(',')})`,
      '--race-mid':`${scale.percent(left)}%`,'--race-mid-span':`${scale.percent(right)-scale.percent(left)}%`} as CSSProperties}>
    <TrackScale rows={rows} moving={moving} finalTrack={finalTrack}/>
    <ul className="race-lanes">{rows.map((row) => <li key={row.id}
      style={{
        '--race-from': `${oldScale.percent(row.position-row.delta)}%`, '--race-to': `${scale.percent(row.position)}%`,
        '--race-tint':tone(row), '--race-prior-tint':tone(row,true),
      } as CSSProperties} data-tier={positionTone(row.positionUnits ?? 0)} data-position={row.position}
      data-best={!finalTrack && (row.positionUnits??0)===best}>
      <strong className="race-lane-name"><small aria-label={`Miejsce na torze ${row.positionPlace}`}>{row.positionPlace}</small>{row.name}</strong>
      <div className="race-lane"><span className="race-marker" aria-label={`Pole ${signedPosition(row.position)}`}>
        <span className="race-marker-now">{signedPosition(row.position)}</span>
        {moving && <span className="race-marker-before" aria-hidden="true">{signedPosition(row.position-row.delta)}</span>}
      </span></div>
      {moving && <span className="race-delta" aria-label={`Zmiana ${signedPosition(row.delta)}`}>{signedPosition(row.delta)}</span>}
      {finalTrack && <span className="race-lane-position" aria-hidden="true">{signedPosition(row.position)}</span>}
    </li>)}</ul>
    <div className="race-key" aria-label="Kolory punktacji pozycji">
      {!finalTrack && <strong>Środek stawki · pole {middleLabel}</strong>}
      {!finalTrack && <strong>Najlepszy wynik teraz · {rankingPoints(best)} pkt</strong>}
      {['Skrajne','Niekorzystne','Przeciętne','Korzystne','Najlepsze'].map((label,index)=>
        <span key={label} style={{'--race-tint':raceColors[index]} as CSSProperties}>{label}</span>)}
    </div>
  </section>
}

function RaceRules() {
  return <section className="race-intro" aria-label="Zasady wyścigu">
    <div className="race-intro-goal">
      <h3>Celuj w <em>środek stawki.</em></h3>
      <div className="race-intro-track" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/></div>
    </div>
    <ul className="race-intro-rules">
      <li><b aria-hidden="true">◎</b><strong>Najlepsze miejsca znajdują się w środku wyścigu.</strong></li>
      <li><b aria-hidden="true">±</b><strong>Przesuwaj siebie lub innych uczestników.</strong></li>
      <li><b aria-hidden="true">+</b><strong>Twój wynik zależy również od pozycji tajnego sojusznika.</strong></li>
      <li><b aria-hidden="true">6</b><strong>Sześć rund. Sześć kart ruchu.</strong></li>
    </ul>
  </section>
}

function Moves({ snapshot }: { snapshot: RaceSnapshot }) {
  const names = new Map(snapshot.roster.map(({id,name})=>[id,name]))
  return <div className="race-move-history">{[1,2,3,4,5,6].map((round)=><section key={round}>
    <h3>Runda {round}</h3>
    <ul>{snapshot.history?.filter((row)=>row.round===round).map(({actor,target,card,direction})=>
      <li key={actor}><strong>{names.get(actor)}</strong> {actor===target ? '· ruch własny' : `→ ${names.get(target)}`} · {signedPosition(direction*cardDistance(card))}</li>)}</ul>
  </section>)}</div>
}

function RaceClassification({ roster, ranking }: { roster: RacePerson[]; ranking: boolean }) {
  const winners = roster.filter(({ place })=>place===1)
  const names = new Map(roster.map(({id,name})=>[id,name]))
  return <section className="race-classification" aria-label="Klasyfikacja wyścigu">
    {winners.length>0 && <p className="race-winner"><span aria-hidden="true">◆</span><strong>
      {winners.length===1 ? `Wygrywa ${winners[0].name}` : `Pierwsze miejsce ex aequo · ${winners.length} osób`}
    </strong></p>}
    <ol className="race-classification-list" style={{'--race-rows':Math.ceil(roster.length/2)} as CSSProperties}>
      {roster.map((row)=><li key={row.id} data-winner={row.place===1}>
        <span className="race-result-place" aria-label={`Miejsce ${row.place}`}>{row.place ?? row.positionPlace}</span>
        <div className="race-result-person"><strong>{row.name}</strong>{row.ally && <span>Sojusznik: {names.get(row.ally)}</span>}</div>
        <div className="race-result-points">
          <div className="race-result-equation" title="Suma jest liczona przed zaokrągleniem"><span>{rankingPoints(row.ownUnits ?? 0)}</span>
            {row.ally && <><span aria-hidden="true">+</span><span>{rankingPoints(row.allyUnits ?? 0)}</span></>}
            {row.totalUnits!==null && <><span aria-hidden="true">=</span><strong>{rankingPoints(row.totalUnits)} <small>pkt</small></strong></>}
          </div>
          {ranking && <span className="race-rank-earned">+{rankingPoints(row.rankingUnits ?? 0)} do rankingu</span>}
        </div>
      </li>)}
    </ol>
  </section>
}

const polishNumber = new Intl.PluralRules('pl')
function quantity(value: number, labels: Record<string,string>) {
  return labels[polishNumber.select(value)] ?? labels.other
}
const fields = { one:'pole', few:'pola', other:'pól' }
const times = { one:'raz', other:'razy' }
function RaceRecords({ stats }: { stats: RaceHighlights }) {
  const { targeted, steady, twist } = stats
  const climb = twist.kind==='climb'
  const cards = [
    { title:'Na celowniku', symbol:'◎', type:'target', value:targeted.value, unit:quantity(targeted.value,times),
      people:targeted.people.map((name)=>({name, detail:null})), description:'Najwięcej kart ruchu skierowanych przez innych graczy.' },
    { title:'Niewzruszony', symbol:'⚓', type:'anchor', value:steady.value, unit:quantity(steady.value,fields),
      people:steady.people.map((name)=>({name, detail:null})), description:'Najmniejsza suma zmian pozycji z sześciu rund.' },
    { title:'Plot twist', symbol:'ϟ', type:'twist', value:climb ? `+${twist.value}` : twist.value,
      unit:climb ? quantity(twist.value,{one:'miejsce',few:'miejsca',other:'miejsc'}) : quantity(twist.value,fields),
      people:twist.kind==='climb' ? twist.people.map(({name,from,to})=>({name,detail:`${from}. → ${to}.`}))
        : twist.people.map(({name,delta,round})=>({name,detail:twist.value ? `${signedPosition(delta)} · runda ${round}` : null})),
      description:climb ? 'Największy awans po ostatniej rundzie, z uwzględnieniem wyniku sojusznika.'
        : twist.kind==='last_move' ? 'Największa zmiana pozycji w ostatniej rundzie.'
        : twist.value ? 'Największa zmiana pozycji w jednej rundzie całej gry.' : 'W każdej rundzie wszystkie zmiany pozycji netto wyniosły zero.' },
  ]
  return <section className="race-records" aria-label="Co za wyścig!">
    <h3>Co za <em>wyścig!</em></h3>
    <div className="race-record-grid">{cards.map(({title,symbol,type,value,unit,people,description})=><article key={type} data-record={type}>
      <header><span aria-hidden="true">{symbol}</span><h4>{title}</h4></header>
      <p className="race-record-value"><strong>{value}</strong><span>{unit}</span></p>
      <ul data-many={people.length>7}>{people.map(({name,detail})=><li key={name}><strong>{name}</strong>{detail && <span>{detail}</span>}</li>)}</ul>
      <p className="race-record-description">{description}</p>
    </article>)}</div>
  </section>
}

function RaceFinal({ game, snapshot, tv }: { game: GameSnapshot; snapshot: RaceSnapshot; tv: boolean }) {
  const [recap,setRecap] = useState(false)
  const { phase } = game
  const summary = phase==='race_summary'
  const ranking = phase==='completed'
  if (tv && summary) return <div className="race-final-spread">
    <RaceClassification roster={snapshot.roster} ranking={false}/>
    {snapshot.highlights && <RaceRecords stats={snapshot.highlights}/>}
  </div>
  const showStats = snapshot.highlights && (tv && phase==='race_highlights' || summary && recap)
  return <>
    {summary && snapshot.highlights && <div className="race-recap-actions" role="group" aria-label="Widok podsumowania">
      <button type="button" aria-pressed={!recap} onClick={()=>setRecap(false)}>Klasyfikacja</button>
      <button type="button" aria-pressed={recap} onClick={()=>setRecap(true)}>Co za wyścig!</button>
    </div>}
    {showStats ? <RaceRecords stats={snapshot.highlights!}/> :
      <RaceClassification roster={snapshot.roster} ranking={ranking}/>}
    {!tv && snapshot.history && <ActionDisclosure title="Historia ruchów"><Moves snapshot={snapshot}/></ActionDisclosure>}
  </>
}

export function RacePresentation({ game,snapshot,clock,tv }: { game:GameSnapshot; snapshot:RaceSnapshot; clock: ServerClock | null; tv:boolean }) {
  const {phase,round} = game
  const final = phase.startsWith('race_') && phase!=='race_allies' || phase==='completed'
  const pending = game.readiness?.filter(({submitted})=>!submitted) ?? []
  const ally = snapshot.roster.find(({id})=>id===snapshot.own?.ally)
  const board = phase==='voting' || phase==='negotiation' || phase==='revealed' || phase==='race_positions'
  const label = phase==='voting' ? (game.rulesVersion>=2 ? 'Rozmowy i wybór ruchu' : 'Zatwierdzanie ruchu')
    : phase==='rules' && game.rulesVersion>=2 ? 'Zasady i tajny sojusznik'
      : phase==='race_highlights' ? 'Ciekawostki finału' : phaseLabels[phase]
  return <section className={tv?'race-stage race-stage--tv':'race-stage race-stage--phone'} aria-label="Środkowy Wyścig" data-phase={phase}>
    <header className="race-head">
      <div><h2>Środkowy <em>Wyścig</em></h2><p>{game.paused && 'Pauza · '}{round && !final && `Runda ${round.number} / 6 · `}{label}</p></div>
      {(game.timerEnd || game.paused) && <GameClock deadline={game.timerEnd} remainingMs={game.timerRemainingMs} clock={clock}/>}
      {tv && (phase==='voting'||phase==='revealed') && round && round.eligible>0 && <div className="race-ready">
        <strong>{round.submitted} <span>/ {round.eligible}</span></strong>
        <label>Zatwierdzone ruchy <progress value={round.submitted} max={round.eligible}/></label>
      </div>}
    </header>
    {phase==='rules' && tv && <RaceRules/>}
    {!tv && ally && <p className={`race-ally${phase==='rules'?' race-ally--opening':''}`}>
      {phase==='rules' && <span className="race-ally-emblem" aria-hidden="true">◆</span>}
      Twój tajny sojusznik <strong>{ally.name}</strong>
      {phase==='rules' && <span>Punkty za miejsce sojusznika doliczą się do Twoich.</span>}</p>}
    {tv && phase==='voting' && pending.length>0 && <p className="race-waiting"><strong>Czekamy na</strong> {pending.map(({name})=>name).join(', ')}</p>}
    {tv && board && snapshot.roster.length>0 && <RaceBoard roster={snapshot.roster} moving={phase==='revealed'}
      finalTrack={phase==='race_positions'}/>}
    {!tv && phase==='revealed' && <p className="race-card-hint">Ruchy tej rundy zostały rozliczone.</p>}
    {final && (!tv || phase!=='race_positions') && <RaceFinal key={phase} game={game} snapshot={snapshot} tv={tv}/>}
  </section>
}

