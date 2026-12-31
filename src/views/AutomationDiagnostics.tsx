import { useCallback } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useLobbySnapshot } from '../data/lobby-hooks'
import { phaseLabels } from '../ui/TournamentGame'

const dateFormat = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'short', timeStyle: 'medium' })

export function AutomationDiagnostics({ client, tournament }: { client: LobbyClient; tournament: string }) {
  const load = useCallback((signal: AbortSignal) =>
    lobbyRpc(client, 'game25_admin_diagnostics', { p_tournament: tournament }, signal), [client, tournament])
  const { data, error, synchronizing } = useLobbySnapshot(client, null, load, tournament, 5_000)
  const backend = error ? 'Brak potwierdzenia połączenia' : synchronizing ? 'Sprawdzanie połączenia' : 'Połączono'
  const stale = data?.lastSuccessAt && Date.parse(data.serverNow) - Date.parse(data.lastSuccessAt) > 20_000

  return (
    <dl className="diagnostic-list" aria-label="Diagnostyka automatyzacji">
      <div><dt>Połączenie z Supabase</dt><dd>{backend}</dd></div>
      {data && <>
        <div><dt>Ostatni poprawny przebieg</dt><dd>{data.lastSuccessAt ? dateFormat.format(new Date(data.lastSuccessAt)) : 'Brak wpisu'}{stale && ' · ponad 20 s temu'}</dd></div>
        <div><dt>Połączeni / rozłączeni gracze</dt><dd>{data.connected} / {data.disconnected}</dd></div>
        <div><dt>Faza</dt><dd>{data.phase ? `${data.paused ? 'Pauza · ' : ''}${phaseLabels[data.phase]}` : 'Lobby'}</dd></div>
        <div><dt>Termin zakończenia fazy</dt><dd>{data.deadline ? dateFormat.format(new Date(data.deadline)) : 'Timer nie pracuje'}</dd></div>
        <div><dt>Ostatni błąd automatyzacji w tym pokoju</dt><dd>{data.lastError
          ? `${dateFormat.format(new Date(data.lastError.at))} · ${data.lastError.code}` : 'Brak wpisu'}</dd></div>
      </>}
    </dl>
  )
}
