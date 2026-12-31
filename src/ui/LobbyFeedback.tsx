import { useState } from 'react'
import { formatRecoveryCode } from '../domain/access'
import { isTransientLobbyError } from '../data/lobby-api'
import type { LobbyError } from '../data/lobby-api'

export function TestRoomBadge() {
  return <p className="test-room-badge">Turniej testowy</p>
}

export function SetupNotice() {
  return <p className="notice" role="status">Skonfiguruj adres projektu i klucz publiczny Supabase w pliku .env.local, a następnie uruchom aplikację ponownie.</p>
}

export function LobbyErrorNotice({ error, onRetry }: { error: LobbyError | null; onRetry?: () => void }) {
  if (!error) return null
  return (
    <div className="notice" role="alert">
      <p>{error.message}</p>
      {onRetry && <button className="button button--secondary" type="button" onClick={onRetry}>Spróbuj ponownie</button>}
    </div>
  )
}

export function SnapshotNotice({ error, onRetry, stale = false }: { error: LobbyError | null; onRetry?: () => void; stale?: boolean }) {
  if (isTransientLobbyError(error)) {
    return <p className="notice connection-notice" role="status">Utracono połączenie. Trwa ponowne łączenie.</p>
  }
  if (!error && stale) return <p className="notice connection-notice" role="status">Trwa synchronizacja przebiegu gry.</p>
  return <LobbyErrorNotice error={error} onRetry={onRetry} />
}

export function RecoveryCode({ code, forAdmin = false, onClose }: { code: string; forAdmin?: boolean; onClose: () => void }) {
  const [copyStatus, setCopyStatus] = useState('')
  const [label, instruction] = forAdmin
    ? ['Jednorazowy kod przejęcia dostępu', 'Przekaż kod prywatnie właściwemu uczestnikowi. Po użyciu pojawi się nowy kod dostępny tylko dla niego.']
    : ['Twój kod odzyskiwania', 'Zapisz kod w bezpiecznym miejscu. Po użyciu na innym urządzeniu ten kod wygaśnie i pojawi się nowy.']

  const formatted = formatRecoveryCode(code)

  async function copy() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(formatted)
      else {
        const field = document.createElement('textarea')
        const focus = document.activeElement
        field.value = formatted
        field.className = 'copy-field'
        field.readOnly = true
        document.body.append(field)
        try {
          field.select()
          if (!document.execCommand('copy')) throw new Error('Clipboard unavailable')
        } finally {
          field.remove()
          if (focus instanceof HTMLElement) focus.focus()
        }
      }
      setCopyStatus('Kod skopiowany.')
    } catch {
      setCopyStatus('Zaznacz i skopiuj kod ręcznie.')
    }
  }

  return (
    <section className="panel recovery-code" aria-label={label}>
      <h2>{label}</h2>
      <code>{formatted}</code>
      <p className="muted">{instruction}</p>
      <div className="actions">
        <button className="button" type="button" onClick={() => void copy()}>Skopiuj kod</button>
        <button className="button button--secondary" type="button" onClick={onClose}>Ukryj kod</button>
      </div>
      {copyStatus && <p role="status">{copyStatus}</p>}
    </section>
  )
}
