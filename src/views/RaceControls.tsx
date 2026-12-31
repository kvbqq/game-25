import { useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import type { GameSnapshot } from '../domain/engine'
import { RACE_CARDS, cardDistance, signedPosition } from '../domain/race'
import type { RaceCard } from '../domain/race'
import { ActionDisclosure } from '../ui/ActionDisclosure'
import { LobbyErrorNotice } from '../ui/LobbyFeedback'

export function RaceControls({ game,client,tournament,participant,disabled,refresh }: {
  game:GameSnapshot; client:LobbyClient; tournament:string; participant:string; disabled:boolean; refresh:()=>void
}) {
  const race = game.race
  const own = race?.own
  const mutation = useAction()
  const [card,setCard] = useState<RaceCard>()
  const [direction,setDirection] = useState<1|-1>()
  const [target,setTarget] = useState('')
  if (!race || !own || !['rules','race_allies','negotiation','voting','revealed'].includes(game.phase)) return null
  const round = game.round
  const name = (id: string) => race.roster.find((person)=>person.id===id)?.name ?? '—'
  const used = new Set(own.moves.map((move)=>move.card))
  const saved = own.moves.find((move)=>move.round===round?.number)
  const phaseAllows = game.phase==='voting' && Boolean(round) && !saved
  const locked = !phaseAllows || game.paused || disabled || mutation.pending
  const destination = card && card<=3 ? participant : target
  return <section className="panel panel-stack race-controls" aria-label="Twój ruch">
    {saved && <p role="status">Ruch zapisany · {saved.target===participant ? 'Twój ruch' : name(saved.target)} {signedPosition(cardDistance(saved.card)*saved.direction)}
      {game.phase==='voting' && ' · Czekamy na pozostałych.'}</p>}
    <form className="form-stack" onSubmit={(event)=>{
      event.preventDefault()
      if (locked || !round || !card || !direction || !destination) return
      void mutation.run(JSON.stringify([round.id,card,direction,destination]),(request)=>lobbyRpc(client,'game25_race_move',{
        p_tournament:tournament,p_game:game.id,p_round:round.id,p_request:request,p_card:card,p_direction:direction,p_target:destination,
      })).finally(refresh)
    }}>
      {['Ruch własny','Ruch innego gracza'].map((title,index)=><fieldset key={title} className="race-cards" data-other={index===1}>
        <legend>{title}</legend>
        {RACE_CARDS.slice(index*3,index*3+3).map((value)=><button type="button" key={value} aria-pressed={card===value}
          data-used={used.has(value)}
          disabled={locked||used.has(value)} onClick={()=>setCard(value)}>
          ±{cardDistance(value)}{used.has(value) && <small>Zużyta</small>}</button>)}
      </fieldset>)}
      {game.phase==='rules' && <p className="race-card-hint">Karty odblokują się w pierwszej rundzie.</p>}
      {phaseAllows && <>
        <div className="race-direction" aria-label="Kierunek">
          <button type="button" disabled={locked} aria-pressed={direction===-1} onClick={()=>setDirection(-1)}>Do tyłu</button>
          <button type="button" disabled={locked} aria-pressed={direction===1} onClick={()=>setDirection(1)}>Do przodu</button>
        </div>
        {card && card>3 && <label>Przesuń uczestnika<select value={target} disabled={locked} onChange={(event)=>setTarget(event.target.value)}>
          <option value="">Wybierz osobę</option>{race.roster.filter(({id})=>id!==participant)
            .map(({id,name,position})=><option key={id} value={id}>{name} · {signedPosition(position)}</option>)}
        </select></label>}
        {card && direction && destination && <p>{destination===participant ? 'Twój ruch' : name(destination)} · {signedPosition(direction*cardDistance(card))}</p>}
        <button className="button" disabled={locked||!card||!direction||!destination}>Zatwierdź ruch</button>
      </>}
    </form>
    <LobbyErrorNotice error={mutation.error}/>
    {own.moves.length>0 && <ActionDisclosure title="Moje ruchy">
      <ul>{own.moves.map((move)=><li key={move.round}>Runda {move.round} · {move.target===participant ? 'Ruch własny' : name(move.target)}
        {' · '}{signedPosition(move.direction*cardDistance(move.card))}</li>)}</ul>
    </ActionDisclosure>}
  </section>
}
