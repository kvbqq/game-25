export const COLORS = ['red', 'blue', 'green'] as const
export type BallotColor = typeof COLORS[number]
export type Phase = 'rules' | 'negotiation' | 'voting' | 'closed' | 'revealed' | 'market_summary' | 'reward' | 'completed' | 'cancelled'
  | keyof typeof dictatorPhases | keyof typeof racePhases | keyof typeof mutinyPhases
export const gameNames = { minority:'Mniejszość', market:'Targ', dictator:'Dyktator', race:'Środkowy Wyścig', mutiny:'Bunt na Statku' } as const
export type GameModule = keyof typeof gameNames

export type EngineAction = 'prepare' | 'configure' | 'begin_trial' | 'begin_game' | 'open_vote' | 'close_vote'
  | 'reopen_vote' | 'reveal' | 'next' | 'finish_game' | 'cancel' | 'pause' | 'resume' | 'timer_start' | 'timer_stop'
  | 'timer_extend' | 'menu' | 'show_ranking' | 'hide_ranking' | 'skip_phase' | 'fast_profile' | 'skip_leader'
  | 'finish_dictator_summary' | 'finish_race_summary' | 'finish_mutiny_summary'

export type EngineOptions = Readonly<Record<string, string | number | boolean>>

export interface MinorityConfig extends DictatorTimes, RaceTimes, MutinyTimes {
  readonly rounds: number
  readonly reveal: 'each_round' | 'after_game'
  readonly negotiationSeconds: number
  readonly votingSeconds: number
  readonly rulesSeconds?: number
  readonly resultSeconds?: number
  readonly standingsSeconds?: number
  readonly closeWhenReady?: boolean
  readonly summarySeconds?: number
  readonly rewardSeconds?: number
  readonly awardSeconds?: number
  readonly botMode?: 'mixed' | 'high'
  readonly detective?: 'faction' | 'role'
  readonly forcedRole?: DictatorRole
  readonly testerId?: string
  readonly captainRound?: number
  readonly leaderPosition?: number
  readonly dictScenario?: 'normal' | 'democrat' | 'fascist' | 'reject'
}

interface NamedParticipant {
  readonly id: string
  readonly name: string
}

export interface RankingEntry extends NamedParticipant {
  readonly place: number
  readonly units: number
}

export interface FinaleTiming {
  readonly startedAt: string
  readonly skippedAt: string | null
}

interface RoundResult {
  readonly counts: Record<BallotColor, number>
  readonly validVotes: number
  readonly winner: BallotColor | null
  readonly pointsPerWinner: number
}

export interface PublishedRound {
  readonly number: number
  readonly result: RoundResult
  readonly reason: string | null
  readonly ballots: null
}

export interface GameSnapshot {
  readonly id: string
  readonly key: GameModule
  readonly rulesVersion: number
  readonly automatic?: boolean
  readonly config: MinorityConfig
  readonly configLocked: boolean
  readonly phase: Phase
  readonly paused: boolean
  readonly reason: string | null
  readonly timerEnd: string | null
  readonly timerRemainingMs: number
  readonly trialPlayed: boolean
  readonly round: { readonly id: string; readonly number: number; readonly submitted: number; readonly eligible: number } | null
  readonly canVote: boolean
  readonly yourVoted: boolean
  readonly readiness: readonly (NamedParticipant & { readonly submitted: boolean })[] | null
  readonly rounds: readonly PublishedRound[]
  readonly standings: readonly (RankingEntry & { readonly score: number })[] | null
  readonly market?: MarketSnapshot
  readonly dictator?: DictatorSnapshot
  readonly race?: RaceSnapshot
  readonly mutiny?: MutinySnapshot
}

export type FilmFile = { path: string; duration: number }
export type FilmPlayback = {
  path: string | null; duration: number; offset: number; at: string
  state: 'loading' | 'playing' | 'blocked' | 'paused' | 'buffering' | 'failed'
}
export interface EngineSnapshot {
  readonly filmsEnabled?: boolean
  readonly films?: Partial<Record<GameModule, FilmFile>> | null
  readonly filmPending?: boolean
  readonly film?: FilmPlayback | null
  readonly version: number
  readonly serverNow: string
  readonly showRanking: boolean
  readonly automationReady?: boolean | null
  readonly ranking: readonly RankingEntry[]
  readonly completedModules: readonly string[]
  readonly game: GameSnapshot | null
  readonly lastCompleted: GameSnapshot | null
  readonly history?: readonly { id: string; key: GameModule; number: number }[]
  readonly finale?: FinaleTiming | null
}

export function minorityHasCombinedRound(game: GameSnapshot) {
  return game.key === 'minority' && Boolean(game.automatic) && game.rulesVersion >= 2
}

export interface AutomationDiagnostics {
  readonly serverNow: string
  readonly lastSuccessAt: string | null
  readonly lastError: { readonly at: string; readonly code: string } | null
  readonly connected: number
  readonly disconnected: number
  readonly phase: Phase | null
  readonly paused: boolean
  readonly deadline: string | null
}

export function gameIsOpen(game: GameSnapshot | null): boolean {
  return game !== null && game.phase !== 'cancelled'
    && (game.phase !== 'completed' || Boolean(game.automatic && (game.timerEnd || game.paused)))
}

import type { DictatorRole, DictatorSnapshot, DictatorTimes, dictatorPhases } from './dictator'
import type { MarketSnapshot } from './market'
import type { RaceSnapshot, RaceTimes, racePhases } from './race'
import type { MutinySnapshot, MutinyTimes, mutinyPhases } from './mutiny'

