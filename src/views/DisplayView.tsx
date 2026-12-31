import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { appConfig } from '../config/app'
import { registrationUrl } from '../config/environment'
import { useEngine } from '../data/engine-hooks'
import { ensureAnonymous, lobbyClient, lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction, useLobbySnapshot, useSession } from '../data/lobby-hooks'
import { AppShell } from '../ui/AppShell'
import { Captcha, captchaEnabled } from '../ui/Captcha'
import { LobbyErrorNotice, SetupNotice, SnapshotNotice, TestRoomBadge } from '../ui/LobbyFeedback'
import { TournamentDate } from '../ui/TournamentDate'
import { tournamentStatusLabel } from '../ui/labels'
import { RegistrationQr } from '../ui/RegistrationQr'
import { GamePresentation, RankingPanel } from '../ui/TournamentGame'
import { TvSound } from '../ui/TvSound'
import { FilmScreen, filmSource, useFilmVolume } from './FilmScreen'
import { TournamentFinale, useFinaleScene } from '../ui/TournamentFinale'

function LobbyName({ name }: { name: string }) {
  const box = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const frame = box.current
    const label = text.current
    if (!frame || !label) return
    const fit = () => {
      label.style.fontSize = ''
      const available = frame.clientWidth
      const width = label.getBoundingClientRect().width
      if (available > 0 && width > available) label.style.fontSize = `${100 * (available - 1) / width}%`
    }
    fit()
    let frameId=0
    const observer = new ResizeObserver(()=>{
      cancelAnimationFrame(frameId)
      frameId=requestAnimationFrame(fit)
    })
    observer.observe(frame)
    return () => { observer.disconnect(); cancelAnimationFrame(frameId) }
  }, [name])
  return <div className="display-name-frame" ref={box}><span ref={text}>{name}</span></div>
}

function DisplayRoom({ client, tournament, token, onAuthorized }: {
  client: LobbyClient
  tournament: string
  token: string | null
  onAuthorized: () => void
}) {
  const session = useSession(client)
  const action = useAction()
  const [captcha, setCaptcha] = useState<string>()
  const [challenge, setChallenge] = useState(0)
  const load = useCallback((signal: AbortSignal) => lobbyRpc(client, 'game25_display_snapshot', { p_tournament: tournament }, signal), [client, tournament])
  const { data, error, refresh, synchronizing } = useLobbySnapshot(client, tournament, session ? load : null, session?.user.id)
  const finished = data?.status === 'finished'
  // The lobby and engine snapshots can arrive out of order. Load a fresh engine snapshot once the lobby confirms the finish.
  const engineScope = session && `${session.user.id}:${finished ? 'finished' : 'active'}`
  const engine = useEngine(client, data?.id ?? null, engineScope || undefined)
  const finale = useFinaleScene(engine.data ?? undefined, finished)
  const volume=useFilmVolume()
  const needsCaptcha = !session && captchaEnabled

  async function connect() {
    if (!token) return
    const result = await action.run('connect', async () => {
      await ensureAnonymous(client, captcha)
      return lobbyRpc(client, 'game25_display_authorize', { p_tournament: tournament, p_token: token })
    })
    if (result) {
      onAuthorized()
      refresh()
    } else if (needsCaptcha) {
      setCaptcha(undefined)
      setChallenge((value) => value + 1)
    }
  }

  if (!data) {
    if (session === undefined || action.pending || (session && !error)) return <p role="status">Łączenie ekranu z turniejem…</p>
    return (
      <section className="panel form-panel">
        <h2>Ekran publiczny</h2>
        {token && <p className="muted">Połącz telewizor z wybranym turniejem.</p>}
        <SnapshotNotice error={error?.code === 'forbidden' && token ? null : error} onRetry={refresh} />
        <LobbyErrorNotice error={action.error} />
        {token ? (
          <>
            {needsCaptcha && <Captcha key={challenge} onToken={setCaptcha} />}
            <button className="button" disabled={needsCaptcha && !captcha} onClick={() => void connect()}>Połącz ekran</button>
          </>
        ) : <p className="muted">Otwórz ekran TV z panelu administratora.</p>}
      </section>
    )
  }

  const link = data.registrationOpen && !error ? registrationUrl(data.roomCode) : null
  const game = engine.data?.game
  const presentation = game?.phase === 'cancelled' || (game?.automatic && !game.configLocked) ? null : game
  const showRanking = Boolean(engine.data && (data.status === 'finished' || (!presentation && data.status === 'in_progress')))
  const source=engine.data && !finished && filmSource(engine.data)
  const sound = <><TvSound game={finished ? null : presentation ?? null} clock={engine.data?.clock ?? null} finished={finished}
    film={Boolean(engine.data?.film)} onFilmVolume={volume.apply}
    finale={finale.active && engine.data?.finale ? { ...finale.scene, id: engine.data.finale.startedAt, elapsed: finale.elapsed } : null}
    connected={!error && !engine.error}
    synchronizing={!engine.data || synchronizing || engine.synchronizing} />
    {engine.data && source && <FilmScreen key={source} client={client} tournament={tournament} state={engine.data}
      source={source} refresh={engine.refresh} attach={volume.attach}/>}
    </>

  if (engine.data?.film && source) return <>{sound}</>

  if (finished && !engine.data) return <>
    {sound}
    <div className="tv-stage tv-stage--ranking">
      <SnapshotNotice error={error || engine.error} onRetry={() => { refresh(); engine.refresh() }}/>
      {!engine.error && <p role="status">Wczytywanie finału…</p>}
    </div>
  </>

  if (engine.data && (showRanking || (presentation && !data.registrationOpen))) {
    return <>
      {sound}
      <div className={`tv-stage${showRanking ? ' tv-stage--ranking' : ''}`}>
        {data.isTest && <TestRoomBadge />}
        <SnapshotNotice error={error || engine.error} stale={synchronizing || engine.synchronizing}
          onRetry={() => { refresh(); engine.refresh() }} />
        {showRanking ? (
          <div className={link ? 'display-grid tv-ranking-with-qr' : 'panel-stack'}>
            {link && <RegistrationQr key={link} link={link} roomCode={data.roomCode} />}
            {data.registrationOpen && !link && <p className="show-ranking-room">Kod pokoju <strong className="room-code">{data.roomCode}</strong></p>}
            {data.status === 'finished'
              ? <TournamentFinale entries={engine.data.ranking} scene={finale.scene} elapsed={finale.elapsed}/>
              : <RankingPanel entries={engine.data.ranking} tv/>}
          </div>
        ) : presentation && <GamePresentation game={presentation} clock={engine.data.clock} tv />}
      </div>
    </>
  }

  return <>
    {sound}
    <div className="show-lobby">
      {data.isTest && <TestRoomBadge />}
      <SnapshotNotice error={error || engine.error} onRetry={() => { refresh(); engine.refresh() }} />
      <div className="display-heading">
        <p className="muted"><TournamentDate /></p>
        <div><span className="show-wordmark">{appConfig.name}</span><h1>{tournamentStatusLabel[data.status]}</h1></div>
      </div>
      <div className={link ? 'display-grid' : 'panel-stack'}>
        {link && <RegistrationQr key={link} link={link} />}
        <section className="panel display-roster" aria-labelledby="display-roster-heading">
          <div className="show-roster-head"><h2 id="display-roster-heading">Uczestnicy</h2>
            <p>{data.connectedCount} połączonych <span>·</span> {data.participants.length} / 15 miejsc</p>
          </div>
          <dl className="display-stats">
            <div><dt>Kod pokoju</dt><dd className="room-code">{data.roomCode}</dd></div>
            <div><dt>Rejestracja</dt><dd>{data.registrationOpen?'Otwarta':'Zamknięta'}</dd></div>
          </dl>
          {data.registrationOpen && !link && !error && <p className="muted">Wpisz kod pokoju w widoku uczestnika. Aby wyświetlić QR, ustaw adres aplikacji w sieci lokalnej.</p>}
          <ul className="display-names" role="list">
            {data.participants.map(({ id, name, isBot }) => <li key={id}>
              <LobbyName name={name} />
              {isBot && <span className="bot-label">Bot</span>}
            </li>)}
          </ul>
        </section>
      </div>
    </div>
  </>
}

export default function DisplayView() {
  const client = lobbyClient('display')
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const tournament = params.get('tournament') ?? ''
  const validTournament = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tournament)
  const token = new URLSearchParams(location.hash.slice(1)).get('access')

  return (
    <AppShell view="display">
      {!client ? <SetupNotice /> : validTournament ? (
        <DisplayRoom key={tournament} client={client} tournament={tournament} token={token}
          onAuthorized={() => void navigate({ pathname: location.pathname, search: location.search }, { replace: true })} />
      ) : (
        <div className="display-heading">
          <h1>Ekran publiczny</h1>
          <p className="muted">Otwórz ekran TV z panelu administratora.</p>
        </div>
      )}
    </AppShell>
  )
}
