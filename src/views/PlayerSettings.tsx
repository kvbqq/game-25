import { useEffect, useRef, useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import { LobbyErrorNotice, RecoveryCode } from '../ui/LobbyFeedback'

export function PlayerSettings({ client, tournament, name, connected, changeRoom, close, rotate }: {
  client: LobbyClient; tournament: string; name: string; connected: boolean
  changeRoom: () => void; close: () => void; rotate: (request: string) => Promise<string | null | undefined>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const recovery = useAction()
  const [code, setCode] = useState<string | null | undefined>()

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [])

  async function showCode() {
    const result = await recovery.run('read', () => lobbyRpc(client, 'game25_player_recovery_code', { p_tournament: tournament }))
    if (result) setCode(result.recoveryCode)
  }

  async function rotateCode() {
    if (!window.confirm('Wygenerować nowy kod? Dotychczasowy kod przestanie działać.')) return
    const result = await recovery.run('rotate', rotate)
    if (result) setCode(result)
  }

  return (
    <dialog className="player-settings" aria-labelledby="player-settings-heading" onClose={close} ref={dialog}>
      <div className="form-stack">
        <h2 id="player-settings-heading">Ustawienia uczestnika</h2>
        <p>{name}</p>
        <p className="muted">{connected ? 'Połączenie z turniejem aktywne.' : 'Trwa ponowne łączenie z turniejem.'}</p>
        <LobbyErrorNotice error={recovery.error} />
        {code === undefined && <button className="button button--secondary" type="button" disabled={!connected || recovery.pending}
          onClick={() => void showCode()}>Pokaż kod odzyskiwania</button>}
        {code === null && <button className="button button--secondary" type="button" disabled={!connected || recovery.pending}
          onClick={() => void rotateCode()}>Wygeneruj nowy kod odzyskiwania</button>}
        {code && connected && <RecoveryCode key={code} code={code} onClose={() => setCode(undefined)} />}
        <button className="button button--secondary" type="button" onClick={changeRoom}>Użyj innego kodu pokoju</button>
        <form method="dialog"><button className="button">Zamknij ustawienia</button></form>
      </div>
    </dialog>
  )
}
