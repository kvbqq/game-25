import { describe, expect, it } from 'vitest'
import type { GameSnapshot } from './engine'
import { countdownEvent, finaleSound, musicFor, publicSoundEvents } from './sound'
import { finaleScenes } from './finale'
import type { MutinyOutcome, MutinyShip } from './mutiny'

const voting: GameSnapshot = {
  id: 'game', key: 'minority', rulesVersion: 1, automatic: true, configLocked: true,
  config: { rounds: 5, reveal: 'after_game', negotiationSeconds: 30, votingSeconds: 10 },
  phase: 'voting', paused: false, timerEnd: '2026-12-19T17:00:00Z', timerRemainingMs: 10000, reason: null,
  trialPlayed: false, round: { id: 'round', number: 1, submitted: 13, eligible: 14 },
  canVote: false, yourVoted: false, readiness: null, rounds: [], standings: null,
}

describe('zdarzenia dźwiękowe TV', () => {
  it('odróżnia zapis decyzji i 00:00 od publicznego rozliczenia', () => {
    const updated = { ...voting, round: { ...voting.round!, submitted: 14 } }
    expect(publicSoundEvents(voting, updated, 0)).toEqual([])
    expect(countdownEvent(voting, 1, 0)?.cue).toBe('zero')
    expect(countdownEvent(voting, 0, 0)).toBeUndefined()
    expect(publicSoundEvents(updated, { ...updated, phase: 'revealed' }, 0).map(({ cue }) => cue)).toEqual(['decisionsComplete', 'results'])
  })

  it('nie sygnalizuje kompletu przy awaryjnym zamknięciu', () => {
    const result = { counts: { red: 1, blue: 1, green: 0 }, validVotes: 2, winner: null, pointsPerWinner: 0 }
    expect(publicSoundEvents(voting, { ...voting, phase: 'revealed',
      rounds: [{ number: 1, ballots: null, result, reason: 'Powód' }] }, 0).map(({ cue }) => cue)).toEqual(['minorityDraw'])
    expect(publicSoundEvents(voting, { ...voting, phase: 'revealed',
      rounds: [{ number: 1, ballots: null, result: { ...result, winner: 'red' }, reason: null }] }, 0).map(({ cue }) => cue))
      .toEqual(['decisionsComplete', 'minorityWin'])
  })

  it('zachowuje stały identyfikator odliczenia po cofnięciu zegara lub przedłużeniu', () => {
    const amended = { ...voting, timerEnd: '2026-12-19T17:00:30Z' }
    expect(countdownEvent(amended, 6, 5)).toEqual(countdownEvent(voting, 6, 5))
    expect(countdownEvent(voting, 5, 6)).toBeUndefined()
    expect(countdownEvent(voting, 11, 10)).toBeUndefined()
    expect(countdownEvent(voting, 9, 3)).toBeUndefined()
    expect(countdownEvent({ ...voting, paused: true }, 6, 5)).toBeUndefined()
  })

  it('odlicza tylko przy obowiązkowych decyzjach we wszystkich konkurencjach', () => {
    for (const key of ['minority','market','race'] as const) {
      expect(countdownEvent({...voting,key},6,5)?.cue).toBe('tick')
      for (const phase of ['rules','negotiation','revealed','completed'] as const) {
        expect(countdownEvent({...voting,key,phase},6,5)).toBeUndefined()
      }
    }
    const game:GameSnapshot={...voting,key:'dictator',rulesVersion:4,phase:'negotiation',
      dictator:{turn:1,review:null,leader:'lider',deputy:null,failed:0,roster:[],laws:[],government:null,
        events:[],own:null,winner:null,identity:null,roles:null,history:null,abilities:null,scores:null,finalCounts:null}}
    expect(countdownEvent(game,6,5)?.cue).toBe('tick')
    expect(countdownEvent({...game,dictator:{...game.dictator!,deputy:'zastępca'}},6,5)).toBeUndefined()
    for(const phase of ['dict_vote','dict_discard','dict_enact','dict_final_vote','dict_nominate'] as const) {
      expect(countdownEvent({...game,phase},6,5)?.cue).toBe('tick')
    }
    for(const phase of ['dict_law','dict_result','dict_winner','dict_summary','race_summary'] as const) {
      expect(countdownEvent({...game,phase},6,5)).toBeUndefined()
    }
  })

  it('w wyścigu sygnalizuje otwarcie ruchów, rozliczenie i finał we właściwej fazie', () => {
    const race: GameSnapshot={...voting,key:'race',rulesVersion:2}
    expect(publicSoundEvents({...race,phase:'rules',round:null},race,0).map(({cue})=>cue)).toEqual(['round'])
    expect(publicSoundEvents(race,{...race,phase:'revealed'},0).map(({cue})=>cue)).toEqual(['decisionsComplete','raceMove'])
    expect(publicSoundEvents({...race,phase:'race_positions'},{...race,phase:'race_results'},0).map(({cue})=>cue)).toEqual(['raceAllies'])
    expect(publicSoundEvents({...race,phase:'race_results'},{...race,phase:'race_highlights'},0).map(({cue})=>cue)).toEqual(['raceRecords'])
    expect(countdownEvent(race,6,5)?.cue).toBe('tick')
    expect(countdownEvent({...race,round:{...race.round!,submitted:14}},6,5)).toBeUndefined()
    expect(countdownEvent({...race,phase:'race_highlights'},6,5)).toBeUndefined()
  })

  it('w Buncie odlicza tylko przy obowiązkowych decyzjach i sygnalizuje publiczne wypłynięcie', () => {
    const ship: GameSnapshot={...voting,key:'mutiny',phase:'mutiny_expedition'}
    expect(publicSoundEvents({...ship,phase:'rules',round:null},ship,0).map(({cue})=>cue)).toEqual(['round'])
    expect(publicSoundEvents(ship,{...ship,round:{...ship.round!,submitted:14}},0)).toEqual([])
    for(const phase of ['mutiny_expedition','mutiny_recruit','mutiny_vote'] as const) {
      expect(countdownEvent({...ship,phase},6,5)?.cue).toBe('tick')
    }
    for(const phase of ['mutiny_crews','revealed','mutiny_summary'] as const) {
      expect(countdownEvent({...ship,phase},6,5)).toBeUndefined()
    }
  })

  it('w Buncie gra jeden rozstrzygający efekt dla floty po ujawnieniu', () => {
    const ship: MutinyShip = {
      captain: 'id', name: 'Kapitan', seat: 1, expedition: 'safe', sailed: true, threshold: 1,
      shareUnits: null, outcome: null, crew: null,
    }
    const recruitment: GameSnapshot = { ...voting, key: 'mutiny', phase: 'mutiny_recruit',
      mutiny: { ships: [ship], own: null, history: [], standings: null, records: null } }
    expect(publicSoundEvents(recruitment, { ...recruitment, phase: 'mutiny_crews' }, 0).map(({cue}) => cue)).toEqual(['mutinyBell'])
    const deciding = { ...recruitment, phase: 'mutiny_vote' as const }
    const cues = (outcomes: MutinyOutcome[]) => publicSoundEvents(deciding, { ...deciding, phase: 'revealed',
      mutiny: { ...deciding.mutiny!, ships: outcomes.map((outcome) => ({...ship, outcome})) } }, 0).map(({cue}) => cue)
    expect(cues(['loyal', 'defended', 'seized'])).toEqual(['decisionsComplete', 'mutinyCannon'])
    expect(cues(['loyal', 'defended'])).toEqual(['decisionsComplete', 'mutinyDefended'])
    expect(cues(['loyal', 'stranded'])).toEqual(['decisionsComplete', 'mutinyTreasure'])
    expect(cues(['stranded'])).toEqual(['decisionsComplete', 'mutinyStranded'])
  })

  it('w Targu odtwarza tylko świeży komunikat ZMIANY widoczny na planszy', () => {
    const at = Date.parse('2026-12-19T17:00:00Z')
    const previous: GameSnapshot = { ...voting, key: 'market', market: {
      changes: [], roster: [], rounds: [], own: null, positions: null, rewardRecipient: null,
    } }
    const changed: GameSnapshot = { ...previous, market: { ...previous.market!, changes: [
      { id: 1, round: 1, at: new Date(at).toISOString(), participant: 'seller', name: 'Sprzedawca', from: 'apple', to: 'banana' },
    ] } }
    expect(publicSoundEvents(previous, changed, at + 4999)).toEqual([{ id: 'game:change:1', cue: 'marketChange' }])
    expect(publicSoundEvents(previous, changed, at + 5000)).toEqual([])
    expect(publicSoundEvents(changed, { ...changed }, at)).toEqual([])
  })

  it('sygnalizuje SEKRET po ujawnieniu cen oraz nagrodę po zatwierdzeniu klasyfikacji', () => {
    const round = { number: 1, reason: null, markets: [{ fruit: 'apple' as const, secret: true }] }
    const market = { changes: [], roster: [], rounds: [round], own: null, positions: null, rewardRecipient: null }
    const decision: GameSnapshot = { ...voting, key: 'market', market }
    expect(publicSoundEvents(decision, { ...decision, market: { ...market, rounds: [] } }, 0)).toEqual([])
    const hidden: GameSnapshot = { ...decision, phase: 'revealed' }
    expect(publicSoundEvents(decision, hidden, 0).map(({ cue }) => cue)).toEqual(['decisionsComplete', 'marketHidden'])
    const disclosure: GameSnapshot = { ...hidden, phase: 'market_summary',
      market: { ...market, rounds: [{ ...round, markets: [{ ...round.markets[0], offers: [] }] }] } }
    expect(publicSoundEvents(hidden, disclosure, 0).map(({ cue }) => cue)).toEqual(['marketSecrets'])
    expect(publicSoundEvents(disclosure, { ...disclosure }, 0)).toEqual([])
    expect(publicSoundEvents({ ...disclosure, phase: 'reward' }, { ...disclosure, phase: 'completed',
      market: { ...disclosure.market!, rewardRecipient: 'recipient' } }, 0).map(({ cue }) => cue)).toEqual(['marketAward'])
  })

  it('w Dyktatorze sygnalizuje publikację skazania i rozstrzygnięcie zamiast tajnego zapisu', () => {
    const game: GameSnapshot = {
      ...voting,
      key: 'dictator',
      phase: 'dict_vote',
      dictator: { turn: 1, review: null, leader: null, deputy: null, failed: 0, roster: [], laws: [], government: null,
        events: [], own: null, winner: null, identity: null, roles: null, history: null, abilities: null, scores: null, finalCounts: null },
    }
    const at = Date.parse('2026-12-19T17:00:00Z')
    expect(publicSoundEvents(game, { ...game, round: { ...game.round!, submitted: 14 } }, at)).toEqual([])
    const updated: GameSnapshot = { ...game, dictator: { ...game.dictator!,
      events: [{ id: 8, kind: 'scandal', at: new Date(at).toISOString(), target: 'player' }] } }
    expect(publicSoundEvents(game, updated, at)).toEqual([{ id: 'game:event:8', cue: 'dictScandal' }])
    expect(publicSoundEvents(updated, updated, at)).toEqual([])
    expect(publicSoundEvents(game, updated, at + 3899)).toEqual([{ id: 'game:event:8', cue: 'dictScandal' }])
    expect(publicSoundEvents(game, updated, at + 3900)).toEqual([])
    expect(publicSoundEvents(updated, { ...updated, phase: 'dict_winner' }, at).map(({ cue }) => cue)).toEqual(['dictVictory'])
    const modern = {...game, rulesVersion:3}
    const withEvents = (...kinds:string[]): GameSnapshot => ({ ...modern, dictator:{...modern.dictator!,
      events:kinds.map((kind,index)=>({id:9+index,kind,at:new Date(at).toISOString(),target:null}))} })
    expect(publicSoundEvents(modern,withEvents('nomination','vote','attack','protect','investigate'),at)).toEqual([])
    expect(publicSoundEvents(modern,withEvents('fascist_law'),at).map(({cue})=>cue)).toEqual(['dictRed'])
    expect(publicSoundEvents(modern,withEvents('random_law','fascist_law'),at).map(({cue})=>cue)).toEqual(['dictRandom'])
    expect(publicSoundEvents(modern,withEvents('nomination_rejected'),at).map(({cue})=>cue)).toEqual(['dictScandal'])
    expect(publicSoundEvents(modern,withEvents('approved','democrat_law'),at).map(({cue})=>cue)).toEqual(['dictApproved','dictBlue'])
    expect(publicSoundEvents(modern,withEvents('rejected'),at).map(({cue})=>cue)).toEqual(['dictRejected'])
    const talk = { ...modern, phase:'dict_final_talk' as const, dictator:{...modern.dictator!,phaseStartedAt:new Date(at).toISOString()} }
    expect(publicSoundEvents(modern,talk,at).map(({cue})=>cue)).toEqual(['dictSuspense'])
    expect(publicSoundEvents(talk,talk,at)).toEqual([])
    expect(publicSoundEvents(modern,talk,at+6000)).toEqual([])
    expect(publicSoundEvents(talk,{...withEvents('last_chance'),phase:'dict_final_vote'},at).map(({cue})=>cue)).toEqual(['round'])
    expect(musicFor(modern, null, false)).toBe(musicFor(talk, null, false))
  })

  it('synchronizuje finał z podium, zachowuje jeden efekt przy remisie i pomija spóźnione wejście', () => {
    const standings = [1, 1, 3, 4, 5].map((place, index) => ({ id: String(index), name: String(index), place, units: 0 }))
    const frames = finaleScenes(standings).map(({ kind, start }) => ({ id: 'finale', kind, start, elapsed: start }))
    expect(frames.map((frame, index) => finaleSound(frames[index - 1] ?? null, frame)?.cue))
      .toEqual(['finaleOpening', 'finalePlaces', 'finalePlaces', 'finalePodium', 'finaleSuspense', 'finaleVictory', undefined])
    expect(frames.map((frame) => musicFor(null, frame, true))).toEqual(['finale', 'finale', 'finale', 'finale', null, null, null])
    const winner = frames.find(({kind}) => kind === 'winner')!
    expect(finaleSound(null, winner)).toBeUndefined()
    expect(finaleSound(winner, {...winner, elapsed: winner.start + 100})).toBeUndefined()
    expect(finaleSound(frames.at(-3)!, {...winner, elapsed: winner.start + 1000})).toBeUndefined()
  })
})
