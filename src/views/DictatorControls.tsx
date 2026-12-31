import { useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import { abilities, dictatorRoleGoal, factionNames, lawNames, observationName, roleNames } from '../domain/dictator'
import type { DictatorAction, DictatorOwn, DictatorSnapshot } from '../domain/dictator'
import type { GameSnapshot } from '../domain/engine'
import { ActionDialog, ActionDisclosure } from '../ui/ActionDisclosure'
import { FinalBallotRules } from '../ui/DictatorFinale'
import { LobbyErrorNotice } from '../ui/LobbyFeedback'

type DecisionProps = {
  game: GameSnapshot; snapshot: DictatorSnapshot; own: DictatorOwn; locked: boolean; name: (id: string) => string
  submit: (request: string, action: DictatorAction, value: string) => Promise<{ ok: boolean }>
}

function GovernmentDecision({ game, snapshot, own, locked, name, submit }: DecisionProps) {
  const decision = useAction()
  const [picked, setPicked] = useState('')
  const modern = game.rulesVersion >= 3
  const actions: Partial<Record<typeof game.phase, DictatorAction>> = {
    negotiation: modern ? 'nominate' : 'plan', dict_nominate: 'nominate', dict_vote: 'vote',
    dict_discard: 'discard', dict_enact: modern ? 'discard_deputy' : 'enact', dict_final_vote: 'identify',
  }
  const action = actions[game.phase]
  if (!action) return null
  if (game.phase === 'dict_vote' && modern && !own.canDecide && own.choice === null) {
    return <p className="dict-phone-note" role="status">Pozostali uczestnicy głosują nad Waszą kandydaturą.</p>
  }
  if (!own.canDecide && own.choice === null) return null

  const isCard = action === 'discard' || action === 'discard_deputy' || action === 'enact'
  const isNomination = action === 'plan' || action === 'nominate'
  const choice = isNomination ? (own.candidates.includes(picked) ? picked : snapshot.deputy ?? '') : picked
  const labels: Partial<Record<DictatorAction, string>> = {
    plan: 'Zapisz plan nominacji', nominate: modern ? 'Nominuj i rozpocznij głosowanie' : 'Zatwierdź nominację',
    discard: modern ? 'Odrzuć wybraną ustawę' : 'Odrzuć kartę', discard_deputy: 'Odrzuć wybraną ustawę', enact: 'Uchwal ustawę',
  }
  const prompt = action === 'nominate' && modern ? 'Zatwierdzenie nominacji kończy negocjacje i rozpoczyna głosowanie. Kontynuować?'
    : isCard ? modern ? 'Odrzucić wybraną ustawę?' : 'Zatwierdzić wybraną kartę?' : null
  return <section className="panel panel-stack dict-phone-decision" aria-label="Decyzja polityczna">
    {own.choice !== null ? <p role="status">Decyzja zapisana.</p> : <form className="form-stack" onSubmit={(event) => {
      event.preventDefault()
      if (choice && (!prompt || window.confirm(prompt))) {
        void decision.run(JSON.stringify([action, choice]), (request) => submit(request, action, choice))
      }
    }}>
      {action === 'identify' && <p>Wskaż osobę, która Twoim zdaniem jest Dyktatorem.</p>}
      {(isNomination || action === 'identify') && <label>{action === 'identify' ? 'Wskaż Dyktatora' : 'Wybierz Zastępcę'}
        <select value={choice} onChange={(event) => setPicked(event.target.value)} disabled={locked || decision.pending}>
          <option value="">Wybierz osobę</option>
          {own.candidates.map((id) => <option key={id} value={id}>{name(id)}</option>)}
        </select>
      </label>}
      {action === 'vote' && <div className="dict-law-cards">
        <button type="button" className="dict-card" data-law="democrat" aria-pressed={picked === 'yes'} onClick={() => setPicked('yes')} disabled={locked || decision.pending}>ZA</button>
        <button type="button" className="dict-card" data-law="fascist" aria-pressed={picked === 'no'} onClick={() => setPicked('no')} disabled={locked || decision.pending}>PRZECIW</button>
      </div>}
      {isCard && <div className="dict-law-cards dict-phone-hand" aria-label="Twoje karty ustaw">
        {own.hand.map(({ index, law }) => <button key={index} type="button" className="dict-card" data-law={law}
          aria-pressed={choice === String(index)} disabled={locked || decision.pending} onClick={() => setPicked(String(index))}>
          {lawNames[law]}{choice === String(index) && action !== 'enact' && <small>Do odrzucenia</small>}
        </button>)}
      </div>}
      {action === 'discard_deputy' && <p className="muted">Druga ustawa zostanie automatycznie uchwalona.</p>}
      <button className="button" disabled={locked || decision.pending || !choice}>{labels[action] ?? 'Zatwierdź głos'}</button>
    </form>}
    {action === 'identify' && <FinalBallotRules />}
    <LobbyErrorNotice error={decision.error} />
  </section>
}

const abilityIcons = { detective: '⌕', doctor: '+', politician: '⚖', agent: '◎' } as const

export function DictatorControls({ client, tournament, participant, game, disabled, refresh }: {
  client: LobbyClient; tournament: string; participant: string; game: GameSnapshot; disabled: boolean; refresh: () => void
}) {
  const snapshot = game.dictator
  const own = snapshot?.own
  const ability = useAction()
  const [target, setTarget] = useState('')
  const [pendingProof, setPendingProof] = useState<{ round: number; target: string } | null>(null)
  if (!snapshot || !own) return null
  const locked = disabled || game.paused
  const abilityRole = own.role in abilityIcons ? own.role as keyof typeof abilityIcons : null
  const abilityName = abilities[own.role]
  const targets = snapshot.roster.filter(({ id }) =>
    (own.role === 'doctor' || id !== participant)
    && (own.role !== 'agent' && own.role !== 'detective' || !own.actions.some((entry) => entry.target === id)))
  const name = (id: string) => snapshot.roster.find((person) => person.id === id)?.name ?? ''
  const round = game.round?.number
  const proof = pendingProof && own.actions.find((entry) => entry.target === pendingProof.target && entry.round === pendingProof.round)
  const abilityError = proof && ability.error && ['connection', 'offline', 'server'].includes(ability.error.code) ? null : ability.error
  const usedThisRound = own.actions.some((entry) => entry.round === round)
  const repeatNextRound = usedThisRound && (own.role === 'detective' || own.role === 'doctor' || own.role==='agent' && game.rulesVersion>=4)
  const exhausted = own.role === 'politician' && own.actions.length > 0 || targets.length === 0
  const available = own.abilityAvailable && !exhausted
  const status = available ? 'Zdolność dostępna'
    : exhausted ? 'Zdolność wykorzystana · brak kolejnych użyć'
    : repeatNextRound ? 'Wykorzystana w tej rundzie · kolejne użycie w następnej rundzie'
    : game.paused ? 'Konkurencja jest wstrzymana' : 'Dostępna w trakcie tworzenia rządu'
  const modern = game.rulesVersion >= 3

  async function submit(request: string, action: DictatorAction, value: string) {
    if (!snapshot) return { ok: false }
    try {
      return await lobbyRpc(client, 'game25_dictator_decide', {
        p_tournament: tournament, p_game: game.id, p_turn: snapshot.turn, p_phase: game.phase,
        p_request: request, p_action: action, p_value: value,
      })
    } finally {
      refresh()
    }
  }

  return <>
    <GovernmentDecision key={`${snapshot.turn}:${game.phase}`} game={game} snapshot={snapshot} own={own}
      locked={locked} name={name} submit={submit} />
    {modern && <ActionDisclosure title={`Twoja rola: ${roleNames[own.role]}`} icon="♙" status={factionNames[own.faction]}>
      <p>{dictatorRoleGoal(own.role, game.rulesVersion)}</p>
    </ActionDisclosure>}
    {modern && own.known.length > 0 && <ActionDisclosure title="Twoi sojusznicy" icon="◇">
      <ul>{own.known.map(({ id, role }) => <li key={id}>{name(id)} · {roleNames[role]}</li>)}</ul>
    </ActionDisclosure>}
    {abilityRole && abilityName && <ActionDisclosure title={abilityName} icon={abilityIcons[abilityRole]} status={status}>
      {available && <form className="form-stack" onSubmit={(event) => {
        event.preventDefault()
        if (round && target && window.confirm(`Zatwierdzić zdolność wobec osoby „${name(target)}”?`)) {
          setPendingProof({ round, target })
          void ability.run(JSON.stringify([round, target]), (request) => submit(request, 'ability', target))
        }
      }}>
        <label>Cel zdolności<select value={target} onChange={(event) => setTarget(event.target.value)} disabled={locked || ability.pending}>
          <option value="">Wybierz osobę</option>
          {targets.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select></label>
        <button className="button" disabled={locked || ability.pending || !target}>Zatwierdź zdolność</button>
      </form>}
      <LobbyErrorNotice error={abilityError} />
    </ActionDisclosure>}
    {own.role === 'detective' && <ActionDisclosure title="Moje śledztwa" icon="▤" status={`${own.actions.length} · zapisane wyniki`}>
      {own.actions.length ? <ul>{own.actions.map(({ target, round, result }) =>
        <li key={target}><strong>Runda {round} · {name(target)}</strong> · {result && observationName(result)}</li>)}</ul>
        : <p>Nie masz jeszcze zapisanych śledztw.</p>}
    </ActionDisclosure>}
    {proof && <ActionDialog title={own.role === 'detective' ? 'Wynik śledztwa' : 'Zdolność zapisana'} close={() => {
      setPendingProof(null)
      setTarget('')
      ability.clearError()
    }}>
      <p className="dict-proof-person">{name(proof.target)}</p>
      {proof.result ? <strong className="dict-proof-result" data-observation={proof.result}>{observationName(proof.result)}</strong>
        : <p>Decyzja została zatwierdzona w rundzie {proof.round}.</p>}
    </ActionDialog>}
  </>
}
