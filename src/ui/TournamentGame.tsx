import type { ServerClock } from '../domain/server-clock'
import { appConfig } from '../config/app'
import { COLORS, minorityHasCombinedRound } from '../domain/engine'
import type { BallotColor, GameSnapshot, Phase, PublishedRound, RankingEntry } from '../domain/engine'
import { MarketPresentation } from './MarketPresentation'
import { DictatorPresentation } from './DictatorPresentation'
import { RacePresentation } from './RacePresentation'
import { MutinyPresentation } from './MutinyPresentation'
import { racePhases } from '../domain/race'
import { mutinyPhases } from '../domain/mutiny'
import { dictatorPhases } from '../domain/dictator'
import { ShowHeader, ShowIntro, ShowProgress } from './ShowStage'

export const colorLabels: Record<BallotColor, string> = { red: 'Czerwona', blue: 'Niebieska', green: 'Zielona' }
export const phaseLabels: Record<Phase, string> = {
  ...dictatorPhases, ...racePhases, ...mutinyPhases,
  rules: 'Zasady', negotiation: 'Negocjacje', voting: 'Głosowanie', closed: 'Głosowanie zamknięte',
  revealed: 'Wyniki rundy', market_summary: 'Klasyfikacja i ujawnienie SEKRETÓW', reward: 'Wybór nagrody',
  completed: 'Wyniki konkurencji', cancelled: 'Konkurencja anulowana',
}

export function DecisionReadiness({ entries, showTotal = true }: { entries: GameSnapshot['readiness']; showTotal?:boolean }) {
  if (!entries?.length) return null
  return <section aria-label="Gotowość uczestników" className="decision-readiness">
    {showTotal && <p>Zatwierdzone decyzje {entries.filter(({ submitted }) => submitted).length} / {entries.length}</p>}
    <ul>{entries.map(({ id, name, submitted }) => <li key={id} data-ready={submitted}>
      <span aria-label={submitted ? 'Zatwierdzono' : 'Oczekuje'}>{submitted ? '✓' : '–'}</span> {name}
    </li>)}</ul>
  </section>
}

const pointsFormat = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function rankingPoints(units: number): string {
  return pointsFormat.format(units / 360360)
}

function RankingTable({ entries, internal = false, ownId }: {
  entries: readonly (RankingEntry & { readonly score?: number })[]; internal?: boolean; ownId?: string
}) {
  if (!entries.length) return <p className="muted">Brak sklasyfikowanych uczestników.</p>
  return (
    <table className="roster ranking-table">
      <thead><tr><th scope="col">Miejsce</th><th scope="col">Uczestnik</th>{internal && <th scope="col">Wynik gry</th>}<th scope="col">Punkty rankingowe</th></tr></thead>
      <tbody>{entries.map((entry) => (
        <tr key={entry.id} className={entry.id === ownId ? 'ranking-self' : undefined}><td>{entry.place}</td>
          <th scope="row" title={entry.name}>{entry.name}</th>{internal && <td>{entry.score}</td>}
          <td>{internal && '+'}{rankingPoints(entry.units)}</td></tr>
      ))}</tbody>
    </table>
  )
}

export function RankingTableView({ entries, internal = false, twoColumns = false, ownId }: {
  entries: readonly (RankingEntry & { readonly score?: number })[]; internal?: boolean; twoColumns?: boolean; ownId?: string
}) {
  if (!twoColumns || entries.length < 2) return <RankingTable entries={entries} internal={internal} ownId={ownId} />
  const cut = Math.ceil(entries.length / 2)
  return (
    <div className="tv-ranking-columns">
      <RankingTable entries={entries.slice(0, cut)} internal={internal} />
      <RankingTable entries={entries.slice(cut)} internal={internal} />
    </div>
  )
}

export function RankingPanel({ entries, final = false, tv = false, ownId }: {
  entries: readonly RankingEntry[]; final?: boolean; tv?: boolean; ownId?: string
}) {
  const podium = final ? [1, 2, 3].map((place) => ({ place, entries: entries.filter((entry) => entry.place === place) }))
    .filter((position)=>position.entries.length>0) : []
  return (
    <section className={`panel panel-stack show-ranking${tv ? ' show-ranking--tv' : ''}`}
      data-final={final} aria-label={final ? 'Finał turnieju' : 'Ranking generalny'}>
      <header className="show-ranking-head">{tv && <span className="show-wordmark">{appConfig.name}</span>}
        <h2>{final ? 'Finał turnieju' : 'Ranking generalny'}</h2>
        {final && podium.length>0 && <p>{podium[0].entries.length===1 ? 'Zwycięzca turnieju' : 'Współzwycięzcy turnieju'}</p>}
      </header>
      {final && podium.length>0 && <div className="podium show-podium" data-groups={podium.length}>{podium.map(({ place, entries }) => (
        <section key={place} data-place={place} aria-label={`Miejsce ${place}`}>
          <h3><span>{place}</span><small>Miejsce{entries.length>1 ? ' ex aequo' : ''}</small></h3>
          <ul data-many={entries.length>4}>{entries.map((entry) => <li key={entry.id} data-own={entry.id===ownId}>
            <span>{entry.name}</span><strong>{rankingPoints(entry.units)} <small>pkt</small></strong></li>)}</ul>
        </section>
      ))}</div>}
      <RankingTableView entries={entries} twoColumns={tv} ownId={ownId} />
    </section>
  )
}

export function gamePhaseLabel(game: GameSnapshot) {
  return game.phase === 'voting' && minorityHasCombinedRound(game) ? 'Rozmowy i głosowanie' : phaseLabels[game.phase]
}

function RoundCard({ round }: { round: PublishedRound }) {
  const { counts, winner, pointsPerWinner, validVotes } = round.result
  return (
    <section className="round-card" aria-label={round.number === 0 ? 'Wynik rundy próbnej' : `Wynik rundy ${round.number}`}>
      <h3>{round.number === 0 ? 'Runda próbna' : `Runda ${round.number}`}</h3>
      <dl className="team-results">{COLORS.map((color) => (
        <div key={color} data-team={color}><dt>{colorLabels[color]}</dt><dd>{counts[color]}</dd></div>
      ))}</dl>
      <p className="round-winner">{winner ? `Wygrywa drużyna ${colorLabels[winner].toLowerCase()} · ${pointsPerWinner} pkt na osobę` : 'Brak zwycięzcy · 0 pkt'}</p>
      <p className="muted">Ważne głosy {validVotes}{winner && ` · Punkty drużyny ${counts[winner] * pointsPerWinner}`}</p>
      {round.reason && <p className="muted">Powód zamknięcia głosowania: {round.reason}</p>}
    </section>
  )
}

export function GameHistory({ game, ownId }: { game: GameSnapshot; ownId?: string }) {
  return (
    <div className="panel-stack">
      {game.standings && <RankingTable entries={game.standings} internal ownId={ownId} />}
      {game.rounds.map((round) => <RoundCard key={round.number} round={round} />)}
    </div>
  )
}

function MinorityShow({ game, clock }: { game:GameSnapshot; clock: ServerClock | null }) {
  const { phase, round } = game
  const revealed = phase==='revealed' ? game.rounds.find(({number})=>number===round?.number) : undefined
  const winner = revealed?.result.winner
  const showClock = phase==='negotiation' || phase==='voting' || Boolean(game.automatic && (game.timerEnd || game.paused))
  const roundLabel = round && (round.number===0 ? 'Runda próbna' : `Runda ${round.number} z ${game.config.rounds}`)
  return <section className="minority-stage--tv" data-phase={phase} aria-label="Mniejszość">
    <ShowHeader title="Mniejszość" phase={gamePhaseLabel(game)} round={roundLabel} game={game} clock={clock} showClock={showClock}
      progress={(phase==='voting'||phase==='closed') && round && <ShowProgress submitted={round.submitted} total={round.eligible}/>}/>
    {phase==='rules' ? <ShowIntro className="minority-intro" title={<>Nie idź <em>za tłumem.</em></>}
      visual={<div className="minority-orbits" aria-hidden="true">{COLORS.map((color)=><i key={color} data-team={color}/>)}</div>}
      items={[
        {mark:'●',title:'Wybierz jeden z trzech kolorów.'},
        {mark:'◒',title:'Najmniej liczna grupa zdobywa punkty.'},
        {mark:'+',title:'Im mniej osób w zwycięskiej grupie, tym większa nagroda.'},
        {mark:'◉',title:'Pięć rund. Pięć okazji, żeby przechytrzyć pozostałych.'},
      ]}/> : phase==='completed' && game.standings
      ? <RankingTableView entries={game.standings} internal twoColumns/>
      : <section className="minority-round-stage" aria-label={revealed ? (round?.number===0 ? 'Wynik rundy próbnej' : `Wynik rundy ${round?.number}`) : 'Trzy drużyny'}>
        {revealed && <div className="minority-verdict" data-team={winner || undefined}>
          <strong>{winner ? `Wygrywa drużyna ${colorLabels[winner].toLowerCase()}` : 'Brak zwycięzcy'}</strong>
          <span>{winner ? `+${revealed.result.pointsPerWinner} pkt na osobę` : '0 pkt'}</span>
        </div>}
        <div className="minority-teams" key={revealed ? `revealed-${revealed.number}` : 'options'}>
          {COLORS.map((color)=><article key={color} data-team={color} data-winner={color===winner}>
            <h3>{colorLabels[color]}</h3>
            {revealed ? <>
              <strong className="minority-count">{revealed.result.counts[color]}</strong>
              <div className="minority-units" aria-hidden="true">
                {Array.from({ length:revealed.result.counts[color] },(_,i)=><i key={i}/>)}
              </div>
            </> : <strong className="minority-mark" aria-hidden="true"/>}
          </article>)}
        </div>
        {phase==='voting' && <DecisionReadiness entries={game.readiness} showTotal={false}/>}
        {revealed && <div className="minority-round-footer"><p>Ważne głosy <strong>{revealed.result.validVotes}</strong></p>
          {revealed.reason && <p>{revealed.reason}</p>}
        </div>}
      </section>}
  </section>
}

export function GamePresentation({ game, clock, tv = false, ownId }: { game: GameSnapshot; clock: ServerClock | null; tv?: boolean; ownId?: string }) {
  if (game.key === 'dictator' && game.dictator) return <DictatorPresentation game={game} snapshot={game.dictator} clock={clock} tv={tv} />
  if (game.key === 'race' && game.race) return <RacePresentation game={game} snapshot={game.race} clock={clock} tv={tv} />
  if (game.key === 'mutiny' && game.mutiny) return <MutinyPresentation game={game} snapshot={game.mutiny} clock={clock} tv={tv} ownId={ownId} />
  if (game.key === 'market' && game.market) return <MarketPresentation game={game} market={game.market} clock={clock} tv={tv} ownId={ownId} />
  if(tv && game.key==='minority') return <MinorityShow key={`${game.id}:${game.phase}:${game.round?.id}`} game={game} clock={clock}/>
  const currentRound = game.rounds.find(({ number }) => number === game.round?.number)
  const showClock = game.phase === 'negotiation' || game.phase === 'voting' || Boolean(game.automatic && (game.timerEnd || game.paused))
  return (
    <section className="panel panel-stack game-presentation" data-phase={game.phase} aria-label="Mniejszość">
      <ShowHeader title="Mniejszość" phase={gamePhaseLabel(game)} game={game} clock={clock} showClock={showClock}
        round={game.round && (game.round.number===0 ? 'Runda próbna' : `Runda ${game.round.number} z ${game.config.rounds}`)}/>
      {(game.phase === 'voting' || game.phase === 'closed') && game.round && <p>Oddane głosy {game.round.submitted} / {game.round.eligible}</p>}
      {game.reason && <p className="muted">{game.reason}</p>}
      {game.phase === 'revealed' && currentRound && <RoundCard round={currentRound} />}
      {game.phase === 'completed' && <GameHistory game={game} ownId={ownId} />}
    </section>
  )
}
