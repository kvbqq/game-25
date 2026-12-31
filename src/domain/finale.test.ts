import { describe, expect, it } from 'vitest'
import type { RankingEntry } from './engine'
import { finaleScene, finaleScenes } from './finale'

const ranked = (places: number[]): RankingEntry[] => places.map((place, index) => ({
  place, id: String(index), name: `Gracz ${index + 1}`, units: (20 - place) * 360360,
}))

describe('wielki finał', () => {
  it('pokazuje dół stawki od końca i poświęca osobne sceny zajętym miejscom podium', () => {
    const scenes = finaleScenes(ranked([1, 2, 3, 4, 5, 6, 6, 8]))
    expect(scenes.filter(({ kind }) => kind === 'lower').map(({ lower }) => lower?.at(-1)?.place)).toEqual([8, 6, 5, 4])
    expect(scenes.filter(({ kind }) => kind === 'place').map(({ group }) => group?.place)).toEqual([3, 2])
    expect(scenes.slice(-3).map(({ kind }) => kind)).toEqual(['tension', 'winner', 'ranking'])
  })

  it('zachowuje wspólne miejsca i pozwala powrócić do aktualnej sceny lub pominąć pokaz', () => {
    const scenes = finaleScenes(ranked([1, 1, 3, 3, 5]))
    const timing = { startedAt: '2026-12-19T17:00:00Z', skippedAt: null }
    const start = Date.parse(timing.startedAt)
    const winner = scenes.find(({ kind }) => kind === 'winner')!
    expect(scenes.filter(({ kind }) => kind === 'place').map(({ group }) => group?.place)).toEqual([3])
    expect(finaleScene(scenes, timing, start + winner.start + 1_000).scene.group?.entries).toHaveLength(2)
    expect(finaleScene(scenes, timing, start + 60_000).scene.kind).toBe('ranking')
    expect(finaleScene(scenes, { ...timing, skippedAt: timing.startedAt }, start).scene.kind).toBe('ranking')
    expect(finaleScene(scenes, null, start).scene.kind).toBe('ranking')
    expect(finaleScenes([]).map(({ kind }) => kind)).toEqual(['intro', 'ranking'])
  })
})
