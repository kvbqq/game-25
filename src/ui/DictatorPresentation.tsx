import { estimatedServerTime, monotonicNow } from '../domain/server-clock'
import type { ServerClock } from '../domain/server-clock'
import { useEffect, useState } from 'react'
import { DICTATOR_EVENT_MS, DICTATOR_FINAL_INTRO_MS, dictatorRoleGoal, factionNames, lawNames, observationName, roleNames } from '../domain/dictator'
import type { DictatorAttempt, DictatorSnapshot, Faction, Law, PublicDictatorAttempt } from '../domain/dictator'
import type { GameSnapshot } from '../domain/engine'
import { GameClock } from './GameClock'
import { phaseLabels, rankingPoints } from './TournamentGame'
import { ActionDisclosure } from './ActionDisclosure'
import { DictatorFinalAbilityBoard, DictatorFinalVote } from './DictatorFinale'
import { ShowHeader, ShowIntro, ShowIcon } from './ShowStage'

type Names = (id: string | null) => string
const factions: Faction[] = ['democrat', 'fascist', 'neutral']

function LawTrack({ laws }: { laws: DictatorSnapshot['laws'] }) {
  return <div className="dict-law-track">
    {(['democrat', 'fascist'] as const).map((law) => {
      const count = laws.filter((entry) => entry.law === law).length
      return <section data-law={law} key={law} aria-label={`Ustawy: ${factionNames[law]} ${count} z 5`}>
        <strong><em aria-hidden="true">{law==='democrat'?'◇':'◆'}</em> {factionNames[law]} <span>{count} / 5</span></strong>
        <div>{Array.from({ length: 5 }, (_, index) =>
          <span key={index} data-filled={index < count} data-latest={laws.at(-1)?.law === law && index === count - 1}>{index + 1}</span>)}</div>
      </section>
    })}
  </div>
}

function Cards({ cards, removed, enacted }: { cards: Law[]; removed: number | null; enacted?: number | null }) {
  return <div className="dict-law-cards">
    {cards.map((law, index) => <span className="dict-card" key={index} data-law={law}
      data-discarded={removed === index + 1} data-enacted={enacted === index + 1}>{lawNames[law]}</span>)}
  </div>
}

function History({ snapshot, name, tv }: { snapshot: DictatorSnapshot; name: Names; tv: boolean }) {
  const role = (id: string | null) => snapshot.roles?.find((person) => person.id === id)?.role
  const label = (id: string | null) => {
    const key = role(id)
    return key ? `${name(id)} (${roleNames[key]})` : name(id)
  }
  return <div className="dict-history">{snapshot.history?.filter(({ number }) => !tv || snapshot.review === number).map(({ number, attempts, law, random }) =>
    <article key={number} className="panel panel-stack">
      <h3>Runda {number} · {lawNames[law]}{random && ' · Losowa ustawa'}</h3>
      {attempts.map((attempt, index) => {
        const deputyCards = attempt.cards?.filter((_, card) => card + 1 !== attempt.discarded)
        const deputyIndex = attempt.enacted !== null && attempt.discarded !== null
          ? attempt.enacted - Number(attempt.enacted > attempt.discarded) : null
        return <section key={index} className="dict-attempt">
          <p>
            <strong>{label(attempt.leader)}</strong> → <strong>{label(attempt.deputy)}</strong>
            {' · '}{attempt.skipped ? 'Pominięta nominacja' : `ZA ${attempt.yes} · PRZECIW ${attempt.no} · ${attempt.approved ? 'Zatwierdzony' : 'Odrzucony'}`}
          </p>
          {attempt.cards && deputyCards && <div className="dict-hand-history">
            <section><h4>Karty Lidera</h4><Cards cards={attempt.cards} removed={attempt.discarded} /></section>
            <section><h4>Karty Zastępcy</h4><Cards cards={deputyCards} removed={deputyIndex ? 3 - deputyIndex : null} enacted={deputyIndex} /></section>
          </div>}
        </section>
      })}
    </article>)}</div>
}

function AbilityHistory({ snapshot, name, tv, seconds }: { snapshot: DictatorSnapshot; name: Names; tv: boolean; seconds: number }) {
  const [page, setPage] = useState(0)
  const count = Math.ceil((snapshot.abilities?.length ?? 0) / 6)
  useEffect(() => {
    if (!tv || count < 2) return
    const handle = window.setInterval(() => setPage((previous) => (previous + 1) % count), Math.max(1000, seconds * 1000 / count))
    return () => window.clearInterval(handle)
  }, [count, seconds, tv])
  const entries = tv ? snapshot.abilities?.slice(page * 6, page * 6 + 6) : snapshot.abilities
  return <ul className="dict-ability-history">{entries?.map((entry) => {
    const actual = snapshot.roles?.find(({ id }) => id === entry.target)?.role
    const observation = entry.observation === 'not_democrat' ? 'Nie jest Demokratą' : entry.observation && roleNames[entry.observation]
    return <li key={entry.id}>
      <strong>Runda {entry.round} · {new Date(entry.at).toLocaleTimeString('pl-PL')} · {name(entry.actor)} → {name(entry.target)}</strong>
      <p>{entry.kind === 'doctor' ? `Ochrona · zablokowane ataki: ${entry.blockedCount}${entry.late ? ' · spóźniona wobec wcześniejszego ataku' : ''}`
        : entry.kind === 'detective' ? `Śledztwo · ${observation} · faktyczna rola: ${actual && roleNames[actual]}`
        : entry.blocked ? `Atak zablokowany${entry.kind === 'agent' ? ' · 0 pkt' : ''}`
        : entry.kind === 'politician' ? `Skuteczny atak · skazanie za korupcję${entry.revealedAt ?
          ` · ogłoszenie o ${new Date(entry.revealedAt).toLocaleTimeString('pl-PL')}` : ''}`
          : `Skuteczny atak · ${entry.points} pkt Agenta`}
        {entry.maverick && ' · pierwszy skuteczny atak na Szaleńca'}</p>
    </li>
  })}</ul>
}

function Placements({ snapshot, tv }: { snapshot: DictatorSnapshot; tv: boolean }) {
  const entries = snapshot.scores ?? []
  const cut = Math.ceil(entries.length / 2)
  const columns = tv ? [entries.slice(0, cut), entries.slice(cut)] : [entries]
  return <div className={tv ? 'tv-ranking-columns' : ''}>{columns.map((rows,index) => <table key={index} className="roster ranking-table">
    <thead><tr><th>Miejsce</th><th>Uczestnik</th><th>Wynik</th><th>Ranking</th></tr></thead>
    <tbody>{rows.map(({ id, name, place, score, units }) => <tr key={id}><td>{place}</td><th scope="row">{name}</th>
      <td>{score}</td><td>{rankingPoints(units)}</td></tr>)}</tbody>
  </table>)}</div>
}

function Roles({ snapshot, name }: { snapshot: DictatorSnapshot; name: Names }) {
  return <div className="dict-roles-list">{factions.map((faction) =>
    <section key={faction} className="panel" data-law={faction}>
      <h3>{factionNames[faction]}</h3>
      <ul>{snapshot.roles?.filter((person) => person.faction === faction).map(({ id, role }) =>
        <li key={id} data-role={role}><strong>{name(id)}</strong><span>{roleNames[role]}</span></li>)}</ul>
    </section>)}</div>
}

function useScandal(snapshot: DictatorSnapshot, clock: ServerClock | null) {
  const [now, setNow] = useState(() => monotonicNow())
  const recent = snapshot.events.filter(({ kind }) => kind === 'scandal' || kind === 'nomination_rejected')
  const last = recent.at(-1)
  useEffect(() => {
    if (!last) return
    const remaining = Date.parse(last.at) + 10_000 - estimatedServerTime(clock, monotonicNow())
    const timer = window.setTimeout(() => setNow(monotonicNow()), Math.max(0, remaining))
    return () => window.clearTimeout(timer)
  }, [last, clock])
  return last && estimatedServerTime(clock, now) - Date.parse(last.at) < 10_000 ? last : undefined
}

function DictatorPresentationLegacy({ game, snapshot, clock, tv }: {
  game: GameSnapshot; snapshot: DictatorSnapshot; clock: ServerClock | null; tv: boolean
}) {
  const name: Names = (id) => snapshot.roster.find((person) => person.id === id)?.name ?? '—'
  const { phase, round } = game
  const own = snapshot.own
  const lastLaw = snapshot.laws.at(-1)
  const recent = useScandal(snapshot, clock)
  const scandal = recent?.kind === 'nomination_rejected' && (snapshot.deputy || !['negotiation', 'dict_nominate'].includes(phase))
    ? undefined : recent
  const finale = ['dict_winner','dict_identity','dict_reveal_roles','dict_history','dict_abilities','dict_scoring','completed'].includes(phase)

  return <section className={tv ? 'dict-stage dict-stage--tv' : 'dict-stage panel panel-stack'} aria-label="Dyktator" data-phase={phase}>
    <header className="dict-head">
      <div><h2>Dyktator</h2><p className="phase">{game.paused ? 'Pauza · ' : ''}{phaseLabels[phase]}</p>
        {round && !finale && <p>Runda {round.number}</p>}</div>
      {(game.timerEnd || game.paused) && <GameClock deadline={game.timerEnd} remainingMs={game.timerRemainingMs} clock={clock} />}
      {Boolean(round?.eligible) && <div className="dict-progress" aria-label="Postęp głosowania">
        <span>Zatwierdzone głosy</span><strong>{round?.submitted} / {round?.eligible}</strong>
        <progress value={round?.submitted} max={round?.eligible} aria-label="Zatwierdzone głosy" />
      </div>}
    </header>
    {scandal && !finale && <div className="dict-scandal" role="status" key={scandal.id}>
      <strong>{scandal.kind === 'nomination_rejected' ? 'Nominacja odrzucona · +60 sekund' : 'Skandal polityczny'}</strong>
      <span>{name(scandal.target)} · skazanie za korupcję{scandal.kind === 'nomination_rejected' && ' · Wybierz innego Zastępcę'}</span>
    </div>}
    {own && !finale && <details className="dict-role" open={phase === 'dict_roles' || undefined} data-law={own.faction}>
      <summary>Twoja rola · <strong>{roleNames[own.role]}</strong></summary>
      <p>{factionNames[own.faction]} · {dictatorRoleGoal(own.role, game.rulesVersion)}</p>
      {own.known.length > 0 && <ul>{own.known.map(({ id, role }) => <li key={id}>{name(id)} · {roleNames[role]}</li>)}</ul>}
      {own.actions.length > 0 && <ul>{own.actions.map(({ target, result, round: number }, index) =>
        <li key={index}>Runda {number} · {name(target)}{result && ` · ${result === 'not_democrat' ? 'Nie jest Demokratą' : roleNames[result]}`}</li>)}</ul>}
    </details>}
    {!finale && <LawTrack laws={snapshot.laws} />}
    {!finale && round && <div className="dict-government">
      <div><small>Lider</small><strong>{name(snapshot.leader)}</strong></div>
      <div><small>Zastępca</small><strong>{name(snapshot.deputy)}</strong></div>
      <div><small>Odrzucone rządy</small><strong>{snapshot.failed} / 2</strong></div>
    </div>}
    {phase === 'dict_result' && snapshot.government && <p className="dict-banner" data-law={snapshot.government.approved ? 'democrat' : 'fascist'}>
      {snapshot.government.approved ? 'Rząd zatwierdzony' : snapshot.failed === 2 ? 'Drugie odrzucenie rządu' : 'Rząd odrzucony'}
      {' · '}ZA {snapshot.government.yes} · PRZECIW {snapshot.government.no}</p>}
    {phase === 'dict_law' && lastLaw && <p className="dict-banner" data-law={lastLaw.law}>
      {lastLaw.random ? 'Losowo uchwalona ustawa' : 'Uchwalona ustawa'} · {lawNames[lastLaw.law]}</p>}
    {phase === 'dict_final_talk' && <p className="dict-banner">Porozmawiajcie o tym, kto może być Dyktatorem.</p>}
    {!finale && snapshot.roster.length > 0 && (tv ? <ul className="dict-roster" aria-label="Kolejność Liderów">
      {snapshot.roster.map(({ id, name, convicted, seat }) => <li key={id} data-convicted={convicted} data-leader={id === snapshot.leader}>
        <small>{seat}</small> {name}{convicted && <strong>Skazanie</strong>}
      </li>)}
    </ul> : snapshot.roster.some(({ convicted }) => convicted) && <p>Skazania · {snapshot.roster.filter(({ convicted }) => convicted).map(({ name }) => name).join(', ')}</p>)}
    {phase === 'dict_winner' && snapshot.winner && <>
      <p className="dict-banner" data-law={snapshot.winner}>Wygrywają {factionNames[snapshot.winner]}</p>
      {snapshot.finalCounts && <ul className="dict-roster" aria-label="Rozkład ważnych głosów Demokratów">
        {Object.entries(snapshot.finalCounts).sort((a,b) => b[1] - a[1]).map(([id,count]) => <li key={id}>{name(id)} · {count}</li>)}
      </ul>}
    </>}
    {phase === 'dict_identity' && <p className="dict-banner" data-law="fascist">Dyktatorem był(a) {name(snapshot.identity)}</p>}
    {phase === 'dict_reveal_roles' && <Roles snapshot={snapshot} name={name} />}
    {phase === 'dict_history' && <History snapshot={snapshot} tv={tv} name={name} />}
    {!tv && phase !== 'dict_history' && snapshot.history && <details><summary>Historia rund</summary>
      <History snapshot={snapshot} tv={false} name={name} />
    </details>}
    {phase === 'dict_abilities' && <AbilityHistory snapshot={snapshot} name={name} tv={tv} seconds={game.config.abilitiesSeconds ?? 40} />}
    {!tv && phase === 'completed' && snapshot.roles && <details><summary>Role i tajne zdolności</summary><Roles snapshot={snapshot} name={name} />
      <AbilityHistory snapshot={snapshot} name={name} tv={false} seconds={0} /></details>}
    {phase === 'dict_scoring' && <>
      <p>Demokraci za zwycięstwo otrzymują 3 pkt, Faszyści 4 pkt. Agent rozlicza ataki, a Szaleniec pierwszy skuteczny atak na siebie.</p>
      {game.rulesVersion >= 2 && <AgentScoring snapshot={snapshot} />}
      <Placements snapshot={snapshot} tv={tv} />
    </>}
    {phase === 'completed' && <Placements snapshot={snapshot} tv={tv} />}
  </section>
}

function AgentScoring({ snapshot }: { snapshot: DictatorSnapshot }) {
  const agentId = snapshot.roles?.find(({ role }) => role === 'agent')?.id
  const agent = snapshot.scores?.find(({ id }) => id === agentId)
  if (!agent) return null
  const bonus = snapshot.winner === 'democrat' ? 1 : 0
  return <p>Agent Specjalny · {agent.name} · Ataki: {agent.score - bonus} pkt · Bonus za zwycięstwo Demokratów: {bonus} pkt · Razem: {agent.score} pkt</p>
}

function hasHands(attempt: PublicDictatorAttempt): attempt is DictatorAttempt {
  return 'cards' in attempt
}

function RoundHistory({ snapshot, name, reveal }: { snapshot: DictatorSnapshot; name: Names; reveal: boolean }) {
  const role = (id: string | null) => snapshot.roles?.find((person) => person.id === id)?.role
  const label = (id: string | null) => {
    const key = reveal && role(id)
    return <><strong>{name(id)}</strong>{key && <small>{roleNames[key]}</small>}</>
  }
  const rounds = reveal ? snapshot.history : snapshot.publicHistory
  if (!rounds?.length) return <p className="muted">Pierwszy rząd jest w trakcie tworzenia.</p>
  return <div className="dict-round-grid">{rounds.map(({ number, attempts, law, random }) => {
    const skipped = attempts.filter((attempt) => attempt.skipped).length
    return <article className="dict-round-tile" key={number} aria-label={`Runda ${number}`}>
      <h4>Runda {number} {law && <span data-law={law}>{random ? 'Losowa · ' : ''}{lawNames[law]}</span>}</h4>
      {attempts.filter((attempt) => !attempt.skipped).map((attempt, index) => {
        const c = hasHands(attempt) ? attempt : null
        const indexed = c?.cards?.map((card, i) => ({ card, index: i + 1 })) ?? []
        const deputy = indexed.filter(({ index }) => index !== c?.discarded)
        const rejected = c?.deputyDiscarded ?? deputy.find(({ index }) => index !== c?.enacted)?.index
        return <div className="dict-round-attempt" key={index} data-approved={attempt.approved}>
          <div className="dict-round-attempt-label">
            <div aria-label="Lider"><span aria-hidden="true">♟</span>{label(attempt.leader)}</div>
            <div aria-label="Zastępca"><span aria-hidden="true">↳</span>{label(attempt.deputy)}</div>
          </div>
          <div className="dict-round-result">
            <span>{reveal ? <span aria-label={attempt.approved ? 'Zatwierdzony' : 'Odrzucony'}>{attempt.approved ? '✓' : '×'}</span>
              : attempt.approved ? 'Zatwierdzony' : 'Odrzucony'} · {attempt.yes} ZA / {attempt.no} PRZECIW</span>
            {reveal && indexed.length > 0 && <div className="dict-mini-hands">
              {[indexed, deputy].map((hand, n) => <div key={n} role="group" aria-label={n ? 'Karty Zastępcy' : 'Karty Lidera'}>
                <small>{n ? 'Zastępca' : 'Lider'}</small>
                {hand.map(({ card, index }) => {
                  const removed = index === (n ? rejected : c?.discarded)
                  const enacted = n === 1 && index === c?.enacted
                  return <span key={index} data-law={card} data-discarded={removed} data-enacted={enacted}
                    title={`${lawNames[card]}${removed ? ' · odrzucona' : enacted ? ' · uchwalona' : ''}`}
                    aria-label={`${lawNames[card]}${removed ? ' odrzucona' : enacted ? ' uchwalona' : ''}`}>
                    {removed ? '╳' : enacted ? '✓' : '•'}
                  </span>
                })}
              </div>)}
            </div>}
          </div>
        </div>
      })}
      {skipped > 0 && <p className="muted">Pominięte nominacje: {skipped}</p>}
    </article>
  })}</div>
}

function LeaderQueue({ snapshot }: { snapshot: DictatorSnapshot }) {
  const seat = snapshot.roster.find(({ id }) => id === snapshot.leader)?.seat ?? 0
  const active = snapshot.roster.filter(({ convicted }) => !convicted)
  const next = [...active.filter((p) => p.seat >= seat), ...active.filter((p) => p.seat < seat)]
  const excluded = snapshot.roster.filter(({ convicted }) => convicted)
  return <aside className="dict-queue-region">
    <h3>Kolejka Liderów</h3>
    <ol className="dict-queue" aria-label="Kolejność Liderów">{next.map(({ id, name }) =>
      <li key={id} data-leader={id === snapshot.leader}><span>{name}</span>
        {id === snapshot.leader && <small>Lider</small>}
        {id === snapshot.deputy && <small>Zastępca</small>}</li>)}</ol>
    {excluded.length > 0 && <>
      <h4>Wykluczeni z przyszłych rządów</h4>
      <ul className="dict-queue dict-excluded">{excluded.map(({ id, name }) =>
        <li key={id}><span aria-hidden="true">🔒</span> <s>{name}</s></li>)}</ul>
    </>}
  </aside>
}

const tvEventTitles: Partial<Record<string, string>> = {
  leader: 'Nowy Lider', nomination: 'Wybrano Zastępcę', approved: 'Rząd zatwierdzony',
  rejected: 'Rząd odrzucony', rejected_twice: 'Drugie odrzucenie rządu', scandal: 'Skandal polityczny',
  nomination_rejected: 'Nominacja anulowana · +60 sekund',
  democrat_law: 'Uchwalono ustawę demokratyczną', fascist_law: 'Uchwalono ustawę faszystowską',
}

function TvEvent({ game, snapshot, name, clock }: {
  game: GameSnapshot; snapshot: DictatorSnapshot; name: Names; clock: ServerClock | null
}) {
  const key = `game25:dictator-events:${game.id}`
  const [initial] = useState(() => Number(sessionStorage.getItem(key) ?? 0))
  const upper = snapshot.events.at(-1)?.id ?? 0
  useEffect(() => {
    if (upper > Number(sessionStorage.getItem(key) ?? 0)) sessionStorage.setItem(key, String(upper))
  }, [key, upper])
  const event = snapshot.events.filter(({ kind, id }) => id > initial && kind in tvEventTitles).at(-1)
  const eventId = event?.id
  const eventAt = event?.at
  const [visible, setVisible] = useState(0)
  useEffect(() => {
    if (!eventId || !eventAt) return
    let end: number | undefined
    const start = window.setTimeout(() => {
      const remaining = Date.parse(eventAt) + DICTATOR_EVENT_MS - estimatedServerTime(clock, monotonicNow())
      setVisible(remaining > 0 ? eventId : 0)
      if (remaining > 0) end = window.setTimeout(() => setVisible(0), remaining)
    }, 0)
    return () => { window.clearTimeout(start); window.clearTimeout(end) }
  }, [eventId, eventAt, clock])

  if (!event || visible !== event.id) return null
  const { kind } = event
  const law = kind === 'democrat_law' ? 'democrat' : kind === 'fascist_law' ? 'fascist' : null
  const random = law && snapshot.laws.at(-1)?.random
  const result = ['approved','rejected','rejected_twice'].includes(kind) ? snapshot.government : null
  if (result === null && ['approved','rejected','rejected_twice'].includes(kind)) return null
  const title = random ? 'Losowa ustawa po dwóch odrzuceniach' : tvEventTitles[kind]
  const target = kind === 'nomination' ? `${name(snapshot.leader)} + ${name(event.target)}` : name(event.target)
  const announcements = kind === 'leader' ? snapshot.events.filter((item) =>
    item.kind === 'scandal' && item.at === event.at && item.id > initial) : []
  return <div className="dict-tv-event" data-kind={kind} data-law={law ?? undefined} role="status" key={event.id}>
    {law && <div className="dict-event-card" aria-hidden="true"><div className="dict-card-rotator">
      <span className="dict-card-face">◆</span><span className="dict-card-face dict-card-back">{lawNames[law]}</span>
    </div></div>}
    <div>{kind==='scandal' && <ShowIcon name="lock"/>}<strong>{title}</strong>
      {event.target && <span>{target}</span>}
      {['scandal','nomination_rejected'].includes(kind) && <span>Skazanie za korupcję</span>}
      {announcements.map(({id,target})=><span key={id}>Skandal polityczny · {name(target)}</span>)}
      {random && law && <span>{lawNames[law]}</span>}
      {result && <span>{result.yes} ZA / {result.no} PRZECIW</span>}
    </div>
  </div>
}

function DictatorAbilityDetails({ snapshot }: { snapshot: DictatorSnapshot }) {
  const roleFor = (id: string) => snapshot.roles?.find((entry) => entry.id === id)?.role
  const name = (id: string) => snapshot.roster.find((entry) => entry.id === id)?.name ?? '—'
  const entries = snapshot.abilities ?? []
  const maverick = entries.find((entry) => entry.maverick)
  const signed = (points: number) => `${points > 0 ? '+' : ''}${points} pkt`
  return <div className="dict-ability-groups">{snapshot.roles?.filter(({ role }) =>
    ['detective','doctor','politician','agent','maverick'].includes(role)).map(({ id, role }) => {
    const rows = entries.filter(({ actor }) => actor === id)
    const bonus = role === 'agent' && snapshot.winner === 'democrat' ? 1 : 0
    return <section className="dict-ability-group panel" key={id} data-role={role}>
      <h4>{name(id)} · {roleNames[role]}</h4>
      {rows.length > 0 && <ul>{rows.map((entry) => {
        const actual = roleFor(entry.target)
        const observed = entry.observation && observationName(entry.observation)
        const takenForActualRole = entry.observation === actual
        return <li key={entry.id}>
          <strong>Runda {entry.round} · {name(entry.target)}</strong>
          {entry.kind === 'detective' && <span>{observed}{actual && !takenForActualRole && ` · Rzeczywista rola: ${roleNames[actual]}`}</span>}
          {entry.kind === 'doctor' && <span>Ochrona{entry.blockedCount > 0 && <b> · Uratowano uczestnika</b>}</span>}
          {entry.kind === 'politician' && <span>{entry.blocked ? 'Atak zablokowany przez Lekarza' : 'Skuteczne skazanie za korupcję'}</span>}
          {entry.kind === 'agent' && <span>{actual && roleNames[actual]}{entry.blocked && ' · Atak zablokowany przez Lekarza'}
            {' · '}<b>{signed(entry.points ?? 0)}</b></span>}
        </li>
      })}</ul>}
      {!rows.length && role !== 'maverick' && <p>Brak użycia zdolności.</p>}
      {role === 'agent' && <p>{bonus > 0 && 'Zwycięstwo Demokratów: +1 pkt · '}
        <strong>Łączny wynik: {rows.reduce((total, entry) => total + (entry.points ?? 0), bonus)} pkt</strong></p>}
      {role === 'maverick' && <p>{maverick
        ? `Cel zrealizowany · pierwszy skuteczny atak w rundzie ${maverick.round} · ${name(maverick.actor)} · ${Math.max(0, 7 - maverick.round)} pkt`
        : 'Cel niezrealizowany · 0 pkt.'}</p>}
    </section>
  })}</div>
}

function FinalVoteIntro({ started, clock }: { started?: string; clock: ServerClock | null }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!started) return
    let end: number | undefined
    const begin = window.setTimeout(() => {
      const remaining = Date.parse(started) + DICTATOR_FINAL_INTRO_MS - estimatedServerTime(clock, monotonicNow())
      setVisible(remaining > 0)
      if (remaining > 0) end = window.setTimeout(() => setVisible(false), remaining)
    }, 0)
    return () => { window.clearTimeout(begin); window.clearTimeout(end) }
  }, [started, clock])
  if (!visible) return null
  return <section className="dict-final-intro" aria-label="Wprowadzenie do finału">
    <p>Faszyści uchwalili 5 ustaw</p>
    <h3>Kto jest Dyktatorem?</h3>
    <strong>Demokraci mają ostatnią szansę na zwycięstwo.</strong>
    <p>Przejrzyjcie historię, porozmawiajcie i spróbujcie ustalić tożsamość Dyktatora. Po negocjacjach odbędzie się tajne głosowanie.</p>
  </section>
}

function DictatorStage({ game, snapshot, clock, tv }: {
  game: GameSnapshot; snapshot: DictatorSnapshot; clock: ServerClock | null; tv: boolean
}) {
  const name: Names = (id) => snapshot.roster.find((person) => person.id === id)?.name ?? '—'
  const { phase, round } = game
  const summary = phase === 'dict_summary'
  const final = summary || ['dict_winner','dict_identity','completed'].includes(phase)
  const government = snapshot.government
  const vote = phase === 'dict_vote' || phase === 'dict_final_vote'
  const finalTalk = phase === 'dict_final_talk'
  const identifying = finalTalk || phase === 'dict_final_vote'
  const negotiation = phase === 'negotiation' || phase === 'dict_nominate'
  const label = phase === 'dict_enact' ? 'Zastępca wybiera ustawę do odrzucenia'
    : phase === 'dict_nominate' ? 'Oczekiwanie na nominację'
    : phase === 'dict_roles' ? 'Zapoznanie z rolą' : phaseLabels[phase]

  return <section className={tv ? 'dict-stage dict-stage--tv dict-stage--board' : 'dict-stage dict-stage--phone'} aria-label="Dyktator" data-phase={phase}>
    {(!summary || !tv) && <ShowHeader className="dict-head" title="Dyktator" phase={label}
      round={round && !final && `Runda ${round.number}`} game={game} clock={clock}
      progress={tv && !final && round && <div className="dict-head-meta"><strong>{snapshot.failed} / 2</strong><small>Odrzucone rządy</small></div>}/>}
    {phase === 'rules' && tv && <ShowIntro className="dict-intro" title={<>Komu możesz <em>zaufać?</em></>}
      visual={<div className="dict-intro-signals" aria-hidden="true"><i/><i/></div>}
      items={[
        {mark:'◇',title:'Każdy uczestnik otrzymuje tajną rolę.'},
        {mark:'◆',title:'Demokraci i Faszyści walczą o uchwalenie pięciu ustaw.'},
        {mark:'✓',title:'Wybieraj rząd ostrożnie. Nie każdy mówi prawdę.'},
        {mark:'◉',title:'Odkryj Dyktatora, zanim będzie za późno.'},
      ]}/>}
    {!tv && !final && round && (vote && phase === 'dict_vote' || negotiation || phase === 'dict_discard' || phase === 'dict_enact') &&
      <p className="dict-phone-government">Lider <strong>{name(snapshot.leader)}</strong>{snapshot.deputy && <>
        <span aria-hidden="true"> · </span>Zastępca <strong>{name(snapshot.deputy)}</strong></>}</p>}
    {!tv && finalTalk && <p>Porozmawiajcie o tym, kto może być Dyktatorem. Po negocjacjach wszyscy zagłosują tajnie.</p>}
    {tv && !final && <>
      <LawTrack laws={snapshot.laws} />
      {round && <>
        <section className="dict-board-government" data-vote={vote} data-approved={government?.approved} aria-label="Aktualny rząd">
          <div><small>Lider</small><strong>{name(snapshot.leader)}</strong></div>
          <div><small>Zastępca</small><strong>{name(snapshot.deputy)}</strong></div>
          <div className="dict-progress" aria-label={vote ? 'Postęp głosowania' : undefined}>
            {vote ? <>
              <span>Zatwierdzone głosy</span><strong>{round.submitted} / {round.eligible}</strong>
              <progress value={round.submitted} max={round.eligible} aria-label="Zatwierdzone głosy" />
            </> : government ? <>
              <strong>{government.approved ? 'Rząd zatwierdzony' : 'Rząd odrzucony'}</strong>
              <span>{government.yes} ZA / {government.no} PRZECIW</span>
            </> : <strong>{negotiation ? 'Tworzenie rządu' : label}</strong>}
          </div>
        </section>
        <div className="dict-board-body">
          <section aria-label="Publiczna historia rund">
            <h3 className={identifying ? 'dict-history-question' : undefined}>{identifying ? 'Kto jest Dyktatorem?' : 'Historia rund'}</h3>
            <RoundHistory snapshot={snapshot} name={name} reveal={false} />
          </section>
          <LeaderQueue snapshot={snapshot} />
        </div>
      </>}
      {finalTalk && <FinalVoteIntro started={snapshot.phaseStartedAt} clock={clock} />}
      <TvEvent game={game} snapshot={snapshot} name={name} clock={clock} />
    </>}
    {phase === 'dict_winner' && snapshot.winner && (snapshot.finalCounts && snapshot.identity
      ? <DictatorFinalVote snapshot={snapshot}/>
      : <p className="dict-banner dict-finale-announcement" data-law={snapshot.winner}>
        Wygrywają {factionNames[snapshot.winner]}</p>)}
    {phase === 'dict_identity' && <p className="dict-banner dict-finale-announcement" data-law="fascist">Dyktatorem był(a) {name(snapshot.identity)}</p>}
    {summary && <div className="dict-summary">
      <aside>{tv && <h2 className="dict-summary-title">Podsumowanie Dyktatora</h2>}
        <p className="dict-summary-winner" data-law={snapshot.winner ?? undefined}>
        {snapshot.winner && `Wygrywają ${factionNames[snapshot.winner]}`}</p>
        <Roles snapshot={snapshot} name={name} />
        {snapshot.finalCounts && <ActionDisclosure title="Głosy finałowe"><DictatorFinalVote snapshot={snapshot}/></ActionDisclosure>}
      </aside>
      <section aria-label="Pełna historia rund"><h3>Historia rund i kart</h3><RoundHistory snapshot={snapshot} name={name} reveal /></section>
      {tv ? <DictatorFinalAbilityBoard snapshot={snapshot} /> : <ActionDisclosure title="Szczegóły zdolności">
        <DictatorAbilityDetails snapshot={snapshot} />
      </ActionDisclosure>}
    </div>}
    {phase === 'completed' && <><h3>Klasyfikacja Dyktatora</h3><Placements snapshot={snapshot} tv={tv} /></>}
  </section>
}

export function DictatorPresentation(props: Parameters<typeof DictatorStage>[0]) {
  return props.game.rulesVersion >= 3
    ? <DictatorStage key={props.game.id} {...props} />
    : <DictatorPresentationLegacy {...props} />
}
