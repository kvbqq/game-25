import type { TimedEngineSnapshot } from '../data/engine-hooks'
import { useState } from 'react'
import { LobbyError, lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import { FilmPanel } from './FilmPanel'
import { gameIsOpen, gameNames, minorityHasCombinedRound } from '../domain/engine'
import { modernRaceTimes, raceTimes } from '../domain/race'
import { mutinyDecisions, mutinyTimes } from '../domain/mutiny'
import { DICTATOR_ROLES, dictatorTimes, roleNames } from '../domain/dictator'
import type { EngineAction, EngineOptions, GameSnapshot, MinorityConfig } from '../domain/engine'
import type { AdminParticipant, TournamentStatus } from '../domain/tournament'
import { LobbyErrorNotice } from '../ui/LobbyFeedback'
import { GamePresentation, RankingPanel, RankingTableView } from '../ui/TournamentGame'
import { GameHistoryMenu } from '../ui/GameHistoryMenu'

type Command = (action: EngineAction, options?: EngineOptions) => void

function TimedConfig({config,fields,disabled,command,testers}: {
  config:MinorityConfig; fields:Record<string,string>; disabled:boolean; command:Command; testers?:readonly AdminParticipant[]
}) {
  const [values,setValues] = useState<EngineOptions>({...config})
  return <form className="game-config form-stack" onSubmit={(event)=>{
    event.preventDefault()
    command('configure',values)
  }}>
    <p>Rundy {config.rounds} · czasy w sekundach</p>
    {Object.entries(fields).filter(([field])=>field!=='rulesSeconds' && field in config).map(([field,label])=><label key={field}>{label}<input type="number" min="1" max="3600"
      required value={Number(values[field]) || ''} onChange={(event)=>setValues({...values,[field]:Number(event.target.value)})}/></label>)}
    {testers && <fieldset className="form-stack">
      <legend>Ustawienia testera</legend>
      <label>Uczestnik testowy<select value={String(values.testerId ?? '')}
        onChange={(event)=>setValues({...values,testerId:event.target.value,captainRound:values.captainRound ?? 1})}>
        <option value="">Losowy przydział</option>
        {testers.filter((person)=>!person.isBot && person.presence==='active')
          .map(({id,name})=><option key={id} value={id}>{name}</option>)}
      </select></label>
      {values.testerId && <label>Runda testera jako kapitana<input type="number" min="1" max="5" required
        value={Number(values.captainRound) || ''} onChange={(event)=>setValues({...values,captainRound:Number(event.target.value)})}/></label>}
    </fieldset>}
    <button className="button button--secondary" disabled={disabled}>Zapisz ustawienia</button>
  </form>
}

function DictatorConfig({ config, rulesVersion, test, participants, disabled, command }: {
  config: MinorityConfig; rulesVersion: number; test: boolean; disabled: boolean; command: Command
  participants: readonly AdminParticipant[]
}) {
  const [values, setValues] = useState<EngineOptions>({ ...config })
  const active = participants.filter(({ presence }) => presence === 'active')
  const humans = active.filter(({ isBot }) => !isBot)
  const testerId = values.testerId ? String(values.testerId) : humans.length === 1 ? humans[0].id : ''
  const selectedTester = humans.some(({ id }) => id === testerId)
  const position = Number(values.leaderPosition) || 0
  const unavailableRole = values.forcedRole === 'fascist' && active.length < 14
  const invalidTesterOptions = Boolean((values.forcedRole || position || testerId) && !selectedTester)
    || unavailableRole || position > active.length
  const legacyTimes = ['nominationSeconds', 'revealRolesSeconds', 'historySeconds', 'abilitiesSeconds', 'scoringSeconds']
  return <form className="game-config dict-configuration form-stack" onSubmit={(event) => {
    event.preventDefault()
    const options = { ...values }
    if (!position) delete options.leaderPosition
    if (selectedTester) options.testerId = testerId
    else delete options.testerId
    command('configure', options)
  }}>
    {test && <>
      <fieldset className="dict-tester form-stack">
        <legend>Ustawienia testera</legend>
        <label>Uczestnik testowy<select value={selectedTester ? testerId : ''} disabled={disabled || humans.length === 0}
          onChange={(event) => setValues({ ...values, testerId: event.target.value })}>
          <option value="">Wybierz uczestnika</option>
          {humans.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        {!humans.length && <p className="muted">Dołącz do pokoju jako uczestnik, aby wybrać testera.</p>}
        <label>Rola testera<select value={String(values.forcedRole ?? '')} disabled={disabled || !selectedTester}
          onChange={(event) => setValues({ ...values, forcedRole: event.target.value })}>
          <option value="">Losowa</option>
          {DICTATOR_ROLES.map((role) => <option value={role} key={role} disabled={role === 'fascist' && active.length < 14}>
            {roleNames[role]}
          </option>)}
        </select></label>
        {active.length < 14 && <p className="muted">Zwykły Faszysta występuje od 14 aktywnych uczestników.</p>}
        <label>Pozycja w kolejce Liderów<select value={position} disabled={disabled || !selectedTester}
          onChange={(event) => setValues({ ...values, leaderPosition: Number(event.target.value) })}>
          <option value={0}>Domyślna · według rankingu</option>
          {Array.from({ length: active.length }, (_, i) => <option key={i+1} value={i+1}>
            {i === 0 ? 'Pierwszy Lider' : i === 1 ? 'Drugi Lider' : `Pozycja ${i+1}`}
          </option>)}
        </select></label>
        {position > active.length && <p role="status">Wybrana pozycja wykracza poza aktualny skład.</p>}
      </fieldset>
      <label>Scenariusz botów<select value={String(values.dictScenario ?? 'normal')} onChange={(event) => setValues({
        ...values, dictScenario: event.target.value,
      })}>
        <option value="normal">Strategie zależne od roli</option>
        <option value="democrat">Niebieskie ustawy</option>
        <option value="fascist">Czerwone ustawy i finał</option>
        <option value="reject">Dwa odrzucone rządy</option>
      </select></label>
    </>}
    <details><summary>Ustawienia zaawansowane</summary>
      <label>Wariant Detektywa<select value={String(values.detective ?? 'role')} onChange={(event) => setValues({
        ...values, detective: event.target.value,
      })}><option value="role">B · Sprawdzanie roli</option><option value="faction">A · Sprawdzanie frakcji</option></select></label>
      <p>Czasy faz w sekundach</p>
      {Object.entries(dictatorTimes).filter(([field]) => field!=='rulesSeconds' && (rulesVersion < 3 || !legacyTimes.includes(field))).map(([field,label]) => <label key={field}>{label}<input type="number" min="1" max="3600"
        required value={Number(values[field]) || ''} onChange={(event) => setValues({ ...values, [field]: Number(event.target.value) })} /></label>)}
    </details>
    <button className="button button--secondary" disabled={disabled || test && invalidTesterOptions}>Zapisz ustawienia</button>
  </form>
}

function GameConfig({ config, automatic = false, market = false, combined = false, test = false, disabled, command }: {
  config: MinorityConfig; automatic?: boolean; market?: boolean; combined?: boolean; test?: boolean; disabled: boolean; command: Command
}) {
  const [values, setValues] = useState(config)
  return (
    <form className="game-config form-stack" onSubmit={(event) => { event.preventDefault(); command('configure', { ...values }) }}>
      <label>Liczba rund<input type="number" min="1" max="20" required value={values.rounds || ''}
        onChange={(event) => setValues({ ...values, rounds: Number(event.target.value) })} /></label>
      {!combined && <label>Negocjacje w sekundach<input type="number" min="1" max="3600" required value={values.negotiationSeconds || ''}
        onChange={(event) => setValues({ ...values, negotiationSeconds: Number(event.target.value) })} /></label>}
      <label>{market ? 'Ustalanie cen w sekundach' : combined ? 'Rozmowy i głosowanie w sekundach' : 'Głosowanie w sekundach'}<input type="number" min="1" max="3600" required value={values.votingSeconds || ''}
        onChange={(event) => setValues({ ...values, votingSeconds: Number(event.target.value) })} /></label>
      {automatic && ([['resultSeconds', 'Wynik rundy w sekundach'],
        ['standingsSeconds', 'Klasyfikacja w sekundach']] as const).map(([field, label]) => (
        <label key={field}>{label}<input type="number" min="1" max="3600" required value={values[field] || ''}
          onChange={(event) => setValues({ ...values, [field]: Number(event.target.value) })} /></label>
      ))}
      {market && ([['summarySeconds', 'Ujawnienie SEKRETÓW w sekundach'], ['rewardSeconds', 'Wybór nagrody w sekundach']] as const)
        .map(([field, label]) => <label key={field}>{label}<input type="number" min="1" max="3600" required value={values[field] || ''}
          onChange={(event) => setValues({ ...values, [field]: Number(event.target.value) })} /></label>)}
      {market && values.awardSeconds !== undefined && <label>Prezentacja nagrody w sekundach
        <input type="number" min="1" max={3600 - (values.standingsSeconds ?? 60)} required value={values.awardSeconds || ''}
          onChange={(event) => setValues({ ...values, awardSeconds: Number(event.target.value) })} />
      </label>}
      {market && test && <label>Strategie botów<select value={values.botMode ?? 'mixed'} onChange={(event) =>
        setValues({ ...values, botMode: event.target.value === 'high' ? 'high' : 'mixed' })}>
        <option value="mixed">Różne strategie i zdolności</option>
        <option value="high">Stałe ceny 5,00 zł</option>
      </select></label>}
      <button className="button button--secondary" disabled={disabled}>Zapisz ustawienia</button>
    </form>
  )
}

function Readiness({ game }: { game: GameSnapshot }) {
  if (!game.round || !game.readiness) return null
  return (
    <details open={game.phase === 'voting' || game.phase === 'closed'}>
      <summary>Gotowość uczestników · {game.round.submitted} / {game.round.eligible}</summary>
      <ul className="ballots">{game.readiness.map((player) => <li key={player.id}><span>{player.name}</span><strong>{player.submitted ? 'Oddano' : 'Oczekuje'}</strong></li>)}</ul>
    </details>
  )
}

function AutoControls({ game, disabled, ready, test, participants, command, startPlay }: {
  startPlay: () => void
  game: GameSnapshot; disabled: boolean; ready: boolean; test: boolean; command: Command
  participants: readonly AdminParticipant[]
}) {
  function withReason(action: EngineAction, prompt: string) {
    const reason = window.prompt(prompt, '')?.trim()
    if (reason) command(action, { reason })
  }

  const market = game.key === 'market'
  const dictator = game.key === 'dictator'
  const race = game.key === 'race'
  const mutiny = game.key==='mutiny'
  const canFinish = !dictator && !race && !mutiny && !['market_summary', 'reward', 'completed'].includes(game.phase)
    && (game.market?.rounds ?? game.rounds).some(({ number }) => number > 0)
  const canCancel = game.phase !== 'completed' && !game.dictator?.winner && !(race && (
    game.phase === 'revealed' && game.round?.number === 6 || (game.phase.startsWith('race_') && game.phase!=='race_allies')
  )) && !(mutiny && game.phase==='revealed' && game.round?.number===5)
  const dictatorVote = game.phase === 'dict_vote' || game.phase === 'dict_final_vote'
  const timedSkip = !['voting', 'reward', 'market_summary', 'dict_nominate', 'dict_discard', 'dict_enact'].includes(game.phase)
    && !dictatorVote && !(game.phase in mutinyDecisions)
  if (game.phase === 'dict_summary' || game.phase === 'race_summary' || game.phase==='mutiny_summary') return (
    <section className="panel panel-stack" aria-label="Sterowanie konkurencją">
      <h2>Sterowanie konkurencją</h2>
      <button className="button" disabled={disabled} onClick={() => {
        if (window.confirm('Zakończyć podsumowanie i pokazać klasyfikację?')) command(
          mutiny ? 'finish_mutiny_summary' : race ? 'finish_race_summary' : 'finish_dictator_summary')
      }}>Zakończ podsumowanie</button>
    </section>
  )
  return (
    <section className="panel panel-stack" aria-label="Sterowanie konkurencją">
      <h2>Sterowanie konkurencją</h2>
      {!ready && <p className="notice" role="status">Brak aktualnego potwierdzenia Supabase Cron. Sprawdź zadanie GAME25.</p>}
      {!game.configLocked ? <>
        {dictator
          ? <DictatorConfig key={JSON.stringify(game.config)} config={game.config} rulesVersion={game.rulesVersion}
            test={test} participants={participants} disabled={disabled} command={command} />
          : race || mutiny ? <TimedConfig key={JSON.stringify(game.config)} config={game.config}
            fields={mutiny ? mutinyTimes : game.rulesVersion>=2 ? modernRaceTimes : raceTimes}
            testers={mutiny && test ? participants : undefined} disabled={disabled} command={command} />
          : <GameConfig key={JSON.stringify(game.config)} config={game.config} automatic market={market}
            combined={minorityHasCombinedRound(game)} test={test} disabled={disabled} command={command} />}
        <div className="actions">
          <button className="button" disabled={disabled || !ready} onClick={() => command('begin_game')}>{mutiny ? 'Rozpocznij Bunt na Statku' : race ? 'Rozpocznij Środkowy Wyścig' : dictator ? 'Rozpocznij Dyktatora' : market ? 'Rozpocznij Targ' : 'Rozpocznij Mniejszość'}</button>
          {!race && !dictator && !mutiny && <button className="button button--secondary" disabled={disabled || !ready} onClick={() => command('begin_trial')}>Rozpocznij z rundą próbną</button>}
        </div>
      </> : game.phase==='rules' && !game.timerEnd && !game.paused ? <>
        <p className="muted">Omów zasady. Rozgrywka rozpocznie się dopiero po kliknięciu.</p>
        <button className="button" disabled={disabled || !ready} onClick={startPlay}>Rozpocznij rozgrywkę</button>
      </> : <>
        <div className="actions">
          <button className="button" disabled={disabled} onClick={() => command(game.paused ? 'resume' : 'pause')}>{game.paused ? 'Wznów' : 'Pauza'}</button>
          <button className="button button--secondary" disabled={disabled} onClick={() => command('timer_extend', { seconds: 30 })}>Dodaj 30 sekund</button>
          {timedSkip && <button className="button button--secondary" disabled={disabled || game.paused} onClick={() => {
            if (test || race && game.phase==='rules') command('skip_phase', test ? undefined : { reason: 'Zakończenie prezentacji zasad' })
            else if (window.confirm('Przejść teraz do następnej fazy?')) withReason('skip_phase', 'Podaj powód pominięcia fazy.')
          }}>{race && game.phase==='rules' && game.rulesVersion>=2 ? 'Zakończ prezentację zasad' : 'Pomiń fazę'}</button>}
        </div>
        <Readiness game={game} />
      </>}
      {(canCancel || dictatorVote || test && !game.configLocked) && <details>
        <summary>Opcje zaawansowane</summary>
        <div className="actions">
          {test && !game.configLocked && <button className="button button--secondary" disabled={disabled} onClick={() => command('fast_profile')}>Ustaw szybki test</button>}
          {(game.phase === 'voting' || dictatorVote) && <button className="button button--secondary" disabled={disabled || game.paused} onClick={() => {
            if (window.confirm(race ? 'Sprawdzić możliwość zamknięcia rundy? Potrzebny jest komplet ruchów.'
              : 'Zamknąć fazę awaryjnie? Brakujące decyzje zostaną pominięte.')) {
              withReason('skip_phase', 'Podaj powód awaryjnego zamknięcia fazy.')
            }
          }}>Wymuś zamknięcie decyzji</button>}
          {dictator && ['negotiation', 'dict_nominate'].includes(game.phase) &&
            <button className="button button--secondary" disabled={disabled || game.paused} onClick={() => {
              if (window.confirm('Pominąć tego Lidera?')) withReason('skip_leader', 'Podaj powód pominięcia Lidera.')
            }}>Pomiń Lidera</button>}
          {canFinish && <button className="button button--secondary" disabled={disabled} onClick={() => {
            if (window.confirm('Zakończyć rozgrywanie kolejnych rund?')) {
              withReason('finish_game', 'Podaj powód wcześniejszego zakończenia rund.')
            }
          }}>Zakończ konkurencję wcześniej</button>}
          {canCancel && <button className="button button--secondary" disabled={disabled}
            onClick={() => withReason('cancel', 'Anulować konkurencję bez punktów? Wpisz powód.')}>Anuluj konkurencję</button>}
        </div>
      </details>}
    </section>
  )
}

function TimerControls({ game, disabled, command }: { game: GameSnapshot; disabled: boolean; command: Command }) {
  const [seconds, setSeconds] = useState(30)
  return (
    <div className="actions timer-controls">
      <button className="button button--secondary" disabled={disabled || Boolean(game.timerEnd) || game.timerRemainingMs === 0}
        onClick={() => command('timer_start')}>Uruchom lub wznów timer</button>
      <button className="button button--secondary" disabled={disabled || !game.timerEnd} onClick={() => command('timer_stop')}>Zatrzymaj timer</button>
      <form className="actions" onSubmit={(event) => { event.preventDefault(); command('timer_extend', { seconds }) }}>
        <label>Dodatkowe sekundy<input type="number" min="1" max="900" required value={seconds || ''} onChange={(event) => setSeconds(Number(event.target.value))} /></label>
        <button className="button button--secondary" disabled={disabled}>Przedłuż</button>
      </form>
    </div>
  )
}

function Controls({ game, disabled, command }: { game: GameSnapshot; disabled: boolean; command: Command }) {
  const phaseDisabled = disabled || game.paused
  const missing = (game.round?.eligible ?? 0) - (game.round?.submitted ?? 0)
  const early = game.round !== null && game.round.number < game.config.rounds
  const controls: Partial<Record<GameSnapshot['phase'], [EngineAction, string]>> = {
    negotiation: ['open_vote', 'Otwórz głosowanie'], closed: ['reveal', 'Ujawnij wyniki rundy'],
  }
  const next = controls[game.phase]

  function withReason(action: EngineAction, prompt: string) {
    const reason = window.prompt(prompt, '')?.trim()
    if (reason) command(action, { reason })
  }

  return (
    <section className="panel panel-stack" aria-label="Sterowanie konkurencją">
      <h2>Sterowanie konkurencją</h2>
      {game.phase === 'rules' && !game.configLocked && <GameConfig key={JSON.stringify(game.config)} config={game.config} disabled={phaseDisabled} command={command} />}
      {game.configLocked && game.phase === 'rules' && <p className="muted">Konfiguracja została zablokowana przy starcie rundy próbnej.</p>}
      {(game.phase === 'negotiation' || game.phase === 'voting') && <TimerControls game={game} disabled={phaseDisabled} command={command} />}
      <Readiness game={game} />
      {game.phase === 'voting' && missing > 0 && <p role="status">Brakujące głosy: {missing}. Możesz poczekać albo zamknąć rundę z podaniem powodu.</p>}
      <div className="actions">
        {game.phase === 'rules' && <>
          {!game.trialPlayed && <button className="button button--secondary" disabled={phaseDisabled} onClick={() => command('begin_trial')}>Rozpocznij rundę próbną</button>}
          <button className="button" disabled={phaseDisabled} onClick={() => command('begin_game')}>Rozpocznij Mniejszość</button>
        </>}
        {next && <button className="button" disabled={phaseDisabled} onClick={() => command(next[0])}>{next[1]}</button>}
        {game.phase === 'voting' && <button className="button" disabled={phaseDisabled} onClick={() => {
          if (missing > 0) withReason('close_vote', `Zamknąć głosowanie mimo ${missing} brakujących głosów? Wpisz powód.`)
          else command('close_vote')
        }}>Zamknij głosowanie</button>}
        {game.phase === 'closed' && <button className="button button--secondary" disabled={phaseDisabled} onClick={() => command('reopen_vote')}>Wróć do głosowania</button>}
        {game.phase === 'revealed' && early && (
          <button className="button" disabled={phaseDisabled} onClick={() => command('next')}>{game.round?.number === 0 ? 'Zakończ próbę' : 'Następna runda'}</button>
        )}
        {game.phase === 'revealed' && game.round && game.round.number > 0 && (
          <button className="button button--secondary" disabled={phaseDisabled} onClick={() => {
            if (early) withReason('finish_game', 'Zakończyć wcześniej i zatwierdzić ranking? Wpisz powód.')
            else if (window.confirm('Zakończyć konkurencję i zatwierdzić ranking?')) command('finish_game')
          }}>{early ? 'Zakończ wcześniej i rozlicz' : 'Rozlicz konkurencję'}</button>
        )}
        <button className="button button--secondary" disabled={disabled} onClick={() => command(game.paused ? 'resume' : 'pause')}>
          {game.paused ? 'Wznów konkurencję' : 'Wstrzymaj konkurencję'}
        </button>
      </div>
      <details>
        <summary>Operacje awaryjne</summary>
        <button className="button button--secondary" disabled={disabled} onClick={() => withReason('cancel', 'Anulować konkurencję bez punktów? Wpisz powód.')}>Anuluj konkurencję</button>
      </details>
    </section>
  )
}

export function EngineAdmin({ client, tournament, status, state, isTest, participants, disabled, refresh }: {
  client: LobbyClient; tournament: string; status: TournamentStatus; state: TimedEngineSnapshot
  isTest: boolean; disabled: boolean; refresh: () => void
  participants: readonly AdminParticipant[]
}) {
  const mutation = useAction()
  const { game, ranking, history, version, clock } = state
  const active = gameIsOpen(game)
  const locked = disabled || mutation.pending

  function filmCommand(action: string) {
    void mutation.run('film:'+version+':'+action, async () => {
      const send=(current:number)=>lobbyRpc(client,'game25_presentation',{p_tournament:tournament,p_game:game?.id ?? null,
        p_version:current,p_action:action,p_ms:null})
      try {
        return await send(version)
      } catch(error) {
        // A TV acknowledgement can arrive just before the operator's skip.
        if (!(error instanceof LobbyError) || error.code!=='state_changed' || action!=='skip' || !state.film) throw error
        const now=await lobbyRpc(client,'game25_engine_snapshot',{p_tournament:tournament})
        if (!game || now.game?.id!==game.id) throw error
        if (now.game.configLocked) return {ok:true}
        if (!now.film || now.film.path!==state.film.path) throw error
        return await send(now.version)
      } finally { refresh() }
    })
  }
  function command(action: EngineAction, options: EngineOptions = {}) {
    if (game?.automatic && (action==='begin_game'||action==='begin_trial')) {
      filmCommand(action)
      return
    }
    const args = { p_action: action, p_options: options, p_version: version, p_game: game?.id ?? null, p_tournament: tournament }
    void mutation.run(JSON.stringify(args), async (id) => {
      try {
        return await lobbyRpc(client, 'game25_engine_change', { ...args, p_request: id })
      } finally {
        // Lock subsequent commands until the snapshot includes the new engine version.
        refresh()
      }
    })
  }

  return (
    <div className="panel-stack engine-section">
      <LobbyErrorNotice error={mutation.error} />
      {status!=='finished' && (!active || (game?.automatic && !game.configLocked)) &&
        <FilmPanel client={client} tournament={tournament} refresh={refresh} state={state} disabled={locked} act={filmCommand} bypass={()=>filmCommand('without_film')} />}
      {game && active && !state.film && (game.automatic
        ? <AutoControls key={game.id} game={game} disabled={locked} ready={Boolean(state.automationReady)}
          test={isTest} participants={participants} command={command} startPlay={()=>filmCommand('start_play')} />
        : <Controls key={game.id} game={game} disabled={locked} command={command} />)}
      {!active && status !== 'finished' && <section className="panel panel-stack" aria-label="Menu konkurencji">
        <h2>Menu konkurencji</h2>
        {status === 'lobby' && <p className="muted">Rozpocznij turniej, aby wybrać konkurencję.</p>}
        {game ? <button className="button button--secondary" disabled={locked} onClick={() => command('menu')}>Wróć do menu</button> : (
          <ul className="catalog">{Object.entries(gameNames).map(([module,name])=><li key={module}>
            <button className="button" data-game={module} disabled={locked || status !== 'in_progress'}
              onClick={()=>command('prepare',{module})}>{name}</button></li>)}</ul>
        )}
        {!game && status === 'in_progress' && <details>
          <summary>Opcje zaawansowane</summary>
          <button className="button button--secondary" disabled={locked}
            onClick={() => command('prepare', { module: 'minority', mode: 'manual' })}>Przygotuj Mniejszość w trybie ręcznym</button>
        </details>}
      </section>}
      {game && !state.filmPending && <GamePresentation game={game} clock={clock} />}
      {status === 'finished' ? <RankingPanel entries={ranking} final /> : game?.key !== 'dictator' && game?.key !== 'race' && game?.key !== 'mutiny' &&
        <details className="panel"><summary>Ranking generalny</summary><RankingTableView entries={ranking} /></details>}
      {Boolean(history?.length) && <GameHistoryMenu client={client} tournament={tournament} history={history!}/>}
    </div>
  )
}
