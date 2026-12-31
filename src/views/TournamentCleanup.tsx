import { useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import type { CleanupTarget } from '../domain/tournament'
import { LobbyErrorNotice } from '../ui/LobbyFeedback'
import { tournamentStatusLabel } from '../ui/labels'

const created = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium' })

export function TournamentCleanup({ client, onDeleted }: { client: LobbyClient; onDeleted: (ids: string[]) => void }) {
  const [preview, setPreview] = useState<CleanupTarget[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [removed, setRemoved] = useState(0)
  const action = useAction()

  async function load() {
    const result = await action.run('cleanup-preview', () => lobbyRpc(client, 'game25_cleanup_preview', {}))
    if (result) {
      setPreview(result.items)
      setSelected([])
    }
  }

  async function remove() {
    const items = (preview ?? []).filter(({ id }) => selected.includes(id))
    if (items.length === 0 || !window.confirm(`Trwale usunąć ${items.length} wybranych pokoi i dane wymienione w podglądzie?`)) return
    const result = await action.run('cleanup-apply', () => lobbyRpc(client, 'game25_cleanup_apply', {
      p_items: items.map(({ id, fingerprint }) => ({ id, fingerprint })),
    }))
    if (result) {
      setRemoved(result.deleted)
      setPreview(null)
      setSelected([])
      onDeleted(items.map(({ id }) => id))
    }
  }

  return (
    <section className="panel-stack" aria-label="Czyszczenie starych pokoi">
      <button className="button button--secondary" disabled={action.pending} onClick={() => void load()}>Pobierz podgląd usuwania</button>
      <LobbyErrorNotice error={action.error} />
      {removed > 0 && <p role="status">Usunięte pokoje: {removed}.</p>}
      {preview && (preview.length === 0 ? <p>Brak pokoi spełniających warunki usunięcia.</p> : <>
        <p>Wybierz stare pokoje testowe lub puste poczekalnie. Potwierdzenie trwale usuwa tylko zaznaczone dane.</p>
        <ul className="cleanup-list">{preview.map((item) => (
          <li key={item.id}><label className="checkbox-row">
            <input type="checkbox" checked={selected.includes(item.id)} disabled={action.pending || selected.length === 50 && !selected.includes(item.id)}
              onChange={(event) => setSelected(event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))} />
            <span><strong>{item.roomCode}</strong> · {item.isTest ? 'Testowy' : 'Pusta poczekalnia'} · {item.archived ? 'Archiwum' : tournamentStatusLabel[item.status]}
              <br />{created.format(new Date(item.createdAt))} · Uczestnicy {item.participants} · Konkurencje {item.games}</span>
          </label></li>
        ))}</ul>
        <button className="button button--secondary" disabled={action.pending || selected.length === 0} onClick={() => void remove()}>Usuń zaznaczone pokoje</button>
      </>)}
    </section>
  )
}
