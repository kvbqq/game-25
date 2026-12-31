import type { BallotColor } from './engine'

export type TournamentStatus = 'lobby' | 'in_progress' | 'paused' | 'finished'
export type ParticipantPresence = 'active' | 'withdrawn'
export type ParticipantConnection = 'connected' | 'disconnected'

export interface PublicParticipant {
  readonly id: string
  readonly name: string
  readonly isBot?: boolean
}

export interface AdminParticipant extends PublicParticipant {
  readonly presence: ParticipantPresence
  readonly connection: ParticipantConnection
}

export interface RoomSummary {
  readonly id: string
  readonly roomCode: string
  readonly status: TournamentStatus
  readonly isTest?: boolean
  readonly current?: boolean
}

export interface CleanupTarget extends RoomSummary {
  readonly createdAt: string
  readonly archived: boolean
  readonly participants: number
  readonly games: number
  readonly fingerprint: string
}

export interface LobbyState extends RoomSummary {
  readonly registrationOpen: boolean
}

export interface PublicLobbySnapshot extends LobbyState {
  readonly participants: readonly PublicParticipant[]
  readonly registeredCount: number
  readonly connectedCount: number
}

export interface AdminLobbySnapshot extends LobbyState {
  readonly participants: readonly AdminParticipant[]
  readonly displayToken: string
  readonly version: number
  readonly botScenario?: Readonly<Record<BallotColor, number>> | null
}

export interface PlayerLobbySnapshot extends LobbyState {
  readonly participant: PublicParticipant & { readonly presence: ParticipantPresence }
}

export function summarizeParticipants(participants: readonly AdminParticipant[]) {
  const active = participants.filter((participant) => participant.presence === 'active')

  return {
    activeCount: active.length,
    connectedCount: active.filter((participant) => participant.connection === 'connected').length,
  }
}
