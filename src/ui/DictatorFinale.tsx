import { factionNames, observationName, roleNames } from '../domain/dictator'
import type { DictatorRole, DictatorSnapshot } from '../domain/dictator'

export function FinalBallotRules() {
  return <ul className="dict-final-rules">
    <li>Głosują wszyscy uczestnicy. Liczą się wyłącznie głosy Demokratów.</li>
    <li>Demokraci wygrywają, jeśli Dyktator samodzielnie otrzyma najwięcej ważnych głosów.</li>
    <li>Remis na pierwszym miejscu lub błędne wskazanie daje zwycięstwo Faszystom.</li>
  </ul>
}

export function DictatorFinalVote({ snapshot }: { snapshot: DictatorSnapshot }) {
  if (!snapshot.finalCounts || !snapshot.identity || !snapshot.winner) return null
  const name = (id: string) => snapshot.roster.find((person) => person.id === id)?.name ?? '—'
  const ranked = Object.entries(snapshot.finalCounts).sort(([a,left],[b,right])=>right-left || name(a).localeCompare(name(b),'pl'))
  const leaders = ranked.filter(([,votes])=>votes===ranked[0]?.[1])
  const reason = !leaders.length ? 'Nie oddano ważnych głosów Demokratów.'
    : leaders.length>1 ? 'Remis na pierwszym miejscu daje zwycięstwo Faszystom.'
    : snapshot.winner==='democrat' ? 'Dyktator samodzielnie otrzymał najwięcej ważnych głosów Demokratów.'
    : 'Demokraci wskazali niewłaściwego uczestnika.'
  return <section className="dict-final-tally" aria-label="Wynik finałowego głosowania">
    <h3>Ważne głosy Demokratów</h3>
    <ol>{ranked.map(([id,votes])=><li key={id} data-leading={votes===ranked[0][1]}><strong>{name(id)}</strong><span>{votes}</span></li>)}</ol>
    {leaders.length>0 && <p><strong>{leaders.length>1?'Najwięcej głosów · remis':'Najwięcej głosów'}</strong> {leaders.map(([id])=>name(id)).join(', ')}</p>}
    <p>Prawdziwy Dyktator <strong>{name(snapshot.identity)}</strong></p>
    <p className="dict-banner" data-law={snapshot.winner}>Wygrywają {factionNames[snapshot.winner]}</p>
    <p>{reason}</p>
  </section>
}

export function DictatorFinalAbilityBoard({ snapshot }: { snapshot: DictatorSnapshot }) {
  const entries = snapshot.abilities ?? []
  const roles = snapshot.roles ?? []
  const name = (id: string) => snapshot.roster.find((person) => person.id === id)?.name ?? '—'
  const role = (id: string) => roles.find((person) => person.id === id)?.role
  const member = (kind: DictatorRole) => roles.find((person) => person.role === kind)
  const detective = member('detective')
  const agent = member('agent')
  const doctor = member('doctor')
  const maverick = member('maverick')
  const findings = entries.filter((entry) => entry.kind === 'detective')
  const attacks = entries.filter((entry) => entry.kind === 'agent')
  const protections = entries.filter((entry) => entry.kind === 'doctor')
  const rescued = protections.filter(({ blockedCount }) => blockedCount > 0)
  const rescuedPeople = [...new Set(rescued.map(({ target }) => name(target)))]
  const maverickHit = entries.find((entry) => entry.maverick)
  const bonus = snapshot.winner === 'democrat' ? 1 : 0
  const agentScore = snapshot.scores?.find(({ id }) => id === agent?.id)?.score ?? 0
  const maverickScore = snapshot.scores?.find(({ id }) => id === maverick?.id)?.score ?? 0
  const sign = (points: number) => points > 0 ? `+${points}` : String(points)
  return <section className="dict-ability-board" aria-label="Działania ról specjalnych">
    <div className="dict-abilities-overview">
      <section data-ability="politician">
        <h3>Faszyści Politycy</h3>
        <ul>{roles.filter(({ role }) => role === 'politician').map(({ id }) => {
          const attack = entries.find(({ actor, kind }) => actor === id && kind === 'politician')
          return <li key={id}><strong>{name(id)}{attack && ` → ${name(attack.target)}`}</strong>
            <span>{attack ? `Runda ${attack.round} · ${attack.blocked ? 'Zablokowany przez Lekarza' : 'Skuteczne skazanie'}` : 'Atak niewykorzystany'}</span>
          </li>
        })}</ul>
      </section>
      {doctor && <section data-ability="doctor">
        <h3>Lekarz <span>{name(doctor.id)}</span></h3>
        <p>Ochrony <b>{protections.length}</b> · Różne osoby <b>{new Set(protections.map(({ target }) => target)).size}</b>
          {' · '}Blokady <b>{rescued.reduce((sum, entry) => sum + entry.blockedCount, 0)}</b></p>
        {rescuedPeople.length > 0 && <p><b>Uratowani</b> · {rescuedPeople.join(', ')}</p>}
      </section>}
      {maverick && <section data-ability="maverick">
        <h3>Szaleniec <span>{name(maverick.id)}</span></h3>
        <p>{maverickHit ? `Atakujący ${name(maverickHit.actor)} · runda ${maverickHit.round}`
          : 'Brak skutecznego ataku'} · <b>{maverickScore} pkt</b></p>
      </section>}
    </div>
    {detective && <section data-ability="detective">
      <h3>Detektyw <span>{name(detective.id)} · Śledztwa {findings.length}</span></h3>
      <ol className="dict-abilities-list">{findings.map(({ id, target, observation }) => {
        const actual = role(target)
        const difference = observation !== null && actual && observation !== actual
        return <li key={id} data-difference={Boolean(difference)}>
          <strong>{name(target)}</strong>
          <span>{observation && observationName(observation)}{difference && <b> → {roleNames[actual]}</b>}</span>
        </li>
      })}</ol>
    </section>}
    {agent && <section data-ability="agent">
      <h3>Agent Specjalny <span>{name(agent.id)}</span></h3>
      <ol className="dict-abilities-list">{attacks.map(({ id, target, points, blocked }) => {
        const actual = role(target)
        return <li key={id}>
          <div><strong>{name(target)}</strong><span>{actual && roleNames[actual]}{blocked && ' · Blokada'}</span></div>
          <b className="dict-ability-points" data-points={points ?? 0}>{sign(points ?? 0)}</b>
        </li>
      })}</ol>
      <p className="dict-agent-total">{bonus > 0 && <span>Zwycięstwo Demokratów <b>+1</b></span>}<strong>Łącznie {agentScore} pkt</strong></p>
    </section>}
  </section>
}
