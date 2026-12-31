import type { MusicTrack, SoundCue } from '../domain/sound'

export interface SoundSettings {
  film: number
  volume: number
  music: number
  effects: number
  fanfares: number
  musicEnabled: boolean
  effectsEnabled: boolean
  muted: boolean
}

export const defaultSoundSettings: SoundSettings = {
  film: 1,
  volume: .75, music: .15, effects: .4, fanfares: .9,
  musicEnabled: true, effectsEnabled: true, muted: false,
}

export function readSoundSettings(): SoundSettings {
  try {
    const saved: Partial<SoundSettings> | null = JSON.parse(localStorage.getItem('game25-tv-mix-v1') ?? 'null')
    if (!saved) return defaultSoundSettings
    const value = (key: 'volume' | 'music' | 'effects' | 'fanfares' | 'film') => {
      const current = saved[key]
      return typeof current === 'number' && Number.isFinite(current) ? Math.min(1, Math.max(0, current)) : defaultSoundSettings[key]
    }
    return {
      volume: value('volume'), film: value('film'), music: value('music'), effects: value('effects'), fanfares: value('fanfares'),
      musicEnabled: saved.musicEnabled !== false, effectsEnabled: saved.effectsEnabled !== false, muted: saved.muted === true,
    }
  } catch { return defaultSoundSettings }
}

type Channel = 'standard' | 'countdown' | 'important' | 'fanfare'
const level = { standard: .4, countdown: .65, important: .8, fanfare: .9 } as const
const priority = { standard: 1, countdown: 2, important: 4, fanfare: 6 } as const
const channel: Record<SoundCue, Channel> = {
  opening:'important', round:'standard', tick:'countdown', zero:'countdown', decisionsComplete:'standard',
  results:'standard', winner:'fanfare', minorityWin:'standard', minorityDraw:'standard',
  marketChange:'important', marketHidden:'important', marketSales:'standard', marketSecrets:'important', marketAward:'fanfare',
  dictApproved:'standard', dictRejected:'standard', dictBlue:'important', dictRed:'important', dictRandom:'important', dictScandal:'important',
  dictSuspense:'important', dictIdentity:'important', dictVictory:'fanfare',
  raceMove:'standard', raceAllies:'fanfare', raceRecords:'standard',
  mutinyBell:'important', mutinyTreasure:'standard', mutinyCannon:'important', mutinyDefended:'important', mutinyStranded:'standard',
  finaleOpening:'important', finalePlaces:'standard', finalePodium:'important', finaleSuspense:'important', finaleVictory:'fanfare',
}
const timings: Partial<Record<SoundCue, number>> = { marketAward: .45, dictBlue: .34, dictRed: .34 }
const prefixAllowed: readonly SoundCue[] = ['results', 'minorityWin', 'minorityDraw', 'marketSales', 'marketHidden',
  'raceMove', 'mutinyTreasure', 'mutinyCannon', 'mutinyDefended', 'mutinyStranded']
const decisiveCues: readonly SoundCue[] = ['marketChange', 'dictScandal']
const verdictCues: readonly SoundCue[] = [...prefixAllowed, 'dictApproved', 'dictRejected']
const tracks: readonly MusicTrack[] = ['lobby', 'minority', 'market', 'dictator', 'race', 'mutiny', 'finale']

function cuePriority(cue: SoundCue) {
  if (decisiveCues.includes(cue)) return 5
  const rank = priority[channel[cue]]
  return verdictCues.includes(cue) ? Math.max(rank, 3) : rank
}

type Voice = { source: AudioBufferSourceNode; gain: GainNode }
type EffectVoice = { voices: Voice[]; end: number; priority: number }

export function createTvMixer() {
  const context = new AudioContext()
  const master = context.createGain()
  const ambience = context.createGain()
  const musicVolume = context.createGain()
  const duck = context.createGain()
  const effects = context.createGain()
  const fanfares = context.createGain()
  const limiter = context.createDynamicsCompressor()
  limiter.threshold.value = -5
  limiter.knee.value = 4
  limiter.ratio.value = 20
  limiter.attack.value = .003
  limiter.release.value = .18
  master.gain.value = 0
  ambience.gain.value = 0
  ambience.connect(musicVolume).connect(duck).connect(master)
  effects.connect(master)
  fanfares.connect(master)
  master.connect(limiter).connect(context.destination)

  const assets = new Map<string, Promise<AudioBuffer | null>>()
  const abort = new AbortController()
  let settings = defaultSoundSettings
  let desired: MusicTrack | null = null
  let music: Voice | null = null
  let effect: EffectVoice | null = null
  let request = 0
  let musicRequest = 0
  let loadingMusic = false
  let ambienceReady = false

  function load(name: string) {
    let decoded = assets.get(name)
    if (!decoded) {
      decoded = fetch(`${import.meta.env.BASE_URL}audio/${name}.mp3`, { signal: abort.signal })
        .then((response) => {
          if (!response.ok) throw new Error('Dźwięk niedostępny')
          return response.arrayBuffer()
        }).then((data) => context.decodeAudioData(data)).catch(() => {
          assets.delete(name)
          return null
        })
      assets.set(name, decoded)
    }
    return decoded
  }

  function ramp(parameter: AudioParam, value: number, duration: number) {
    const now = context.currentTime
    if (typeof parameter.cancelAndHoldAtTime === 'function') parameter.cancelAndHoldAtTime(now)
    else {
      const current = parameter.value
      parameter.cancelScheduledValues(now)
      parameter.setValueAtTime(current, now)
    }
    parameter.linearRampToValueAtTime(value, now + duration)
  }

  function stop(voice: Voice, duration: number) {
    ramp(voice.gain.gain, 0, duration)
    voice.source.stop(context.currentTime + duration + .01)
  }

  function makeVoice(buffer: AudioBuffer, output: AudioNode) {
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    source.connect(gain).connect(output)
    source.onended = () => { source.disconnect(); gain.disconnect() }
    return { source, gain }
  }

  function setSettings(next: SoundSettings) {
    // Higher groups retain headroom even with the user sliders at 100%.
    settings = next
    ramp(master.gain, settings.muted ? 0 : settings.volume, .12)
    ramp(musicVolume.gain, settings.musicEnabled ? settings.music : 0, .28)
    ramp(effects.gain, settings.effectsEnabled ? settings.effects : 0, .1)
    ramp(fanfares.gain, settings.effectsEnabled ? settings.fanfares : 0, .1)
    if (!settings.effectsEnabled || settings.muted) clearEffects()
  }

  function setAmbience(ready: boolean) {
    if (ready === ambienceReady) return
    ambienceReady = ready
    ramp(ambience.gain, ready ? 1 : 0, .28)
    if (!ready) clearEffects()
  }

  async function setMusic(track: MusicTrack | null, quiet = false) {
    if (desired === track && (!track || loadingMusic || music)) return
    desired = track
    const generation = ++musicRequest
    if (!track) {
      loadingMusic = false
      if (music) stop(music, quiet ? .16 : .7)
      music = null
      return
    }
    loadingMusic = true
    const buffer = await load(`music-${track}`)
    if (generation !== musicRequest || abort.signal.aborted) return
    loadingMusic = false
    if (music) stop(music, .95)
    if (!buffer) {
      music = null
      return
    }
    music = makeVoice(buffer, ambience)
    music.source.loop = true
    music.gain.gain.value = 0
    music.source.start()
    ramp(music.gain.gain, 1, .95)
  }

  function clearEffects() {
    request++
    if (effect && effect.end > context.currentTime) {
      for (const voice of effect.voices) stop(voice, .05)
    }
    effect = null
    ramp(duck.gain, 1, .24)
  }

  async function play(cues: readonly SoundCue[]) {
    if (!cues.length || !ambienceReady || context.state !== 'running' || !settings.effectsEnabled || settings.muted) return
    const cue = cues.reduce((best, candidate) => cuePriority(candidate) >= cuePriority(best) ? candidate : best)
    const type = channel[cue]
    const rank = cuePriority(cue)
    const currentTime = context.currentTime
    if (effect && effect.end > currentTime && (effect.priority > rank || (effect.priority === rank && type === 'important'))) return
    const generation = ++request
    const withConfirmation = prefixAllowed.includes(cue) && cues.includes('decisionsComplete')
    const [main, confirm] = await Promise.all([load(cue), withConfirmation ? load('decisionsComplete') : null])
    if (!main || generation !== request || !ambienceReady || abort.signal.aborted || context.currentTime - currentTime > .72) return
    const now = context.currentTime
    if (effect && effect.end > now) for (const voice of effect.voices) stop(voice, .05)
    const start = now + .045
    const voices: Voice[] = []
    let reveal = start + (timings[cue] ?? 0)
    if (confirm) {
      const voice = makeVoice(confirm, effects)
      voice.gain.gain.value = .75
      voice.source.start(start)
      voices.push(voice)
      reveal = Math.max(reveal, start + confirm.duration + .035)
    }
    const voice = makeVoice(main, type === 'fanfare' ? fanfares : effects)
    voice.gain.gain.value = type === 'fanfare' ? 1 : level[type] / defaultSoundSettings.effects
    voice.source.start(reveal)
    voices.push(voice)
    const end = reveal + main.duration
    effect = { voices, end, priority: rank }
    if (type !== 'standard') {
      ramp(duck.gain, type === 'countdown' ? .64 : .22, .045)
      duck.gain.setTargetAtTime(1, end + .06, .23)
    }
  }

  function preload() {
    for (const cue of Object.keys(channel)) void load(cue)
    for (const track of tracks) void load(`music-${track}`)
  }

  function close() {
    abort.abort()
    context.onstatechange = null
    if (context.state !== 'closed') void context.close().catch(() => undefined)
  }

  return { context, setSettings, setAmbience, setMusic, play, preload, close }
}
