export const expeditions = {
  safe: { name: 'Bezpieczne Wody', minimum: 3, treasure: 6 },
  treasure: { name: 'Wyspa Skarbów', minimum: 5, treasure: 20 },
  cursed: { name: 'Przeklęta Wyspa', minimum: 7, treasure: 42 },
} as const

export type Expedition = keyof typeof expeditions
export type MutinyDecision = 'expedition' | 'recruit' | 'vote'
export const mutinyDecisions = {
  mutiny_expedition: 'expedition', mutiny_recruit: 'recruit', mutiny_vote: 'vote',
} as const satisfies Record<string, MutinyDecision>
export const mutinyPhases = {
  mutiny_expedition: 'Kapitanowie wybierają wyprawy',
  mutiny_recruit: 'Rekrutacja załóg',
  mutiny_crews: 'Załogi na pokładzie',
  mutiny_vote: 'Lojalność czy bunt?',
  mutiny_summary: 'Podsumowanie rejsu',
} as const
export const mutinyTimes = {
  rulesSeconds: 'Prezentacja zasad', expeditionSeconds: 'Wybór wypraw', recruitSeconds: 'Rozmowy i wybór statku',
  crewsSeconds: 'Ujawnienie załóg', mutinySeconds: 'Rozmowy i wybór lojalności', resultSeconds: 'Rozstrzygnięcie wypraw',
  standingsSeconds: 'Punkty rankingowe',
} as const
export type MutinyTimes = Partial<Record<keyof typeof mutinyTimes, number>>
export const mutinyOutcomes = {
  stranded: 'Statek nie wypłynął', loyal: 'Skarb zdobyty', defended: 'Bunt stłumiony', seized: 'Bunt udany',
} as const
export type MutinyOutcome = keyof typeof mutinyOutcomes
export interface Sailor {
  readonly id: string
  readonly name: string
  readonly decision: 'mutiny' | 'loyal' | null
  readonly units: number | null
}
export interface MutinyShip {
  readonly captain: string
  readonly name: string
  readonly seat: number
  readonly expedition: Expedition | null
  readonly sailed: boolean | null
  readonly threshold: number | null
  readonly shareUnits: number | null
  readonly outcome: MutinyOutcome | null
  readonly crew: readonly Sailor[] | null
}
export interface MutinySnapshot {
  readonly ships: readonly MutinyShip[]
  readonly own: { captain: boolean; ship: string | null; cards: number; choice: string | null; canDecide: boolean } | null
  readonly history: readonly { number: number; ships: readonly MutinyShip[] }[]
  readonly standings: readonly { id: string; name: string; place: number; scoreUnits: number; rankingUnits: number | null }[] | null
  readonly records: Record<'traitor' | 'pirate' | 'cursed', { value: number; people: readonly string[] }> | null
}
