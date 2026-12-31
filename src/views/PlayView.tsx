import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { RaceControls } from './RaceControls'
import { appConfig } from '../config/app'
import { gameNames } from '../domain/engine'
import { MutinyControls } from './MutinyControls'
import { useEngine } from '../data/engine-hooks'
import { ensureAnonymous, isTransientLobbyError, LobbyError, lobbyClient, lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction, useLobbySnapshot, useSession } from '../data/lobby-hooks'
import { normalizeRecoveryCode, roomCode, validRecoveryCode, validRoomCode } from '../domain/access'
import { AppShell } from '../ui/AppShell'
import { Captcha, captchaEnabled } from '../ui/Captcha'
import { LobbyErrorNotice, SetupNotice, SnapshotNotice, TestRoomBadge } from '../ui/LobbyFeedback'
import { TournamentDate } from '../ui/TournamentDate'
import { GamePresentation, RankingPanel } from '../ui/TournamentGame'
import { GameHistoryMenu } from '../ui/GameHistoryMenu'
import { MinorityBallot } from './MinorityBallot'
import { MarketControls } from './MarketControls'
import { DictatorControls } from './DictatorControls'
import { PlayerSettings } from './PlayerSettings'

const lastRoomKey = 'game25-last-room'

function PlayHeading() {
  return <div className="page-heading"><p className="muted"><TournamentDate /></p><h1>Widok uczestnika</h1></div>
}

function lastRoom(): string {
  try { return window.localStorage.getItem(lastRoomKey) ?? '' } catch { return '' }
}

function RoomForm({ initial, select }: { initial: string; select: (room: string) => void }) {
  const [code, setCode] = useState(initial)
  const [invalid, setInvalid] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formatted = roomCode(code)
    if (validRoomCode(formatted)) select(formatted)
    else setInvalid(true)
  }

  return (
    <section className="panel form-panel show-join" aria-labelledby="pokoj-heading">
      <h2 id="pokoj-heading">Dołącz do {appConfig.name}</h2>
      <p className="muted">Zeskanuj QR z telewizora albo wpisz kod pokoju.</p>
      <form className="form-stack" onSubmit={submit}>
        <label>Kod pokoju<input className="room-code" value={code} placeholder="000000" autoCapitalize="characters" spellCheck={false} autoComplete="off" required
          onChange={(event) => { setCode(event.target.value); setInvalid(false) }} /></label>
        <LobbyErrorNotice error={invalid ? new LobbyError('invalid_room') : null} />
        <button className="button">Dalej</button>
      </form>
    </section>
  )
}

function PlayerRoom({ client, room, changeRoom }: { client: LobbyClient; room: string; changeRoom: () => void }) {
  const session = useSession(client)
  const [choice, setChoice] = useState<'join' | 'recover' | null>(null)
  const [name, setName] = useState('')
  const [enteredRecovery, setEnteredRecovery] = useState('')
  const [settings, setSettings] = useState(false)
  const [captcha, setCaptcha] = useState<string>()
  const [challenge, setChallenge] = useState(0)
  const [tournament, setTournament] = useState<string | null>(null)
  const heartbeat = useRef<{ user: string; at: number } | null>(null)
  const user = session?.user.id
  const mutation = useAction()
  const load = useCallback(async (signal: AbortSignal) => {
    const now = Date.now()
    const previous = heartbeat.current
    const touch = !previous || previous.user !== user || now < previous.at || now - previous.at >= 15_000
    const result = await lobbyRpc(client, 'game25_player_snapshot', { p_room: room, p_touch: touch }, signal)
    if (!signal.aborted) {
      if (touch && user) heartbeat.current = { user, at: now }
      setTournament(result.id)
    }
    return result
  }, [client, room, user])
  const snapshot = useLobbySnapshot(client, tournament, session ? load : null, session?.user.id)
  const resyncPlayer = snapshot.resync
  const data = session ? snapshot.data : null
  const engine = useEngine(client, data?.id ?? null, session?.user.id)
  const prepared = engine.data?.game
  const game = prepared?.phase === 'cancelled' || (prepared?.automatic && !prepared.configLocked) ? null : prepared
  const finished = data?.status === 'finished'

  useEffect(() => {
    if (!data?.id) return
    try { window.localStorage.setItem(lastRoomKey, room) } catch { /* Session still works until the browser clears it. */ }
  }, [data?.id, room])

  useEffect(() => {
    if (engine.error?.code === 'forbidden') resyncPlayer()
  }, [engine.error?.code, resyncPlayer])

  const revoked = snapshot.error?.code === 'session_revoked'
  const mode = choice ?? (revoked ? 'recover' : 'join')
  const needsCaptcha = !session && captchaEnabled
  const sharedError = snapshot.error?.code === 'not_registered' ? null : snapshot.error ?? engine.error
  const reconnecting = isTransientLobbyError(sharedError)
  const synchronized = !sharedError && !snapshot.synchronizing && !engine.synchronizing
  const completed = engine.data?.completedModules.length ?? 0

  async function submit(action: 'join' | 'recover') {
    const value = action === 'join' ? name.trim() : normalizeRecoveryCode(enteredRecovery)
    const result = await mutation.run(JSON.stringify([action, value]), async (id) => {
      if (action === 'recover' && !validRecoveryCode(value)) throw new LobbyError('invalid_recovery')
      await ensureAnonymous(client, captcha)
      return lobbyRpc(client, 'game25_player_submit', { p_room: room, p_request: id, p_action: action, p_value: value })
    })
    if (!result) {
      if (needsCaptcha) {
        setCaptcha(undefined)
        setChallenge((value) => value + 1)
      }
      return
    }
    setEnteredRecovery('')
    snapshot.resync()
  }

  const loading = session === undefined || (session && !snapshot.data && (!snapshot.error || reconnecting))

  if (data && !revoked && engine.data?.film && engine.data.game) return (
    <main className="panel-stack" style={{ minHeight: '100dvh', placeContent: 'center', textAlign: 'center', padding: '1rem' }}>
      <h1>{gameNames[engine.data.game.key]}</h1>
      <p>Obejrzyj instrukcję na telewizorze</p>
    </main>
  )

  return (
    <AppShell view="play" headerAction={data && <button className="settings-toggle" type="button" title="Ustawienia uczestnika"
      aria-label="Ustawienia uczestnika" aria-haspopup="dialog" onClick={() => setSettings(true)}><span aria-hidden="true">⚙</span></button>}>
      {!data && <PlayHeading />}
      <div className={data ? 'panel-stack play-stage' : 'panel-stack'}>
      {data?.isTest && <TestRoomBadge />}
      <SnapshotNotice error={sharedError} stale={Boolean(game && !synchronized)}
        onRetry={sharedError && !revoked ? () => { snapshot.resync(); engine.resync() } : undefined} />
      <LobbyErrorNotice error={mutation.error} />
      {loading && <p role="status">Sprawdzanie sesji uczestnika…</p>}
      {data && (
        <>
          {data.participant.presence === 'withdrawn' && <p className="muted">Twój udział został wycofany. Skontaktuj się z administratorem.</p>}
          {engine.data && !game && !finished && <section className="panel panel-stack play-progress" aria-label="Postęp turnieju">
            <p className="player-lobby-name">{data.participant.name}</p>
            <h2>Rozegrane konkurencje: {completed}</h2>
            <p className="muted">{data.status === 'lobby' ? 'Poczekaj na rozpoczęcie turnieju.' : 'Czekamy na kolejną konkurencję.'}</p>
          </section>}
          {game && !finished && engine.data && <GamePresentation game={game} clock={engine.data.clock} ownId={data.participant.id} />}
          {game && !finished && data.status === 'in_progress' && (game.key === 'market'
            ? <MarketControls key={`${game.id}:${game.round?.id}:${game.phase}`} client={client} tournament={data.id}
              game={game} disabled={!synchronized} refresh={engine.resync} />
            : game.key === 'dictator' ? <DictatorControls key={game.id} client={client}
              tournament={data.id} participant={data.participant.id} game={game} disabled={!synchronized} refresh={engine.resync} />
            : game.key === 'race' ? <RaceControls key={`${game.id}:${game.round?.id}`} client={client}
              tournament={data.id} participant={data.participant.id} game={game} disabled={!synchronized} refresh={engine.resync} />
            : game.key === 'mutiny' ? <MutinyControls key={`${game.id}:${game.round?.id}:${game.phase}`} client={client}
              tournament={data.id} game={game} disabled={!synchronized} refresh={engine.resync} />
              : <MinorityBallot key={`${game.id}:${game.round?.id}`} client={client} tournament={data.id}
              game={game} disabled={!synchronized} refresh={engine.resync} />)}
          {engine.data && (finished || !game) && <RankingPanel entries={engine.data.ranking} final={finished} ownId={data.participant.id} />}
          {(finished || !game) && Boolean(engine.data?.history?.length) &&
            <GameHistoryMenu client={client} tournament={data.id} history={engine.data!.history!} ownId={data.participant.id}/>}
          {settings && <PlayerSettings client={client} tournament={data.id} name={data.participant.name} connected={synchronized}
            changeRoom={changeRoom} close={() => setSettings(false)} rotate={async (id) => {
              const { recoveryCode } = await lobbyRpc(client, 'game25_player_submit', {
                p_room: room, p_action: 'rotate', p_request: id, p_value: null,
              })
              return recoveryCode
            }} />}
        </>
      )}
      {!data && !loading && (
        <section className="panel form-panel show-join" aria-labelledby="dolacz-heading">
          <h2 id="dolacz-heading">{mode === 'join' ? 'Dołącz do turnieju' : 'Odzyskaj dostęp'}</h2>
          <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void submit(mode) }}>
            {mode === 'join' ? (
              <label>Imię lub pseudonim<input value={name} onChange={(event) => setName(event.target.value)} maxLength={32} autoComplete="nickname" required /></label>
            ) : (
              <label>Kod odzyskiwania<input type="password" value={enteredRecovery} onChange={(event) => setEnteredRecovery(event.target.value)} autoComplete="off" spellCheck={false} required /></label>
            )}
            {needsCaptcha && <Captcha key={challenge} onToken={setCaptcha} />}
            <button className="button" disabled={mutation.pending || (needsCaptcha && !captcha)}>
              {mode === 'join' ? 'Dołącz do gry' : 'Odzyskaj dostęp'}
            </button>
          </form>
          {!revoked && <button className="button button--secondary" disabled={mutation.pending} onClick={() => {
            mutation.clearError()
            setChoice(mode === 'join' ? 'recover' : 'join')
          }}>{mode === 'join' ? 'Mam kod odzyskiwania' : 'Wróć do rejestracji'}</button>}
        </section>
      )}
      {!data && <button className="button button--secondary" disabled={mutation.pending} onClick={changeRoom}>Użyj innego kodu pokoju</button>}
      </div>
    </AppShell>
  )
}

export default function PlayView() {
  const client = lobbyClient('player')
  const [params, setParams] = useSearchParams()
  const queryRoom = params.get('room')
  const code = roomCode(queryRoom ?? lastRoom())
  if (client && validRoomCode(code)) {
    return <PlayerRoom key={code} client={client} room={code} changeRoom={() => setParams({ room: '' })} />
  }

  return (
    <AppShell view="play">
      <PlayHeading />
      {!client ? <SetupNotice /> : <RoomForm initial={code} select={(room) => setParams({ room })} />}
    </AppShell>
  )
}
