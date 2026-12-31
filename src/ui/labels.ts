import type { ParticipantConnection, ParticipantPresence, TournamentStatus } from '../domain/tournament'

export const tournamentStatusLabel: Record<TournamentStatus, string> = {
  lobby: 'Poczekalnia',
  in_progress: 'W trakcie',
  paused: 'Przerwa',
  finished: 'Zakończony',
}

export const participantPresenceLabel: Record<ParticipantPresence, string> = {
  active: 'Aktywny',
  withdrawn: 'Wycofany',
}

export const participantConnectionLabel: Record<ParticipantConnection, string> = {
  connected: 'Online',
  disconnected: 'Rozłączony',
}
