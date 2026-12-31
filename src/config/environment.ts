export function registrationOrigin(configured: string | undefined, current: string): string | null {
  try {
    // Hosted links, including the private TV token, must stay on this deployment.
    if (new URL(current).protocol === 'https:') configured = undefined
    const url = new URL(configured?.trim() || current)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    if (/^(localhost\.?|(?:.*\.)localhost\.?|127\..*|0\.0\.0\.0|\[::1\]|\[::\])$/i.test(url.hostname)) return null
    if (url.pathname !== '/' || url.search || url.hash) return null
    return url.origin
  } catch {
    return null
  }
}

export function registrationUrl(room: string): string | null {
  const origin = registrationOrigin(import.meta.env.VITE_APP_BASE_URL, window.location.origin)
  if (!origin) return null
  const url = new URL('/play', origin)
  url.searchParams.set('room', room)
  return url.href
}

export function displayUrl(tournament: string, token: string): string {
  const origin = registrationOrigin(import.meta.env.VITE_APP_BASE_URL, window.location.origin)
  const url = new URL('/display', origin ?? window.location.origin)
  url.searchParams.set('tournament', tournament)
  url.hash = new URLSearchParams({ access: token }).toString()
  return url.href
}
