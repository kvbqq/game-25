import { useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import { COLORS } from '../domain/engine'
import type { BallotColor, GameSnapshot } from '../domain/engine'
import { LobbyErrorNotice } from '../ui/LobbyFeedback'
import { colorLabels } from '../ui/TournamentGame'

export function MinorityBallot({ client, tournament, game, disabled, refresh }: {
  client: LobbyClient; tournament: string; game: GameSnapshot; disabled: boolean; refresh: () => void
}) {
  const [selected, setSelected] = useState<BallotColor | null>(null)
  const mutation = useAction()
  const round = game.round
  if (game.phase !== 'voting' || !round) return null
  if (!game.canVote) return <p className="muted">Oglądasz tę konkurencję jako widz.</p>
  if (game.yourVoted) return <p className="notice" role="status">Głos zapisany. Poczekaj na wyniki rundy.</p>

  async function submit() {
    if (!selected || !round) return
    await mutation.run(selected, () => lobbyRpc(client, 'game25_minority_vote', {
      p_tournament: tournament, p_game: game.id, p_round: round.id, p_color: selected,
    }))
    refresh()
  }

  const locked = disabled || game.paused || mutation.pending
  return (
    <section className="panel panel-stack minority-ballot" aria-label="Tajny głos">
      <h2>Wybierz drużynę</h2>
      <div className="ballot-options" role="group" aria-label="Drużyny">{COLORS.map((color) => (
        <button type="button" className="button" key={color} data-team={color} aria-pressed={selected === color}
          disabled={locked} onClick={() => setSelected(color)}>{colorLabels[color]}</button>
      ))}</div>
      <button className="button" disabled={locked || !selected} onClick={() => void submit()}>Potwierdź głos</button>
      <LobbyErrorNotice error={disabled ? null : mutation.error} />
    </section>
  )
}
