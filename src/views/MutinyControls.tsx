import { useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import type { GameSnapshot } from '../domain/engine'
import { expeditions, mutinyDecisions } from '../domain/mutiny'
import type { Expedition } from '../domain/mutiny'
import { LobbyErrorNotice } from '../ui/LobbyFeedback'
import { ExpeditionLabel } from '../ui/MutinyPresentation'
import { ShowFact, ShowIcon } from '../ui/ShowStage'

export function MutinyControls({ game, client, tournament, disabled, refresh }: {
  game:GameSnapshot; client:LobbyClient; tournament:string; disabled:boolean; refresh:()=>void
}) {
  const [picked,setPicked]=useState('')
  const mutation=useAction()
  const {mutiny,round,phase}=game
  const own=mutiny?.own
  if(!own || !mutiny || !round || phase==='completed' || phase==='mutiny_summary') return null

  const kind=mutinyDecisions[phase as keyof typeof mutinyDecisions]
  const ship=mutiny.ships.find(({captain})=>captain===own.ship)
  const enabled=own.canDecide && !game.paused && !disabled && !mutation.pending
  const choiceName=kind==='expedition' ? expeditions[own.choice as Expedition]?.name
    : kind==='recruit' ? mutiny.ships.find(({captain})=>captain===own.choice)?.name
      : own.choice==='mutiny' ? 'Bunt' : 'Lojalność'

  return <section className="panel mutiny-controls" aria-label="Twoja decyzja na statku">
    <div className="mutiny-role"><strong>{own.captain?'Kapitan':'Marynarz'}</strong>
      <ShowFact icon="raids" value={`${own.cards} / 2`} label="pozostałe karty buntu"/>
    </div>
    {own.choice && <p role="status">Decyzja zapisana · <strong>{choiceName}</strong></p>}
    {!own.choice && !own.canDecide && <p>{phase==='mutiny_expedition' ? 'Kapitanowie wybierają wyprawy.'
      : phase==='mutiny_recruit' && own.captain ? 'Należysz do swojego statku. Czekasz na wybory marynarzy.'
      : phase==='mutiny_vote' && own.captain ? 'Czekasz na decyzje załóg.'
      : phase==='mutiny_vote' && !ship?.sailed ? 'Twój statek nie wypłynął.'
      : phase==='mutiny_vote' && own.cards===0 ? 'Karty buntu wykorzystane. Pozostajesz lojalny.' : 'Sprawdź załogę i wyniki wyprawy.'}</p>}
    {own.canDecide && kind && <form className="form-stack" onSubmit={(event)=>{
      event.preventDefault()
      if(!enabled || !picked) return
      void mutation.run(JSON.stringify([round.id,kind,picked]),(request)=>lobbyRpc(client,'game25_mutiny_decide',{
        p_tournament:tournament,p_game:game.id,p_round:round.id,p_request:request,p_kind:kind,p_value:picked,
      })).finally(refresh)
    }}>
      {kind==='expedition' && Object.keys(expeditions).map((code)=><button type="button" className="mutiny-pick" key={code}
        data-expedition={code} aria-pressed={picked===code} disabled={!enabled} onClick={()=>setPicked(code)}>
        <ExpeditionLabel code={code as Expedition}/>
      </button>)}
      {kind==='recruit' && mutiny.ships.map(({captain,name,expedition,seat})=><button type="button" className="mutiny-pick" key={captain}
        data-expedition={expedition} aria-pressed={picked===captain} disabled={!enabled} onClick={()=>setPicked(captain)}>
        <strong>Statek {seat} · {name}</strong>{expedition && <ExpeditionLabel code={expedition}/>}
      </button>)}
      {kind==='vote' && <div className="mutiny-vote-options">
        <button type="button" className="mutiny-pick" aria-pressed={picked==='loyal'} disabled={!enabled} onClick={()=>setPicked('loyal')}>
          <ShowIcon name="shield"/><strong>Lojalność</strong><span>Zachowaj kartę buntu.</span></button>
        <button type="button" className="mutiny-pick" data-expedition="cursed" aria-pressed={picked==='mutiny'} disabled={!enabled} onClick={()=>setPicked('mutiny')}>
          <ShowIcon name="flag"/><strong>Bunt</strong><span>Zużyj jedną kartę buntu.</span></button>
      </div>}
      <button className="button" disabled={!enabled || !picked}>Zatwierdź decyzję</button>
    </form>}
    <LobbyErrorNotice error={mutation.error}/>
  </section>
}
