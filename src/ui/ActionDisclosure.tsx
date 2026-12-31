import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export function ActionDisclosure({ title, icon, status, children }: {
  title: string; icon?: string; status?: string; children: ReactNode
}) {
  return <details className="action-disclosure" data-icon={icon ? true : undefined}>
    <summary>
      {icon && <span className="action-disclosure-icon" aria-hidden="true">{icon}</span>}
      <span><strong>{title}</strong>{status && <small>{status}</small>}</span>
      <span className="action-disclosure-arrow" aria-hidden="true" />
    </summary>
    <div className="action-disclosure-body panel-stack">{children}</div>
  </details>
}

export function ActionDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className="panel action-dialog" aria-label={title} onCancel={(event) => {
    event.preventDefault()
    close()
  }}>
    <div className="panel-stack">
      <h2>{title}</h2>
      {children}
      <button type="button" className="button" onClick={close}>Zamknij</button>
    </div>
  </dialog>
}
