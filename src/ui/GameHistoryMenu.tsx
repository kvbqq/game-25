import { useCallback, useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useLobbySnapshot } from '../data/lobby-hooks'
import { gameNames } from '../domain/engine'
import type { EngineSnapshot } from '../domain/engine'
import { LobbyErrorNotice } from './LobbyFeedback'
import { GameHistory, GamePresentation } from './TournamentGame'

export function GameHistoryMenu({ client, tournament, history, ownId }: {
  client: LobbyClient
  tournament: string
  history: NonNullable<EngineSnapshot['history']>
  ownId?: string
}) {
  const [selected, setSelected] = useState('')
  const load = useCallback((signal: AbortSignal) =>
    lobbyRpc(client, 'game25_game_history', { p_tournament: tournament, p_game: selected }, signal),
  [client, tournament, selected])
  const { data, error, refresh } = useLobbySnapshot(client, null, selected ? load : null)
  return <details className="panel"><summary>Historia konkurencji · {history.length}</summary>
    <label>Rozegrana konkurencja<select value={selected} onChange={(event) => setSelected(event.target.value)}>
      <option value="">Wybierz rozegranie</option>
      {history.map(({ id, key, number }) => <option key={id} value={id}>{gameNames[key]} · rozegranie {number}</option>)}
    </select></label>
    <LobbyErrorNotice error={error} onRetry={refresh} />
    {data?.id === selected && (data.key === 'minority'
      ? <GameHistory game={data} ownId={ownId} />
      : <GamePresentation game={data} clock={null} ownId={ownId} />)}
  </details>
}
