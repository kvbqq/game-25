import type { TimedEngineSnapshot } from '../data/engine-hooks'
import { estimatedServerTime, monotonicNow } from '../domain/server-clock'
import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { appConfig } from '../config/app'
import { finaleScene, finaleScenes } from '../domain/finale'
import type { FinaleScene } from '../domain/finale'
import type { RankingEntry } from '../domain/engine'
import { rankingPoints, RankingPanel } from './TournamentGame'

export function useFinaleScene(state: TimedEngineSnapshot | undefined, finished: boolean) {
  const [now, setNow] = useState(() => monotonicNow())
  const { finale, ranking, serverNow, clock = null } = state ?? {}
  const scenes = useMemo(() => finaleScenes(ranking ?? []), [ranking])
  const frame = finaleScene(scenes, finale, Math.max(estimatedServerTime(clock, now), serverNow ? Date.parse(serverNow) : 0))
  const active = finished && Boolean(finale && !finale.skippedAt) && frame.scene.kind !== 'ranking'
  useEffect(() => {
    if (!active || !finale) return
    const refresh = () => setNow(monotonicNow())
    const next = window.setInterval(refresh, 90)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(next)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [active, finale])
  return { ...frame, active }
}

const confetti = Array.from({ length: 42 }, (_, index) => ({
  left: `${(index * 37) % 100}%`,
  '--turn': `${index % 2 ? '-' : ''}${120 + index * 23}deg`,
  '--scatter': `${(index % 9 - 4) * 2.4}vw`,
  '--wait': `${index % 11 * 0.075}s`,
  '--color': ['#f6d579', '#d2f983', '#fff2c6', '#9bceff'][index % 4],
} as CSSProperties))

function FinaleMoment({ scene, age }: { scene: FinaleScene; age: number }) {
  const [delay] = useState(() => `${-Math.max(0, age)}ms`)
  const group = scene.group
  const entries = group?.entries ?? []
  const isWinner = scene.kind === 'winner'
  return <section className="grand-finale" data-scene={scene.kind} aria-label="Wielki finał"
    style={{ '--scene-delay': delay } as CSSProperties}>
    {isWinner && <div className="grand-confetti" aria-hidden="true">{confetti.map((style, index) => <i key={index} style={style}/>)}</div>}
    <div className="grand-content">
      {scene.kind === 'intro' ? <h2>Wielki finał <em>{appConfig.name}</em></h2>
        : <p className="grand-label">Wielki finał <strong>{appConfig.name}</strong></p>}
      {scene.kind === 'lower' && <>
        <h2>Klasyfikacja końcowa</h2>
        <ol className="grand-lower">
          {scene.lower?.flatMap(({ place, entries }) => entries.map(({ id, name, units }) => <li key={id} value={place}>
            <span>{place}.</span><strong>{name}</strong><b>{rankingPoints(units)} pkt</b>
          </li>))}
        </ol>
      </>}
      {scene.kind === 'tension' && <h2>A pierwsze miejsce zajmuje…</h2>}
      {group && <>
        <h2>{isWinner ? entries.length > 1 ? 'Współzwycięzcy turnieju' : 'Zwycięzca turnieju' : `Miejsce ${group.place}${entries.length > 1 ? ' ex aequo' : ''}`}</h2>
        <ul className="grand-names" data-many={entries.length > 4} data-solo={entries.length === 1}>
          {entries.map(({ id, name }) => <li key={id}>{name}</li>)}
        </ul>
        <p className="grand-points"><strong>{rankingPoints(entries[0].units)}</strong> pkt</p>
      </>}
    </div>
  </section>
}

export function TournamentFinale({ entries, scene, elapsed }: { entries: readonly RankingEntry[]; scene: FinaleScene; elapsed: number }) {
  return scene.kind === 'ranking'
    ? <RankingPanel entries={entries} final tv/>
    : <FinaleMoment key={scene.kind === 'lower' ? 'lower' : scene.start} scene={scene} age={elapsed - scene.start}/>
}
