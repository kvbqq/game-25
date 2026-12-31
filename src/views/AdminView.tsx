import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { LobbyError, lobbyClient, lobbyRpc, signInAdmin } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction, useLobbySnapshot, useSession } from '../data/lobby-hooks'
import { AppShell } from '../ui/AppShell'
import { Captcha, captchaEnabled } from '../ui/Captcha'
import { LobbyErrorNotice, SetupNotice } from '../ui/LobbyFeedback'
import { tournamentStatusLabel } from '../ui/labels'
import { AdminRoom } from './AdminRoom'
import { TournamentCleanup } from './TournamentCleanup'

function AdminSignIn({ client }: { client: LobbyClient }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [captcha, setCaptcha] = useState<string>()
  const [challenge, setChallenge] = useState(0)
  const action = useAction()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const success = await action.run('login', () => signInAdmin(client, email.trim(), password, captcha))
    if (!success && captchaEnabled) {
      setCaptcha(undefined)
      setChallenge((value) => value + 1)
    }
  }

  return (
    <section className="panel form-panel" aria-labelledby="admin-login">
      <h2 id="admin-login">Logowanie administratora</h2>
      <form className="form-stack" onSubmit={submit}>
        <label>Adres e-mail<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
        <label>Hasło<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
        <Captcha key={challenge} onToken={setCaptcha} />
        <LobbyErrorNotice error={action.error} />
        <button className="button" disabled={action.pending || (captchaEnabled && !captcha)}>Zaloguj</button>
      </form>
    </section>
  )
}

function AdminDashboard({ client, userId }: { client: LobbyClient; userId: string }) {
  const storageKey = `game25-admin-room-${userId}`
  const [selected, setSelected] = useState(() => {
    try { return window.sessionStorage.getItem(storageKey) ?? '' } catch { return '' }
  })
  const mutation = useAction()
  const load = useCallback(() => lobbyRpc(client, 'game25_admin_rooms', {}), [client])
  const { data, error, refresh, resync } = useLobbySnapshot(client, null, load)
  const rooms = data?.rooms ?? []
  const selectedRoom = rooms.find(({id})=>id===selected)
  const current = [false, true].map((test) => (selectedRoom && Boolean(selectedRoom.isTest)===test ? selectedRoom : undefined)
    ?? rooms.find((item) => Boolean(item.isTest) === test && item.current)
    ?? rooms.find((item) => Boolean(item.isTest) === test && item.current === undefined))
  const other = rooms.filter((item) => !current.some((entry) => entry?.id === item.id))
  const room = selected ? selectedRoom?.id : current[0]?.id || current[1]?.id

  function selectRoom(id: string) {
    setSelected(id)
    try { window.sessionStorage.setItem(storageKey, id) } catch { /* The current tab retains its selection. */ }
    resync()
  }

  async function create(test = false) {
    const procedure = test ? 'game25_test_create' : 'game25_admin_create'
    const result = await mutation.run(procedure, (id) => lobbyRpc(client, procedure, { p_request: id }))
    if (result) selectRoom(result.id)
  }

  async function signOut() {
    await mutation.run('logout', async () => {
      const { error: failure } = await client.auth.signOut({ scope: 'local' })
      if (failure) throw new LobbyError('connection')
      return true
    })
  }

  return (
    <>
      <div className="room-toolbar">
        <button className="button button--secondary" disabled={mutation.pending} onClick={() => void signOut()}>Wyloguj</button>
      </div>
      <LobbyErrorNotice error={error} onRetry={error?.code !== 'forbidden' ? refresh : undefined} />
      <LobbyErrorNotice error={mutation.error} />
      {!data && !error && <p role="status">Sprawdzanie dostępu administratora…</p>}
      {data && selected && !selectedRoom && <div>
        <p role="status">Wczytywanie wybranego pokoju…</p>
        <button className="button button--secondary" onClick={()=>selectRoom('')}>Wróć do listy pokoi</button>
      </div>}
      {data && (!selected || selectedRoom) && <div className="current-tournaments">
        {[false, true].filter((test) => !test || data.testRoomsAvailable).map((test) => {
          const item = current[test ? 1 : 0]
          const title = test ? 'Bieżący turniej testowy' : 'Bieżący turniej właściwy'
          return <section className="panel panel-stack" aria-label={title} key={title}>
            <h2>{title}</h2>
            {item && <p><strong className="room-code">{item.roomCode}</strong> · {tournamentStatusLabel[item.status]}</p>}
            <div className="actions">
              {item && <button className="button" aria-pressed={room === item.id} onClick={() => selectRoom(item.id)}>
                {item.status === 'in_progress' ? 'Wznów turniej' : 'Otwórz turniej'}
              </button>}
              <button className="button button--secondary" disabled={mutation.pending} onClick={() => {
                if (!item || window.confirm('Utworzyć nowy pokój? Obecny pozostanie w historii.')) void create(test)
              }}>{item ? (test ? 'Nowy turniej testowy' : 'Nowy turniej') : (test ? 'Utwórz turniej testowy' : 'Utwórz turniej')}</button>
            </div>
          </section>
        })}
      </div>}
      {(other.length > 0 || data?.cleanupAvailable) && <details className="panel room-archive">
        <summary>Archiwum i czyszczenie</summary>
        {other.length > 0 && <label>Pozostałe turnieje<select value={other.some(({ id }) => room === id) ? room : ''}
          onChange={(event) => { if (event.target.value) selectRoom(event.target.value) }}>
          <option value="">Wybierz pokój</option>
          {other.map(({ id, roomCode, status, isTest }) => <option key={id} value={id}>{roomCode} · {isTest ? 'Testowy' : 'Właściwy'} · {tournamentStatusLabel[status]}</option>)}
        </select></label>}
        {data?.cleanupAvailable && <TournamentCleanup client={client} onDeleted={(ids) => {
          if (selected && ids.includes(selected)) selectRoom('')
          refresh()
        }} />}
      </details>}
      {data && room && !mutation.pending && <AdminRoom key={room} client={client} tournament={room} onChange={refresh} onSelectRoom={selectRoom} />}
    </>
  )
}

function AdminSession({ client }: { client: LobbyClient }) {
  const session = useSession(client)
  if (session === undefined) return <p role="status">Wczytywanie sesji…</p>
  return session ? <AdminDashboard key={session.user.id} client={client} userId={session.user.id} /> : <AdminSignIn client={client} />
}

export default function AdminView() {
  const client = lobbyClient('admin')
  return (
    <AppShell view="admin">
      <div className="page-heading"><h1>Panel administratora</h1></div>
      {client ? <AdminSession client={client} /> : <SetupNotice />}
    </AppShell>
  )
}
