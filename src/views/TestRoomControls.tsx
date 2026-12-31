import { useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient, TestAction } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import { COLORS, gameIsOpen } from '../domain/engine'
import type { EngineOptions, GameSnapshot } from '../domain/engine'
import type { AdminLobbySnapshot } from '../domain/tournament'
import { colorLabels } from '../ui/TournamentGame'

export function TestRoomControls({ room, game, disabled, busy, onChange, onReset }: {
  room: AdminLobbySnapshot
  game: GameSnapshot | null
  disabled: boolean
  busy: boolean
  onChange: (action: TestAction, options: EngineOptions) => void
  onReset: () => void
}) {
  const [amount, setAmount] = useState(1)
  const active = room.participants.filter(({ presence }) => presence === 'active')
  const bots = active.filter(({ isBot }) => isBot).length
  const available = 15 - active.length
  const gameOpen = gameIsOpen(game)
  const finished = room.status === 'finished'
  const rosterDisabled = disabled || busy || finished || gameOpen
  const scenarioDisabled = disabled || busy || finished || (gameOpen && (game?.paused || !['rules', 'negotiation'].includes(game?.phase ?? '')))
  const counts = room.botScenario ?? { red: bots, blue: 0, green: 0 }

  return (
    <section className="panel form-stack" aria-label="Boty">
      <h2>Boty</h2>
      <p>Gracze {active.length - bots} · Boty {bots} · Razem {active.length} / 15</p>
      {!finished && <>
        <form className="actions bot-count-form" onSubmit={(event) => { event.preventDefault(); onChange('add', { count: amount }) }}>
          <label>Liczba nowych botów<input type="number" min="1" max={Math.max(1, available)} required value={amount || ''}
            onChange={(event) => setAmount(Number(event.target.value))} disabled={rosterDisabled || available === 0} /></label>
          <button className="button button--secondary" disabled={rosterDisabled || amount < 1 || amount > available}>Dodaj boty</button>
        </form>
        <div className="actions" aria-label="Uzupełnij skład">
          {[12, 13, 14, 15].map((target) => (
            <button type="button" className="button button--secondary" key={target} disabled={rosterDisabled || active.length >= target}
              onClick={() => onChange('fill', { count: target })}>Uzupełnij do {target}</button>
          ))}
        </div>
        <details>
          <summary>Scenariusz głosów botów</summary>
          <p className="muted">{room.botScenario ? 'Ustawiono rozkład na kolejne rundy.' : 'Boty wybierają kolory losowo.'} Rozkład obejmuje tylko {bots} aktywnych botów.</p>
          <form className="form-stack bot-scenario" key={JSON.stringify([room.botScenario, bots])} onSubmit={(event) => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            onChange('scenario', { mode: 'counts', red: Number(fields.get('red')), blue: Number(fields.get('blue')), green: Number(fields.get('green')) })
          }}>
            <div className="team-results">{COLORS.map((color) => (
              <label key={color}>{colorLabels[color]}<input name={color} type="number" min="0" max={bots} required defaultValue={counts[color]} disabled={scenarioDisabled} /></label>
            ))}</div>
            <div className="actions">
              <button type="submit" className="button button--secondary" disabled={scenarioDisabled || bots === 0}>Zapisz rozkład</button>
              <button type="button" className="button button--secondary" disabled={scenarioDisabled || !room.botScenario}
                onClick={() => onChange('scenario', { mode: 'random' })}>Wróć do losowania</button>
            </div>
          </form>
        </details>
      </>}
      <button type="button" className="button button--secondary" disabled={disabled || busy} onClick={() => {
        if (window.confirm('Zarchiwizować ten turniej testowy i utworzyć nowy pokój z 13 botami? Otrzymasz nowy kod pokoju.')) onReset()
      }}>Resetuj turniej testowy</button>
    </section>
  )
}

export function useTestRoomActions(client: LobbyClient, tournament: string, refresh: () => void, selectRoom: (id: string) => void) {
  const action = useAction()

  async function change(type: TestAction, options: EngineOptions) {
    await action.run(JSON.stringify([type, options]), (id) => lobbyRpc(client, 'game25_test_change', {
      p_tournament: tournament, p_request: id, p_action: type, p_options: options,
    }))
    refresh()
  }

  async function reset() {
    const result = await action.run('reset-test', (id) => lobbyRpc(client, 'game25_test_reset', { p_tournament: tournament, p_request: id }))
    if (result) selectRoom(result.id)
  }

  return { change, reset, busy: action.pending, error: action.error }
}

