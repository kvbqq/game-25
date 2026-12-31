export interface ServerClock {
  readonly measuredAt: number
  readonly offsetAtMeasurement: number
  readonly targetOffset: number
  readonly roundTrip: number
  readonly sampledAt: number
}

export function monotonicNow() {
  return performance.timeOrigin + performance.now()
}

export function estimatedServerTime(clock: ServerClock | null, localTime: number) {
  if (!clock) return localTime
  const adjustment = clock.targetOffset - clock.offsetAtMeasurement
  // Correct by at most 10% of elapsed time. The estimated server time never jumps backwards.
  const now = Math.max(localTime, clock.measuredAt)
  const limit = (now - clock.measuredAt) * 0.1
  return now + clock.offsetAtMeasurement + Math.max(-limit, Math.min(limit, adjustment))
}

export function sampleServerClock(serverNow: string, sentAt: number, receivedAt: number): ServerClock {
  const offset = Date.parse(serverNow) - (sentAt + receivedAt) / 2
  return { measuredAt: receivedAt, offsetAtMeasurement: offset, targetOffset: offset,
    roundTrip: receivedAt - sentAt, sampledAt: receivedAt }
}

export function reconcileServerClock(previous: ServerClock, sample: ServerClock): ServerClock {
  if (sample.measuredAt <= previous.sampledAt) return previous
  // A slow RPC is evidence about the state, but it is a poor measurement of clock skew.
  if (sample.roundTrip > 750 || (sample.measuredAt - previous.sampledAt < 60_000 &&
    sample.roundTrip > previous.roundTrip + 100)) return previous
  const offsetAtMeasurement = estimatedServerTime(previous, sample.measuredAt) - sample.measuredAt
  const targetOffset = Math.abs(sample.targetOffset - previous.targetOffset) < 70 ? previous.targetOffset : sample.targetOffset
  return { ...sample, offsetAtMeasurement, targetOffset }
}
