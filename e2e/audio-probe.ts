import type { BrowserContext, Page } from '@playwright/test'

interface Playback {
  asset: string
  loop: boolean
  at: number
  duration: number
}

interface AudioProbeData {
  playbacks: Playback[]
  samples: { at: number; peak: number; rms: number }[]
  ramps: { value: number; at: number }[]
}

type ProbedWindow = Window & { game25Audio?: AudioProbeData }

export async function installAudioProbe(browser: BrowserContext) {
  await browser.addInitScript(() => {
    const data: AudioProbeData = { playbacks: [], samples: [], ramps: [] }
    Object.defineProperty(window, 'game25Audio', { value: data })
    const downloads = new WeakMap<ArrayBuffer, string>()
    const decoded = new WeakMap<AudioBuffer, string>()
    const fetchResource = window.fetch
    window.fetch = async (...args) => {
      const response = await fetchResource(...args)
      const path = new URL(response.url, location.href).pathname
      const match = /\/audio\/([\w-]+)\.mp3$/.exec(path)
      if (match) {
        const read = response.arrayBuffer.bind(response)
        response.arrayBuffer = async () => {
          const bytes = await read()
          downloads.set(bytes, match[1])
          return bytes
        }
      }
      return response
    }

    const decode = AudioContext.prototype.decodeAudioData
    AudioContext.prototype.decodeAudioData = async function (bytes, success, failure) {
      const result = await decode.call(this, bytes, success, failure)
      const asset = downloads.get(bytes)
      if (asset) decoded.set(result, asset)
      return result
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (when, offset, duration) {
      const asset = this.buffer && decoded.get(this.buffer)
      if (asset && this.buffer) data.playbacks.push({
        asset, loop: this.loop, at: Math.max(this.context.currentTime, when ?? 0), duration: this.buffer.duration,
      })
      if (duration !== undefined) start.call(this, when, offset, duration)
      else if (offset !== undefined) start.call(this, when, offset)
      else start.call(this, when)
    }

    const ramp = AudioParam.prototype.linearRampToValueAtTime
    AudioParam.prototype.linearRampToValueAtTime = function (value, at) {
      data.ramps.push({ value, at })
      return ramp.call(this, value, at)
    }

    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (target: AudioNode | AudioParam, ...args: number[]) {
      if (target instanceof AudioDestinationNode) {
        const tap = target.context.createAnalyser()
        tap.fftSize = 1024
        Reflect.apply(connect, this, [tap])
        const pcm = new Float32Array(tap.fftSize)
        window.setInterval(() => {
          if (tap.context.state !== 'running') return
          tap.getFloatTimeDomainData(pcm)
          let peak = 0
          let power = 0
          for (const sample of pcm) {
            peak = Math.max(peak, Math.abs(sample))
            power += sample * sample
          }
          data.samples.push({ at: tap.context.currentTime, peak, rms: Math.sqrt(power / pcm.length) })
        }, 12)
      }
      return Reflect.apply(connect, this, [target, ...args])
    }
  })
}

export const readAudio = (page: Page) => page.evaluate(() =>
  (window as ProbedWindow).game25Audio ?? { playbacks: [], ramps: [], samples: [] })

export async function effectPeak(page: Page, asset: string) {
  const { playbacks, samples } = await readAudio(page)
  const cue = playbacks.filter((event) => event.asset === asset).at(-1)
  if (!cue) return 0
  return samples.reduce((peak, sample) => (
    sample.at >= cue.at && sample.at <= cue.at + cue.duration + .03 ? Math.max(peak, sample.peak) : peak
  ), 0)
}
