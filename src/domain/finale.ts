import type { FinaleTiming, RankingEntry } from './engine'

export interface FinaleGroup {
  place: number
  entries: readonly RankingEntry[]
}

export interface FinaleScene {
  kind: 'intro' | 'lower' | 'place' | 'tension' | 'winner' | 'ranking'
  start: number
  group?: FinaleGroup
  lower?: readonly FinaleGroup[]
}

export function finaleScenes(entries: readonly RankingEntry[]): FinaleScene[] {
  const places = [...new Set(entries.map(({ place }) => place))].sort((a, b) => b - a)
  const groups = places.map((place) => ({ place, entries: entries.filter((entry) => entry.place === place) }))
  const scenes: FinaleScene[] = [{ kind: 'intro', start: 0 }]
  let start = 2_300
  const lower = groups.filter(({ place }) => place > 3)
  const step = Math.min(650, 5_000 / Math.max(1, lower.length))
  lower.forEach((_, index) => {
    scenes.push({ kind: 'lower', start, lower: lower.slice(0, index + 1) })
    start += step
  })
  for (const group of groups.filter(({ place }) => place === 2 || place === 3)) {
    scenes.push({ kind: 'place', start, group })
    start += 2_400
  }
  const winners = groups.find(({ place }) => place === 1)
  if (winners) {
    scenes.push({ kind: 'tension', start })
    start += 2_000
    scenes.push({ kind: 'winner', start, group: winners })
    start += 4_300
  }
  scenes.push({ kind: 'ranking', start })
  return scenes
}

export function finaleScene(scenes: readonly FinaleScene[], timing: FinaleTiming | null | undefined, serverNow: number) {
  const elapsed = timing ? serverNow - Date.parse(timing.startedAt) : Number.POSITIVE_INFINITY
  if (timing?.skippedAt || !Number.isFinite(elapsed)) return { scene: scenes.at(-1)!, elapsed }
  return { scene: scenes.filter(({ start }) => start <= elapsed).at(-1) ?? scenes[0], elapsed }
}
