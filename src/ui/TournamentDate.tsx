import { appConfig } from '../config/app'

const dateLabel = new Intl.DateTimeFormat('pl-PL', {
  dateStyle: 'long',
  timeZone: 'UTC',
}).format(new Date(appConfig.tournamentDate))

export function TournamentDate() {
  return <time dateTime={appConfig.tournamentDate}>{dateLabel}</time>
}
