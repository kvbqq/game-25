import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { appConfig } from '../config/app'

type View = 'home' | 'admin' | 'play' | 'display'

export function AppShell({ view, children, headerAction }: { view: View; children: ReactNode; headerAction?: ReactNode }) {
  return (
    <div className={`app-shell app-shell--${view}`}>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        document.getElementById('main-content')?.focus()
      }}>Przejdź do treści</a>
      <header className="app-header">
        {view === 'admin' || view === 'play' ? (
          <Link className="wordmark" to="/" aria-label={`${appConfig.name} — wybór widoku`}>
            {appConfig.name}
          </Link>
        ) : (
          <span className="wordmark">{appConfig.name}</span>
        )}
        {headerAction}
      </header>
      <main id="main-content" className="main-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}
