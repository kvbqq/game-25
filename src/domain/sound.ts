import type { GameModule, GameSnapshot } from './engine'
import type { FinaleScene } from './finale'
import { DICTATOR_EVENT_MS, DICTATOR_FINAL_INTRO_MS } from './dictator'
import { MARKET_CHANGE_MS } from './market'
import { mutinyDecisions } from './mutiny'

export type SoundCue = 'opening' | 'round' | 'tick' | 'zero' | 'decisionsComplete' | 'results'
  | 'winner' | 'minorityWin' | 'minorityDraw'
  | 'marketChange' | 'marketHidden' | 'marketSales' | 'marketSecrets' | 'marketAward'
  | 'dictApproved' | 'dictRejected' | 'dictBlue' | 'dictRed' | 'dictRandom' | 'dictScandal'
  | 'dictSuspense' | 'dictIdentity' | 'dictVictory' | 'raceMove' | 'raceAllies' | 'raceRecords'
  | 'mutinyBell' | 'mutinyTreasure' | 'mutinyCannon' | 'mutinyDefended' | 'mutinyStranded'
  | 'finaleOpening' | 'finalePlaces' | 'finalePodium' | 'finaleSuspense' | 'finaleVictory'
export type MusicTrack = 'lobby' | GameModule | 'finale'
export interface SoundEvent { readonly id: string; readonly cue: SoundCue }
export interface FinaleSoundFrame {
  id: string
  kind: FinaleScene['kind']
  start: number
  elapsed: number
}

export function musicFor(game: GameSnapshot | null, finale: FinaleSoundFrame | null, finished: boolean): MusicTrack | null {
  if (finale) return ['intro', 'lower', 'place'].includes(finale.kind) ? 'finale' : null
  if (finished) return null
  return game?.configLocked && game.phase !== 'cancelled' ? game.key : 'lobby'
}

export function finaleSound(before: FinaleSoundFrame | null, current: FinaleSoundFrame | null): SoundEvent | undefined {
  if (!current || (before?.id === current.id && before.start === current.start)) return
  if (current.elapsed - current.start > 900) return
  const cues = {
    intro: 'finaleOpening', lower: 'finalePlaces', place: 'finalePodium',
    tension: 'finaleSuspense', winner: 'finaleVictory',
  } as const
  if (current.kind === 'ranking' || (current.kind !== 'intro' && before?.id !== current.id)) return
  return { id: `${current.id}:finale:${current.start}`, cue: cues[current.kind] }
}

export function phaseIdentity(game: GameSnapshot) {
  const phase = game.key === 'dictator' && game.rulesVersion >= 3 && ['negotiation', 'dict_nominate'].includes(game.phase)
    ? 'nomination' : game.phase
  return `${game.id}:${phase}:${game.dictator?.turn ?? game.round?.number ?? '-'}`
}

const publicDictatorCues: Partial<Record<string, SoundCue>> = {
  approved: 'dictApproved', rejected: 'dictRejected', rejected_twice: 'dictRejected',
  democrat_law: 'dictBlue', fascist_law: 'dictRed', random_law: 'dictRandom',
  scandal: 'dictScandal', nomination_rejected: 'dictScandal',
}

export function publicSoundEvents(previous: GameSnapshot | null, game: GameSnapshot | null, serverNow: number): SoundEvent[] {
  if (!game) return []
  const events: SoundEvent[] = []
  const add = (cue: SoundCue) => events.push({ id: `${phaseIdentity(game)}:${cue}`, cue })
  if (game.phase === 'rules' && game.configLocked && (previous?.id !== game.id || !previous.configLocked)) add('opening')
  if (previous?.id !== game.id) return events
  const entered = previous.phase !== game.phase || previous.round?.number !== game.round?.number
  const newRound = game.round && previous.round?.number !== game.round.number
  if (newRound && ['negotiation', 'voting', 'mutiny_expedition'].includes(game.phase)) add('round')

  if (game.key === 'dictator') {
    if (game.phase === 'negotiation' && game.dictator?.turn !== previous.dictator?.turn) add('round')
    const prior = previous.dictator?.events.at(-1)?.id ?? 0
    const revealed = game.dictator?.events.filter((event) => event.id > prior && serverNow - Date.parse(event.at) < DICTATOR_EVENT_MS) ?? []
    for (const event of revealed) {
      const cue = publicDictatorCues[event.kind]
      const accompaniesRandom = (cue === 'dictBlue' || cue === 'dictRed') && revealed.some(({ kind, at }) => kind === 'random_law' && at === event.at)
      if (cue && !accompaniesRandom) events.push({ id: `${game.id}:event:${event.id}`, cue })
    }
    if (entered && game.phase === 'dict_final_talk' && game.dictator?.phaseStartedAt &&
      serverNow - Date.parse(game.dictator.phaseStartedAt) < DICTATOR_FINAL_INTRO_MS) add('dictSuspense')
    if (entered && game.phase === 'dict_final_vote') add('round')
    if (entered && game.phase === 'dict_identity') add('dictIdentity')
    if (entered && game.phase === 'dict_winner') add('dictVictory')
    return events
  }
  if (game.key === 'mutiny') {
    if (entered && game.phase === 'mutiny_recruit' && previous.phase === 'mutiny_expedition') add('decisionsComplete')
    if (entered && game.phase === 'mutiny_crews' && game.mutiny?.ships.some(({ sailed }) => sailed)) add('mutinyBell')
    if (entered && game.phase === 'revealed') {
      const fleet = game.mutiny?.ships ?? []
      if (previous.phase === 'mutiny_vote') add('decisionsComplete')
      // One shared verdict. In a split fleet a successful mutiny takes precedence.
      if (fleet.some(({ outcome }) => outcome === 'seized')) add('mutinyCannon')
      else if (fleet.some(({ outcome }) => outcome === 'defended')) add('mutinyDefended')
      else if (fleet.some(({ outcome }) => outcome === 'loyal')) add('mutinyTreasure')
      else if (fleet.length && fleet.every(({ outcome }) => outcome === 'stranded')) add('mutinyStranded')
    }
    if (entered && game.phase === 'mutiny_summary') add('winner')
    return events
  }
  if (entered && game.phase === 'closed' && previous.phase === 'voting' &&
    previous.round?.eligible && game.round?.submitted === previous.round.eligible) add('decisionsComplete')
  if (entered && game.phase === 'revealed') {
    const market = game.market?.rounds.find(({ number }) => number === game.round?.number)
    const minority = game.rounds.find(({ number }) => number === game.round?.number)
    if (previous.phase === 'voting' && !(market?.reason ?? minority?.reason)) add('decisionsComplete')
    if (game.key === 'race') add('raceMove')
    else if (market) add(market.markets.some(({ secret }) => secret) ? 'marketHidden' : 'marketSales')
    else if (minority) add(minority.result.winner ? 'minorityWin' : 'minorityDraw')
    else add('results')
  }
  if (entered && game.phase === 'market_summary') {
    add(game.market?.rounds.some(({ markets }) => markets.some(({ secret, offers }) => secret && offers)) ? 'marketSecrets' : 'winner')
  }
  if (entered && game.phase === 'race_results') add('raceAllies')
  if (entered && game.phase === 'race_highlights') add('raceRecords')
  if (entered && game.phase === 'completed') {
    if (game.key === 'minority') add('winner')
    if (game.market?.rewardRecipient) add('marketAward')
  }
  const priorChange = previous.market?.changes.at(-1)?.id ?? 0
  const change = game.market?.changes.at(-1)
  if (change && change.id > priorChange && serverNow - Date.parse(change.at) < MARKET_CHANGE_MS &&
    ['negotiation', 'voting', 'revealed'].includes(game.phase)) {
    events.push({ id: `${game.id}:change:${change.id}`, cue: 'marketChange' })
  }
  return events
}

export function isDecisionCountdown(game: GameSnapshot): boolean {
  if (game.round && game.round.submitted >= game.round.eligible && game.round.eligible > 0) return false
  if (game.key === 'mutiny') return game.phase in mutinyDecisions && Boolean(game.round?.eligible)
  if (['voting', 'reward', 'dict_nominate', 'dict_vote', 'dict_discard', 'dict_enact', 'dict_final_vote'].includes(game.phase)) return true
  return game.key === 'dictator' && game.rulesVersion >= 3 && game.phase === 'negotiation'
    && Boolean(game.dictator?.leader) && !game.dictator?.deputy
}

export function countdownEvent(game: GameSnapshot, previous: number, seconds: number): SoundEvent | undefined {
  if (!game.timerEnd || game.paused || previous - seconds !== 1 || seconds > 5 || !isDecisionCountdown(game)) return
  return { id: `${phaseIdentity(game)}:${seconds}`, cue: seconds === 0 ? 'zero' : 'tick' }
}
