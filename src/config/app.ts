export const appConfig = {
  name: 'GAME25',
  tournamentDate: import.meta.env?.VITE_TOURNAMENT_DATE || new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }),
} as const
