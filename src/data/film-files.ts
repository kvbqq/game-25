import { gameNames } from '../domain/engine'
import type { GameModule } from '../domain/engine'

export const filmKeys = Object.keys(gameNames) as GameModule[]
const origin = import.meta.env.VITE_FILM_BLOB_URL?.trim().replace(/\/$/, '')
export const blobOrigin = /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/i.test(origin) ? origin : null

export function filmUrl(path: string) {
  if (blobOrigin && filmKeys.some(key => path === key + '.mp4')) return blobOrigin + '/' + path
  return import.meta.env.VITE_SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/public/game25-instructions/' + path
}

function readDuration(url: string): Promise<number | null> {
  return new Promise(resolve => {
    const video = document.createElement('video')
    const timer = setTimeout(() => finish(null), 20000)
    function finish(ms: number | null) {
      clearTimeout(timer)
      video.onloadedmetadata = video.onerror = null
      video.removeAttribute('src')
      video.load()
      resolve(ms)
    }
    video.preload = 'metadata'
    video.muted = true
    video.playsInline = true
    video.onerror = () => finish(null)
    video.onloadedmetadata = () => {
      const ms = Math.round(video.duration * 1000)
      finish(video.videoWidth > 0 && ms >= 1000 && ms <= 3600000 ? ms : null)
    }
    video.src = url
  })
}

export async function scanFilms() {
  const durations: Partial<Record<GameModule, number>> = {}
  if (!blobOrigin) return durations
  await Promise.all(filmKeys.map(async key => {
    const ms = await readDuration(filmUrl(key + '.mp4'))
    if (ms !== null) durations[key] = ms
  }))
  return durations
}
