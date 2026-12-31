import { expect, it } from 'vitest'
import { estimatedServerTime, reconcileServerClock, sampleServerClock } from './server-clock'

const instant = (ms: number) => new Date(ms).toISOString()

it('zachowuje kalibrację przy opóźnionej odpowiedzi z nową wersją stanu', () => {
  const clock = sampleServerClock(instant(1_100), 0, 200)
  const delayed = sampleServerClock(instant(4_000), 3_000, 9_000)
  expect(reconcileServerClock(clock, delayed)).toBe(clock)
  expect(estimatedServerTime(clock, 9_000)).toBe(10_000)
})

it('zbiega do przybliżenia z szybkiego odczytu bez cofnięcia czasu', () => {
  const previous = sampleServerClock(instant(1_100), 0, 200)
  const next = reconcileServerClock(previous, sampleServerClock(instant(2_200), 2_000, 2_200))
  expect(estimatedServerTime(next, 2_200)).toBe(estimatedServerTime(previous, 2_200))
  expect(estimatedServerTime(next, 2_199)).toBe(3_200)
  expect(estimatedServerTime(next, 2_300)).toBe(3_290)
  expect(estimatedServerTime(next, 12_000)).toBe(12_100)
})
