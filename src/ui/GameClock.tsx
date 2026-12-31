import { estimatedServerTime, monotonicNow } from '../domain/server-clock'
import type { ServerClock } from '../domain/server-clock'
import { useEffect, useState } from 'react'

export function usePhaseSeconds(deadline: string | null, remainingMs: number, clock: ServerClock | null) {
  const [now, setNow] = useState(() => monotonicNow())
  useEffect(() => {
    if (!deadline) return
    const updateTime = () => setNow(monotonicNow())
    const interval = window.setInterval(updateTime, 200)
    document.addEventListener('visibilitychange', updateTime)
    window.addEventListener('pageshow', updateTime)
    window.addEventListener('online', updateTime)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', updateTime)
      window.removeEventListener('pageshow', updateTime)
      window.removeEventListener('online', updateTime)
    }
  }, [deadline])
  const timeLeft = deadline ? Date.parse(deadline) - estimatedServerTime(clock, now) : remainingMs
  return Math.max(0, Math.ceil(timeLeft / 1000))
}

export function GameClock({ deadline, remainingMs, clock }: { deadline: string | null; remainingMs: number; clock: ServerClock | null }) {
  const seconds = usePhaseSeconds(deadline, remainingMs, clock)
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0')
  return <p className="game-clock" role="timer" aria-label="Pozostały czas">{minutes}:{String(seconds % 60).padStart(2, '0')}</p>
}
