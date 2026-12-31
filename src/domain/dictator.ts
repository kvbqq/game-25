export const DICTATOR_ROLES = ['democrat', 'detective', 'doctor', 'politician', 'fascist', 'dictator', 'agent', 'maverick'] as const
export const DICTATOR_FINAL_INTRO_MS = 5400
export const DICTATOR_EVENT_MS = 3900
export type DictatorRole = typeof DICTATOR_ROLES[number]
export type Faction = 'democrat' | 'fascist' | 'neutral'
export type Law = Exclude<Faction, 'neutral'>
export type Ability = 'detective' | 'doctor' | 'politician' | 'agent'
export type DictatorAction = 'plan' | 'nominate' | 'vote' | 'discard' | 'enact' | 'discard_deputy' | 'ability' | 'identify'

export const roleNames: Record<DictatorRole, string> = {
  democrat: 'Demokrata', detective: 'Detektyw', doctor: 'Lekarz', politician: 'Faszysta Polityk',
  fascist: 'Faszysta', dictator: 'Dyktator', agent: 'Agent Specjalny', maverick: 'Szaleniec',
}
export const factionNames: Record<Faction, string> = { democrat: 'Demokraci', fascist: 'Faszyści', neutral: 'Neutralni' }
export const lawNames: Record<Law, string> = { democrat: 'Demokratyczna', fascist: 'Faszystowska' }

export function observationName(role: DictatorRole | 'not_democrat'): string {
  return role === 'not_democrat' ? 'Nie jest Demokratą' : roleNames[role]
}

const roleGoals: Record<DictatorRole, string> = {
  democrat: 'Pomóż Demokratom wygrać. Za zwycięstwo otrzymasz 3 pkt.',
  detective: 'Pomóż Demokratom wygrać i zdobądź 3 pkt. Raz na rundę możesz sprawdzić nową osobę. Dyktator wygląda jak Demokrata.',
  doctor: 'Pomóż Demokratom wygrać i zdobądź 3 pkt. Raz na rundę możesz chronić jedną osobę, również siebie. Ochrona działa od zatwierdzenia.',
  politician: 'Pomóż Faszystom wygrać i zdobądź 4 pkt. Masz jeden tajny atak. Skuteczny atak odbiera celowi możliwość obejmowania przyszłych funkcji rządowych.',
  fascist: 'Pomóż Faszystom wygrać. Za zwycięstwo otrzymasz 4 pkt.',
  dictator: 'Pomóż Faszystom wygrać i uniknij wskazania w finale. Za zwycięstwo otrzymasz 4 pkt.',
  agent: 'Wygrana Demokratów daje +1 pkt. Trafienie Polityka lub zwykłego Faszysty daje +2 pkt, każdy inny skuteczny atak, także na Dyktatora, daje −1 pkt. Lekarz może zablokować atak. Każdy cel możesz wybrać raz. Wyniki ataków poznasz w finale.',
  maverick: 'Sprowokuj pierwszy skuteczny atak. W pierwszej rundzie daje 6 pkt, potem o punkt mniej za każdą kolejną rundę, aż do 0 pkt.',
}

export function dictatorRoleGoal(role: DictatorRole, rulesVersion: number): string {
  if (role === 'agent' && rulesVersion < 2) {
    return 'Atakuj podejrzanych. Trafienie Polityka lub Faszysty daje +2 pkt, każdy inny skuteczny atak −2 pkt. Ochrona daje 0 pkt. Każdy cel możesz wybrać raz.'
  }
  return role === 'agent' && rulesVersion >= 4 ? `Masz jeden atak na rundę. Niewykorzystany atak przepada. ${roleGoals[role]}` : roleGoals[role]
}

export const abilities: Partial<Record<DictatorRole, string>> = {
  detective: 'Sprawdź uczestnika', doctor: 'Chroń uczestnika', politician: 'Skaż za korupcję', agent: 'Zaatakuj uczestnika',
}

export const dictatorPhases = {
  dict_roles: 'Twoja rola', dict_nominate: 'Zatwierdzenie nominacji', dict_vote: 'Głosowanie nad rządem',
  dict_result: 'Wynik głosowania', dict_discard: 'Lider wybiera kartę do odrzucenia', dict_enact: 'Zastępca uchwala ustawę',
  dict_law: 'Uchwalona ustawa', dict_final_talk: 'Ostatnia szansa Demokratów', dict_final_vote: 'Wskaż Dyktatora',
  dict_winner: 'Zwycięska frakcja', dict_identity: 'Ujawnienie Dyktatora', dict_reveal_roles: 'Ujawnienie ról',
  dict_history: 'Historia rund', dict_abilities: 'Tajne zdolności', dict_scoring: 'Punktacja', dict_summary: 'Podsumowanie',
} as const

export const dictatorTimes = {
  rulesSeconds: 'Prezentacja zasad', roleSeconds: 'Zapoznanie się z rolą', negotiationSeconds: 'Negocjacje przed rządem',
  nominationSeconds: 'Nominacja', votingSeconds: 'Głosowanie nad rządem', discardSeconds: 'Wybór Lidera',
  enactSeconds: 'Wybór Zastępcy', resultSeconds: 'Wynik głosowania', lawSeconds: 'Prezentacja ustawy',
  finalTalkSeconds: 'Negocjacje finałowe', finalVoteSeconds: 'Głosowanie finałowe', winnerSeconds: 'Zwycięska frakcja',
  identitySeconds: 'Ujawnienie Dyktatora', revealRolesSeconds: 'Ujawnienie ról', historySeconds: 'Historia jednej rundy',
  abilitiesSeconds: 'Ujawnienie zdolności', scoringSeconds: 'Wyjaśnienie punktacji', standingsSeconds: 'Klasyfikacja',
} as const
export type DictatorTimes = Partial<Record<keyof typeof dictatorTimes, number>>

export interface DictatorPerson { id: string; name: string; seat: number; convicted: boolean }
export interface DictatorEvent { id: number; kind: string; target: string | null; at: string }
export interface DictatorResult { yes: number; no: number; approved: boolean }
export interface DictatorLaw { number: number; law: Law; random: boolean }
export interface PublicDictatorAttempt {
  leader: string; deputy: string | null; approved: boolean | null; skipped: boolean
  yes: number | null; no: number | null
}
export interface DictatorAttempt extends PublicDictatorAttempt {
  cards: Law[] | null; discarded: number | null; enacted: number | null; deputyDiscarded?: number | null
}
export interface DictatorAbilityResult {
  id: number; actor: string; target: string; kind: Ability; round: number; at: string; revealedAt: string | null
  blocked: boolean; blockedCount: number; observation: DictatorRole | 'not_democrat' | null; points: number | null
  late: boolean; maverick: boolean
}
export interface DictatorRoleEntry { id: string; role: DictatorRole; faction: Faction }
export interface DictatorOwn {
  role: DictatorRole; faction: Faction; known: { id: string; role: DictatorRole }[]
  canDecide: boolean; choice: string | null; hand: { index: number; law: Law }[]; candidates: string[]
  abilityAvailable: boolean; actions: { round: number; target: string; result: DictatorRole | 'not_democrat' | null }[]
}
export interface DictatorSnapshot {
  turn: number; review: number | null; leader: string | null; deputy: string | null; failed: number
  roster: DictatorPerson[]; laws: DictatorLaw[]; government: DictatorResult | null; events: DictatorEvent[]
  own: DictatorOwn | null; winner: Law | null; identity: string | null; roles: DictatorRoleEntry[] | null
  history: (DictatorLaw & { attempts: DictatorAttempt[] })[] | null
  publicHistory?: (Omit<DictatorLaw, 'law'> & { law: Law | null; attempts: PublicDictatorAttempt[] })[]
  phaseStartedAt?: string
  abilities: DictatorAbilityResult[] | null
  scores: { id: string; name: string; score: number; place: number; units: number }[] | null
  finalCounts: Record<string, number> | null
}
