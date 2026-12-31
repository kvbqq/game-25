export const RACE_CARDS = [1, 2, 3, 4, 5, 6] as const
export const RACE_POINT_UNIT = 360360
export const racePhases = {
  race_allies: 'Tajny sojusznik', race_positions: 'Ostateczne pozycje', race_points: 'Punkty za pozycje',
  race_reveal: 'Ujawnienie sojuszników', race_results: 'Klasyfikacja i sojusznicy',
  race_highlights: 'Co za wyścig!', race_summary: 'Podsumowanie wyścigu',
} as const
export const raceTimes = {
  rulesSeconds: 'Zasady', allySeconds: 'Poznanie sojusznika', negotiationSeconds: 'Negocjacje',
  votingSeconds: 'Zatwierdzanie ruchu', resultSeconds: 'Ruch i wynik rundy', positionsSeconds: 'Ostateczne pozycje',
  pointsSeconds: 'Punkty za pozycje', allyRevealSeconds: 'Ujawnienie sojuszy', victorySeconds: 'Wyniki i zwycięzcy',
  highlightsSeconds: 'Ciekawostki', standingsSeconds: 'Punkty rankingowe',
} as const
export const modernRaceTimes = {
  rulesSeconds: 'Zasady i poznanie sojusznika',
  votingSeconds: 'Rozmowy i wybór ruchu',
  resultSeconds: raceTimes.resultSeconds,
  positionsSeconds: raceTimes.positionsSeconds,
  victorySeconds: 'Klasyfikacja, sojusznicy i zwycięzcy',
  highlightsSeconds: raceTimes.highlightsSeconds,
  standingsSeconds: raceTimes.standingsSeconds,
} as const
export type RaceCard = typeof RACE_CARDS[number]
export type RaceTimes = Partial<Record<keyof typeof raceTimes, number>>
export interface RaceMove { round: number; target: string; card: RaceCard; direction: 1 | -1 }
export interface RacePerson {
  id: string; name: string; position: number; positionPlace: number; middle: boolean; delta: number
  positionUnits?: number; previousPositionUnits?: number | null
  ally: string | null; ownUnits: number | null; allyUnits: number | null; totalUnits: number | null
  place: number | null; rankingUnits: number | null
}
export interface RaceSnapshot {
  roster: RacePerson[]
  own: { ally: string; moves: RaceMove[] } | null
  history: (RaceMove & { actor: string })[] | null
  highlights?: RaceHighlights | null
}
type RaceRecord = { value: number; people: string[] }
export interface RaceHighlights {
  targeted: RaceRecord
  steady: RaceRecord
  twist:
    | { kind: 'climb'; value: number; people: { name: string; from: number; to: number }[] }
    | { kind: 'last_move' | 'game_move'; value: number; people: { name: string; delta: number; round: number }[] }
}

export const raceColors = ['#fa6768', '#ffa55f', '#f8d76e', '#addf87', '#d2fb77'] as const

export function positionTone(units: number) {
  const points = units / RACE_POINT_UNIT
  return points >= 8.5 ? 4 : points >= 6 ? 3 : points >= 3.5 ? 2 : points >= 1 ? 1 : 0
}

export function trackScale(positions: number[]) {
  const low = Math.min(...positions)
  const high = Math.max(...positions)
  const min = low === high ? low - 1 : low
  const max = low === high ? high + 1 : high
  const percent = (position: number) => 4 + 92 * (position - min) / (max - min)
  const ticks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(min + (max - min) * i / 4)))]
  return { percent, ticks }
}
export function cardDistance(card: RaceCard) { return (card - 1) % 3 + 1 }
export function signedPosition(position: number) { return position > 0 ? `+${position}` : String(position) }
