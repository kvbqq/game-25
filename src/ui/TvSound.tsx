import { estimatedServerTime, monotonicNow } from '../domain/server-clock'
import type { ServerClock } from '../domain/server-clock'
import { useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '../domain/engine'
import { countdownEvent, finaleSound, musicFor, phaseIdentity, publicSoundEvents } from '../domain/sound'
import type { FinaleSoundFrame, SoundEvent } from '../domain/sound'
import { createTvMixer, readSoundSettings } from '../audio/mixer'
import { usePhaseSeconds } from './GameClock'

const controls = [
  ['volume', 'Głośność główna'], ['music', 'Głośność muzyki'],
  ['effects', 'Głośność efektów'], ['fanfares', 'Głośność fanfar'],
  ['film', 'Głośność filmu'],
] as const

export function TvSound({ game, clock, connected, synchronizing, finale, finished, film, onFilmVolume }: {
  film?: boolean; onFilmVolume?: (volume: number, muted: boolean) => void
  game: GameSnapshot | null; clock: ServerClock | null; connected: boolean; synchronizing: boolean
  finale: FinaleSoundFrame | null; finished: boolean
}) {
  const [unlocked, setUnlocked] = useState(false)
  const [running, setRunning] = useState(false)
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const [online, setOnline] = useState(() => navigator.onLine)
  const [failed, setFailed] = useState(false)
  const [settings, setSettings] = useState(readSoundSettings)
  const mixer = useRef<ReturnType<typeof createTvMixer> | null>(null)
  const previous = useRef<{ game: GameSnapshot | null; seconds: number } | null>(null)
  const previousFinale = useRef<{ frame: FinaleSoundFrame | null } | null>(null)
  const played = useRef(new Set<string>())
  const seconds = usePhaseSeconds(game?.timerEnd ?? null, game?.timerRemainingMs ?? 0, clock)
  const audible = connected && online && visible && running && !film
  const ready = audible && !synchronizing
  const music = musicFor(game, finale, finished)
  const quiet = finale?.kind === 'tension' || finale?.kind === 'winner'

  useEffect(() => {
    function syncVisibility() {
      if (document.visibilityState !== 'visible') {
        previous.current = null
        previousFinale.current = null
      }
      setVisible(document.visibilityState === 'visible')
    }
    function syncNetwork() {
      if (!navigator.onLine) {
        previous.current = null
        previousFinale.current = null
      }
      setOnline(navigator.onLine)
    }
    document.addEventListener('visibilitychange', syncVisibility)
    window.addEventListener('online', syncNetwork)
    window.addEventListener('offline', syncNetwork)
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility)
      window.removeEventListener('online', syncNetwork)
      window.removeEventListener('offline', syncNetwork)
      mixer.current?.close()
      mixer.current = null
    }
  }, [])

  useEffect(() => {
    try { localStorage.setItem('game25-tv-mix-v1', JSON.stringify(settings)) } catch { /* The current session still has its mix. */ }
    onFilmVolume?.(settings.film, settings.muted || settings.volume === 0)
    mixer.current?.setSettings(film ? { ...settings, muted: true } : settings)
  }, [settings, film, onFilmVolume])

  useEffect(() => {
    mixer.current?.setAmbience(audible)
    if (ready) void mixer.current?.setMusic(music, quiet)
  }, [audible, ready, music, quiet])

  useEffect(() => {
    if (!audible) previous.current = null
    if (!connected) previousFinale.current = null
    if (!ready) return
    const before = previous.current
    previous.current = { game, seconds }

    const events: SoundEvent[] = before ? publicSoundEvents(before.game, game, estimatedServerTime(clock, monotonicNow())) : []
    if (game && before?.game && phaseIdentity(before.game) === phaseIdentity(game) &&
      !before.game.paused && before.game.timerEnd === game.timerEnd) {
      const event = countdownEvent(game, before.seconds, seconds)
      if (event) events.push(event)
    }

    // Keep the finale baseline across the one-time refresh when switching from lobby to finished.
    // Actual connection losses and hidden tabs explicitly clear the baseline above.
    const priorFinale = previousFinale.current
    previousFinale.current = { frame: finale }
    const cue = priorFinale && finaleSound(priorFinale.frame, finale)
    if (cue) events.push(cue)

    const fresh = events.filter(({ id }) => !played.current.has(id))
    for (const { id } of fresh) played.current.add(id)
    if (fresh.length) void mixer.current?.play(fresh.map((event) => event.cue))
  }, [game, clock, seconds, audible, connected, ready, finale])

  async function enable() {
    try {
      const output = mixer.current ??= createTvMixer()
      output.context.onstatechange = () => setRunning(output.context.state === 'running')
      output.setSettings(settings)
      await output.context.resume()
      const active = output.context.state === 'running'
      setUnlocked(true)
      setRunning(active)
      setFailed(!active)
      if (active) output.preload()
    } catch { setFailed(true) }
  }

  if (film) return null
  return <>
    <button className="tv-sound-toggle" type="button" aria-label="Dźwięk TV" popoverTarget="tv-sound-settings">
      <span aria-hidden="true">{running && !settings.muted && settings.volume > 0 && (settings.effectsEnabled || settings.musicEnabled) ? '🔊' : '🔇'}</span>
    </button>
    <div id="tv-sound-settings" className="tv-sound panel-stack" popover="auto" aria-label="Ustawienia dźwięku TV">
      <h2>Dźwięk TV</h2>
      {!running && <button className="button button--secondary" type="button" onClick={() => void enable()}>
        {unlocked ? 'Wznów dźwięk' : 'Włącz dźwięk'}
      </button>}
      {controls.map(([key, title]) => <label key={key}>{title}
        <input type="range" min="0" max="1" step="0.05" value={settings[key]}
          onChange={(event) => setSettings({ ...settings, [key]: event.currentTarget.valueAsNumber })}/>
      </label>)}
      <label className="tv-sound-switch"><input type="checkbox" checked={settings.musicEnabled}
        onChange={(event) => setSettings({ ...settings, musicEnabled: event.currentTarget.checked })}/> Muzyka w tle</label>
      <label className="tv-sound-switch"><input type="checkbox" checked={settings.effectsEnabled}
        onChange={(event) => setSettings({ ...settings, effectsEnabled: event.currentTarget.checked })}/> Efekty i fanfary</label>
      <button className="button button--secondary" type="button" aria-pressed={settings.muted}
        onClick={() => setSettings({ ...settings, muted: !settings.muted })}>{settings.muted ? 'Wyłącz wyciszenie' : 'Wycisz wszystko'}</button>
      {failed && <p role="status">Przeglądarka nie włączyła dźwięku. Spróbuj ponownie.</p>}
    </div>
  </>
}
