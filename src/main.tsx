import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { appConfig } from './config/app'
import './styles.css'
import './show.css'
import './finale.css'

const root = document.getElementById('root')

if (!root) {
  throw new Error('Brak elementu głównego aplikacji.')
}

document.title = appConfig.name

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
