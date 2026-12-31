import type { ServerClock } from '../domain/server-clock'
 import type { GameSnapshot } from '../domain/engine'
import { expeditions, mutinyDecisions, mutinyOutcomes } from '../domain/mutiny'
import type { Expedition, MutinyShip, MutinySnapshot } from '../domain/mutiny'
import { ActionDisclosure } from './ActionDisclosure'
import { phaseLabels, rankingPoints } from './TournamentGame'
import { ShowFact, ShowHeader, ShowIcon, ShowIntro, ShowProgress } from './ShowStage'

export function ShipSilhouette() {
  return <span className="mutiny-ship-art" aria-hidden="true"><i/><i/><i/><b/></span>
}

export function ExpeditionLabel({ code }: { code: Expedition }) {
  const {name,minimum,treasure}=expeditions[code]
  return <><strong>{name}</strong><span className="mutiny-expedition-facts">
    <ShowFact icon="chest" value={treasure} label="pkt skarbu"/>
    <ShowFact icon="people" value={minimum} label="min. osób"/>
  </span></>
}

function Rules() {
  return <ShowIntro className="mutiny-opening" title={<>Razem zdobądźcie skarb. <em>Albo przejmijcie go dla siebie.</em></>}
    visual={<ShipSilhouette/>} items={[
      {mark:'⚓',title:'W każdej z 5 rund trzy statki walczą o skarby.'},
      {mark:'♟',title:'Wybierz kapitana i pomóż skompletować załogę.'},
      {mark:'⚑',title:'Pozostań lojalny albo zorganizuj bunt.'},
      {mark:'Ⅱ',title:'Masz tylko dwie szanse na zdradę.'},
    ]}/>
}

function ShipCard({ ship, ownId }: { ship: MutinyShip; ownId?: string }) {
  const {captain,name,seat,expedition,crew,outcome,sailed,threshold,shareUnits}=ship
  return <article className="mutiny-ship" data-expedition={expedition} data-outcome={outcome} data-sailed={sailed}
    aria-label={`Statek kapitana ${name}`}>
    <header>
      <div><span className="mutiny-ship-index">Statek {seat}</span><h3>{name}</h3></div>
      <ShipSilhouette/>
    </header>
    {expedition ? <div className="mutiny-ship-expedition"><ExpeditionLabel code={expedition}/></div>
      : <p className="mutiny-ship-expedition">Wybór wyprawy</p>}
    {crew && <>
      <div className="mutiny-status">
        <strong><ShowIcon name={outcome==='seized' ? 'flag' : outcome==='defended' ? 'shield' : sailed ? 'chest' : 'people'}/>
          {outcome ? mutinyOutcomes[outcome] : sailed ? 'Wypływa' : 'Nie wypływa'}</strong>
        <span>{crew.length} os.</span>
      </div>
      {sailed && !outcome && <p className="mutiny-ship-split">
        Udział <strong>{rankingPoints(shareUnits ?? 0)} pkt</strong> · Bunt od <strong>{threshold} os.</strong>
      </p>}
      <ul className="mutiny-crew" aria-label="Załoga">{crew.map((person)=><li key={person.id}
        data-decision={person.decision} data-own={person.id===ownId}>
        <strong>{person.name}{person.id===captain && <small>Kapitan</small>}</strong>
        {person.decision && <span>{person.decision==='mutiny'?'Bunt':'Lojalność'}</span>}
        {person.units!==null && <b>{rankingPoints(person.units)}</b>}
      </li>)}</ul>
    </>}
  </article>
}

function RoundHistory({ snapshot, ownId }: { snapshot: MutinySnapshot; ownId?: string }) {
  return <div className="mutiny-history">{snapshot.history.map(({number,ships})=>
    <ActionDisclosure key={number} title={`Wyprawy · runda ${number}`}>
      <div className="mutiny-fleet">{ships.map((ship)=><ShipCard key={ship.captain} ship={ship} ownId={ownId}/>)}</div>
    </ActionDisclosure>)}</div>
}

function Finale({ snapshot, tv, ownId }: { snapshot: MutinySnapshot; tv: boolean; ownId?: string }) {
  const leaders=snapshot.standings?.filter(({place})=>place===1) ?? []
  const records = [
    {key:'traitor', title:'Największy zdrajca', explanation:'Najwięcej udanych buntów.', empty:'Żaden bunt się nie powiódł.', icon:'⚑'},
    {key:'pirate', title:'Król piratów', explanation:'Największy indywidualny łup z jednej wyprawy.', empty:'Nikt nie zdobył skarbu.', icon:'◆'},
    {key:'cursed', title:'Przeklęty marynarz', explanation:'Najwięcej wypraw, które nie doszły do skutku.', empty:'Wszystkie statki wypłynęły.', icon:'⚓'},
  ] as const
  return <div className="mutiny-finale">
    {leaders.length>0 && <p className="mutiny-winner">{leaders.length===1 ? `Wygrywa ${leaders[0].name}` :
      `Pierwsze miejsce ex aequo · ${leaders.length} osób`}</p>}
    <ol className="mutiny-standings" aria-label="Klasyfikacja Buntu na Statku">
      {snapshot.standings?.map(({id,name,scoreUnits,place,rankingUnits})=><li key={id} data-winner={place===1}>
        <span>{place}.</span><strong>{name}</strong><b>{rankingPoints(scoreUnits)} pkt</b>
        {rankingUnits!==null && <small>+{rankingPoints(rankingUnits)} do rankingu</small>}
      </li>)}
    </ol>
    {snapshot.records && <section className="mutiny-records" aria-label="Ciekawostki finału">
      {records.map(({key,title,explanation,empty,icon})=>{
        const record=snapshot.records?.[key]
        return <article key={key}><h3><span aria-hidden="true">{icon}</span> {title}</h3>
          <p className="mutiny-record-explanation">{explanation}</p>
          {record?.people.length ? <>
            <b>{key==='pirate'?rankingPoints(record.value)+' pkt':record.value}</b>
            <p>{record.people.join(', ')}</p>
          </> : <p>{empty}</p>}
        </article>
      })}
    </section>}
    {!tv && <ActionDisclosure title="Historia rund"><RoundHistory snapshot={snapshot} ownId={ownId}/></ActionDisclosure>}
  </div>
}

export function MutinyPresentation({ game,snapshot,clock,tv,ownId }: {
  game:GameSnapshot; snapshot:MutinySnapshot; clock: ServerClock | null; tv:boolean; ownId?:string
}) {
  const {phase,round}=game
  const final=phase==='mutiny_summary'||phase==='completed'
  const personalShip=!tv && ownId ? snapshot.ships.find(({captain,crew})=>captain===snapshot.own?.ship && crew) : undefined
  const personalLoot=personalShip?.crew?.find(({id})=>id===ownId)?.units
  return <section className={`mutiny-stage ${tv?'mutiny-stage--tv':'mutiny-stage--phone'}`} data-phase={phase} aria-label="Bunt na Statku">
    <ShowHeader className="mutiny-header" title={<>Bunt <em>na Statku</em></>} phase={phaseLabels[phase]}
      round={round && !final && `Runda ${round.number} / 5`} game={game} clock={clock}
      progress={round && phase in mutinyDecisions && <ShowProgress className="mutiny-progress" submitted={round.submitted} total={round.eligible}/>}/>
    {phase==='rules' && tv && <Rules/>}
    {final ? <Finale snapshot={snapshot} tv={tv} ownId={ownId}/> :
      tv && snapshot.ships.length>0 && <div className="mutiny-fleet" aria-label="Trzy statki">
        {snapshot.ships.map((ship)=><ShipCard key={ship.captain} ship={ship}/>)}
      </div>}
    {!final && personalShip && <div className="mutiny-personal" data-expedition={personalShip.expedition}>
      <strong>Twój statek · {personalShip.name}</strong>
      {personalShip.outcome || !personalShip.sailed ? <div className="mutiny-personal-facts">
        <span>{personalShip.outcome ? mutinyOutcomes[personalShip.outcome] : 'Statek nie wypłynął'}</span>
        {personalLoot != null && <ShowFact icon="coin" value={rankingPoints(personalLoot)} label="pkt Twojego łupu"/>}
      </div>
        : <div className="mutiny-personal-facts">
          <ShowFact icon="coin" value={rankingPoints(personalShip.shareUnits ?? 0)} label="pkt normalnego udziału"/>
          <ShowFact icon="flag" value={personalShip.threshold} label="osób do buntu"/>
        </div>}
      <ActionDisclosure title="Skład załogi"><ul className="mutiny-personal-crew" aria-label="Załoga">
        {personalShip.crew?.map(({id,name})=><li key={id}>{name}
          {id===personalShip.captain && <strong>Kapitan</strong>}</li>)}
      </ul></ActionDisclosure>
    </div>}
  </section>
}
