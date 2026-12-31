import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { displayUrl, registrationUrl } from '../config/environment'
import { useEngine } from '../data/engine-hooks'
import { lobbyRpc } from '../data/lobby-api'
import type { AdminAction, LobbyClient } from '../data/lobby-api'
import { useAction, useLobbySnapshot } from '../data/lobby-hooks'
import { summarizeParticipants } from '../domain/tournament'
import { gameIsOpen } from '../domain/engine'
import { LobbyErrorNotice, RecoveryCode, SnapshotNotice, TestRoomBadge } from '../ui/LobbyFeedback'
import { useFinaleScene } from '../ui/TournamentFinale'
import { participantConnectionLabel, participantPresenceLabel, tournamentStatusLabel } from '../ui/labels'
import { AutomationDiagnostics } from './AutomationDiagnostics'
import { EngineAdmin } from './EngineAdmin'
import { TestRoomControls, useTestRoomActions } from './TestRoomControls'

export function AdminRoom({ client, tournament, onChange, onSelectRoom }: {
  client: LobbyClient; tournament: string; onChange: () => void; onSelectRoom: (id: string) => void
}) {
  const load = useCallback((signal: AbortSignal) => lobbyRpc(client, 'game25_admin_snapshot', { p_tournament: tournament }, signal), [client, tournament])
  const { data, error, refresh, synchronizing } = useLobbySnapshot(client, tournament, load)
  const engine = useEngine(client, tournament)
  const finale = useFinaleScene(engine.data ?? undefined, data?.status === 'finished')
  const mutation = useAction()
  const test = useTestRoomActions(client, tournament, refresh, onSelectRoom)
  const game = engine.data?.game ?? null
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [recovery, setRecovery] = useState<string | null>(null)
  const [diagnostics, setDiagnostics] = useState(false)

  async function change(action: AdminAction, participant: string | null = null, value: string | null = null) {
    if (!data) return
    const args = { p_action: action, p_tournament: tournament, p_version: data.version, p_participant: participant, p_value: value }
    if (action === 'reset' || action === 'add') setRecovery(null)
    const result = await mutation.run(JSON.stringify(args), (id) => lobbyRpc(client, 'game25_admin_change', { ...args, p_request: id }))
    refresh()
    if (!result) return
    if (action === 'start' || action === 'finish') onChange()
    if (action === 'rename') setEditing(null)
    if (action === 'add') setAdding(null)
    if (result.recoveryCode) setRecovery(result.recoveryCode)
  }

  function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (editing) void change('rename', editing.id, editing.name)
  }

  if (!data) return error ? <SnapshotNotice error={error} onRetry={refresh} /> : <p role="status">Wczytywanie turnieju…</p>

  const { activeCount, connectedCount } = summarizeParticipants(data.participants)
  const registration = registrationUrl(data.roomCode)
  const finished = data.status === 'finished'
  const waitingForSnapshot = synchronizing || engine.synchronizing || Boolean(error || engine.error)
  const disabled = mutation.pending || waitingForSnapshot || finished
  const gameActive = gameIsOpen(game)
  const startMessage = activeCount < 10
    ? 'Rozpocząć turniej i zamknąć rejestrację? Aktywnych graczy jest mniej niż 10.'
    : 'Rozpocząć turniej i zamknąć rejestrację?'

  return (
    <>
      <SnapshotNotice error={error || engine.error} stale={Boolean(game && waitingForSnapshot)}
        onRetry={() => { refresh(); engine.refresh() }} />
      <LobbyErrorNotice error={mutation.error} />
      <LobbyErrorNotice error={test.error} />
      {recovery && <RecoveryCode code={recovery} forAdmin onClose={() => setRecovery(null)} />}
      <section className="panel tournament-summary" aria-labelledby="turniej-heading">
        <div>
          <h2 id="turniej-heading">Stan turnieju</h2>
          {data.isTest && <TestRoomBadge />}
          <p className="phase">{tournamentStatusLabel[data.status]}</p>
          <p className="muted">{data.registrationOpen ? 'Rejestracja otwarta' : 'Rejestracja zamknięta'}</p>
        </div>
        <dl className="summary-stats">
          <div><dt>Aktywni uczestnicy</dt><dd>{activeCount} / 15</dd></div>
          <div><dt>Aktywni online</dt><dd>{connectedCount}</dd></div>
        </dl>
      </section>

      {finale.active && <section className="panel form-stack" aria-label="Prezentacja finału">
        <button className="button button--secondary" disabled={mutation.pending || Boolean(engine.error)}
          onClick={() => void mutation.run('skip-finale', () => lobbyRpc(client, 'game25_finale_skip', { p_tournament: tournament })).then(engine.refresh)}>
          Pomiń prezentację finału
        </button>
      </section>}
      {engine.data && <EngineAdmin client={client} tournament={tournament} status={data.status} state={engine.data}
        participants={data.participants}
        isTest={Boolean(data.isTest)} disabled={Boolean(engine.error || error) || synchronizing || engine.synchronizing}
        refresh={() => { engine.resync(); refresh() }} />}

      <details className="panel" onToggle={(event) => setDiagnostics(event.currentTarget.open)}>
        <summary>Opcje zaawansowane turnieju</summary>
        {diagnostics && <AutomationDiagnostics client={client} tournament={tournament} />}
      </details>

      <div className="admin-grid">
        <section className="panel" aria-labelledby="uczestnicy-heading">
          <h2 id="uczestnicy-heading">Uczestnicy</h2>
          {!finished && adding === null && (
            <button type="button" className="button button--secondary roster-add" disabled={disabled || gameActive || activeCount >= 15}
              onClick={() => { setEditing(null); setAdding('') }}>Dodaj ręcznie</button>
          )}
          {!finished && adding !== null && (
            <form className="form-stack roster-edit" onSubmit={(event) => { event.preventDefault(); void change('add', null, adding) }}>
              <label>Imię nowego uczestnika<input value={adding} required maxLength={32} onChange={(event) => setAdding(event.target.value)} /></label>
              <div className="actions">
                <button className="button" disabled={disabled || gameActive}>Dodaj uczestnika</button>
                <button className="button button--secondary" type="button" onClick={() => setAdding(null)}>Anuluj</button>
              </div>
            </form>
          )}
          {editing && (
            <form className="form-stack roster-edit" onSubmit={rename}>
              <label>Nowe imię<input value={editing.name} required maxLength={32} onChange={(event) => setEditing({ id: editing.id, name: event.target.value })} /></label>
              <div className="actions">
                <button className="button" disabled={disabled}>Zapisz imię</button>
                <button className="button button--secondary" type="button" onClick={() => setEditing(null)}>Anuluj</button>
              </div>
            </form>
          )}
          {data.participants.length === 0 ? <p className="muted empty-message">Lista uczestników jest pusta.</p> : (
            <div className="roster-scroll">
              <table className="roster">
                <thead><tr><th scope="col">Nazwa</th><th scope="col">Udział</th><th scope="col">Połączenie</th>{!finished && <th scope="col">Opcje</th>}</tr></thead>
                <tbody>
                  {data.participants.map(({ id, name, presence, connection, isBot }) => (
                    <tr key={id}>
                      <th scope="row">{name}{isBot && <span className="bot-label">Bot</span>}</th>
                      <td>{isBot && presence === 'withdrawn' ? 'Usunięty' : participantPresenceLabel[presence]}</td>
                      <td>{isBot ? (presence === 'active' ? 'Automatyczny' : '—') : participantConnectionLabel[connection]}</td>
                      {!finished && <td>
                        <div className="roster-actions">
                          <button disabled={disabled} onClick={() => { setAdding(null); setEditing({ id, name }) }}>Zmień imię</button>
                          {isBot ? (presence === 'active' && <button disabled={disabled || gameActive || test.busy}
                            onClick={() => void test.change('remove', { participant: id })}>Usuń bota</button>) : presence === 'withdrawn' ? (
                            <button disabled={disabled || gameActive} onClick={() => void change('restore', id)}>Przywróć</button>
                          ) : (
                            <button disabled={disabled || gameActive} onClick={() => {
                              if (window.confirm(`Wycofać uczestnika „${name}”? Historia pozostanie w turnieju.`)) void change('withdraw', id)
                            }}>Wycofaj</button>
                          )}
                          {!isBot && <button disabled={disabled} onClick={() => {
                            if (window.confirm(`Zresetować dostęp gracza „${name}”? Dotychczasowa sesja i kod wygasną.`)) void change('reset', id)
                          }}>Resetuj dostęp</button>}
                        </div>
                      </td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="panel-stack">
          <section className="panel form-stack" aria-labelledby="rejestracja-heading">
            <h2 id="rejestracja-heading">Rejestracja</h2>
            <p>Kod pokoju <strong className="room-code">{data.roomCode}</strong></p>
            {registration ? <a className="text-link registration-link" href={registration}>{registration}</a> : (
              <p className="muted">Ustaw VITE_APP_BASE_URL na adres aplikacji w sieci lokalnej, aby udostępnić link i QR.</p>
            )}
            <div className="actions">
              <a className="button button--secondary" href={displayUrl(tournament, data.displayToken)} target="_blank" rel="noreferrer">Otwórz ekran TV</a>
              {!finished && <button className="button" disabled={disabled || gameActive} onClick={() => void change(data.registrationOpen ? 'close_registration' : 'open_registration')}>
                {data.registrationOpen ? 'Zamknij rejestrację' : 'Otwórz rejestrację'}
              </button>}
            </div>
            {data.status === 'lobby' && <button className="button button--secondary" disabled={disabled} onClick={() => {
              if (window.confirm(startMessage)) void change('start')
            }}>Rozpocznij turniej</button>}
            {data.status === 'in_progress' && <button className="button button--secondary" disabled={disabled || gameActive} onClick={() => {
              if (window.confirm('Zakończyć turniej i zamknąć rejestrację?')) void change('finish')
            }}>Zakończ turniej</button>}
          </section>

          {data.isTest && <TestRoomControls room={data} game={game} disabled={waitingForSnapshot || mutation.pending}
            busy={test.busy} onChange={(action, options) => void test.change(action, options)} onReset={() => void test.reset()} />}
          {gameActive && <p className="muted">Skład, rejestrację i zakończenie turnieju odblokuje rozliczenie lub anulowanie konkurencji.</p>}
        </div>
      </div>
    </>
  )
}
