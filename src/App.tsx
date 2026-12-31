import { lazy, Suspense } from 'react'
import { BrowserRouter, Link, Route, Routes } from 'react-router'
import { AppShell } from './ui/AppShell'
import { TournamentDate } from './ui/TournamentDate'

const views = [
  {
    path: '/admin',
    label: 'Panel administratora',
    device: 'Laptop',
    Component: lazy(() => import('./views/AdminView')),
  },
  {
    path: '/play',
    label: 'Widok uczestnika',
    device: 'Telefon',
    Component: lazy(() => import('./views/PlayView')),
  },
  {
    path: '/display',
    label: 'Ekran publiczny',
    device: 'Telewizor',
    Component: lazy(() => import('./views/DisplayView')),
  },
] as const

function HomeView() {
  return (
    <AppShell view="home">
      <div className="page-heading home-heading">
        <p className="muted"><TournamentDate /></p>
        <h1>Wybierz widok</h1>
      </div>

      <nav className="view-links" aria-label="Widoki turnieju">
        {views.map(({ path, label, device }) => (
          <Link className="panel view-link" key={path} to={path}>
            <span className="muted">{device}</span>
            <span className="view-link-title">{label}</span>
          </Link>
        ))}
      </nav>
    </AppShell>
  )
}

function NotFoundView() {
  return (
    <AppShell view="home">
      <div className="page-heading">
        <h1>Nie znaleziono widoku</h1>
        <Link className="text-link" to="/">Wróć do wyboru widoku</Link>
      </div>
    </AppShell>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<p className="loading-state" role="status">Wczytywanie widoku…</p>}>
        <Routes>
          <Route path="/" element={<HomeView />} />
          {views.map(({ path, Component }) => <Route key={path} path={path} element={<Component />} />)}
          <Route path="*" element={<NotFoundView />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
