import type { ServerClock } from '../domain/server-clock'
 import type { ReactNode } from 'react'
import type { GameSnapshot } from '../domain/engine'
import { GameClock } from './GameClock'

export function ShowHeader({ title, phase, round, game, clock, progress, className = '', showClock }: {
  title:ReactNode; phase:ReactNode; round?:ReactNode; game:GameSnapshot; clock: ServerClock | null; progress?:ReactNode
  className?:string; showClock?:boolean
}) {
  return <header className={`show-header ${className}`}>
    <div className="show-header-title">
      <h2>{title}</h2>
      <p className="phase">{game.paused && 'Pauza · '}{phase}</p>
      {round && <p className="show-round">{round}</p>}
    </div>
    {(showClock ?? Boolean(game.timerEnd || game.paused)) &&
      <GameClock deadline={game.timerEnd} remainingMs={game.timerRemainingMs} clock={clock}/>}
    {progress}
  </header>
}

export function ShowProgress({ submitted, total, className = '' }: {
  submitted:number; total:number; className?:string
}) {
  return <div className={`show-progress ${className}`} aria-label={`Zatwierdzone decyzje ${submitted} / ${total}`}>
    <span>Zatwierdzone decyzje</span><strong>{submitted} <small>/ {total}</small></strong>
    <progress aria-label="Postęp decyzji" value={submitted} max={total || 1}/>
  </div>
}

export function ShowIntro({ title, visual, items, className = '' }: {
  title:ReactNode; visual?:ReactNode; items:readonly {mark:string; title:string}[]; className?:string
}) {
  return <section className={`show-intro ${className}`} aria-label="Zasady konkurencji">
    <div className="show-intro-feature"><h3>{title}</h3>{visual}</div>
    <ul className="show-intro-steps">{items.map((item)=><li key={item.title}>
      <span className="show-step-mark" aria-hidden="true">{item.mark}</span>
      <strong>{item.title}</strong>
    </li>)}</ul>
  </section>
}

export function ShowIcon({ name }: { name:'chest'|'people'|'coin'|'raids'|'shield'|'flag'|'lock' }) {
  return <span aria-hidden="true" className="show-icon" data-icon={name}><i/><b/></span>
}

export function ShowFact({ icon, value, label }: {
  icon:Parameters<typeof ShowIcon>[0]['name']; value:ReactNode; label:string
}) {
  return <span className="show-fact"><ShowIcon name={icon}/>
    <span><strong>{value}</strong><small>{label}</small></span>
  </span>
}
