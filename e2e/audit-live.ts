import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { COLORS } from '../src/domain/engine'
import type { EngineOptions, EngineSnapshot, GameModule, GameSnapshot, Phase } from '../src/domain/engine'
import { FRUITS } from '../src/domain/market'
import type { Fruit } from '../src/domain/market'
import type { DictatorRole, Law } from '../src/domain/dictator'
import type { Expedition } from '../src/domain/mutiny'
import { dictatorScores, finalDictatorWinner, marketRound, minority, moveRace, mutinyShare, raceScores,
  ranked, rewardRecipient, sumInto } from '../scripts/audit/rules'
import type { Attack, Move, Offer } from '../scripts/audit/rules'
import { rpc } from './live-support'
import { readAuditLobby } from './audit-recovery'

export type Scenario = 'zwykły' | 'awarie' | 'skrajny'
type Args = Record<string, unknown>
type Role = number | 'admin' | 'tv'
type Row = { id: string; score: number; place: number; units: number | null }
export interface Fixture {
  target: { p_tournament: string }
  ids: readonly string[]
  scenario: Scenario
  read(role?: Role): Promise<EngineSnapshot>
  readHistory(game: string): Promise<GameSnapshot>
  command(action: string, options?: EngineOptions): Promise<void>
  request(role: Role, name: string, args: Args, error?: string): Promise<void>
  afterBegin(module: GameModule): Promise<void>
  afterStage?(module: GameModule): Promise<void>
  resumeMinority?: boolean
  resumeRace?: boolean
  resumeMutiny?: boolean
  localClock?: boolean
  phones?: boolean
  minorityFault(game: GameSnapshot, submit: () => Promise<void>): Promise<void>
  observe(label: string): void
  dictatorProbe?: (game: GameSnapshot, voters: number[], approve: boolean) => Promise<void>
  marketBeforeProbe?: boolean
}

export async function liveRequest(client: Parameters<typeof rpc>[0], name: string, args: Args, error?: string, trace?: (event:string)=>void) {
  if (!error) return rpc<object>(client, name, args, trace).then(() => undefined)
  return client.rpc(name, args).abortSignal(AbortSignal.timeout(10_000)).then((reply) => {
    expect(reply.error).toBeNull()
    expect(reply.data).toMatchObject({ error })
  })
}

const phaseTimes = {
  minority: { rulesSeconds:3, votingSeconds:8, resultSeconds:4, standingsSeconds:6, reveal:'after_game' },
  market: { rulesSeconds:3, negotiationSeconds:10, votingSeconds:12, resultSeconds:4, summarySeconds:4,
    standingsSeconds:6, awardSeconds:3, rewardSeconds:12 },
  dictator: { rulesSeconds:3, roleSeconds:3, negotiationSeconds:20, votingSeconds:12, discardSeconds:12, enactSeconds:12,
    resultSeconds:4, lawSeconds:4, finalTalkSeconds:3, finalVoteSeconds:12, winnerSeconds:2,
    identitySeconds:2, revealRolesSeconds:2, historySeconds:2, abilitiesSeconds:2, scoringSeconds:2, standingsSeconds:6 },
  race: { rulesSeconds:3, votingSeconds:12, resultSeconds:4, positionsSeconds:2, victorySeconds:2, highlightsSeconds:2, standingsSeconds:6 },
  mutiny: { rulesSeconds:3, expeditionSeconds:12, recruitSeconds:12, crewsSeconds:2, mutinySeconds:12, resultSeconds:4, standingsSeconds:6 },
} as const

export async function playAudit(f: Fixture) {
  const size = f.ids.length
  const players = f.ids.map((_, i) => i)
  const zeros = () => players.map(() => 0)
  const totals = zeros()
  const stages: { module: GameModule; rounds: number; seconds: number; points: number[] }[] = []
  let gameId = ''
  const id = (actor: number) => f.ids[actor]
  function index(participant: string) {
    const actor = f.ids.indexOf(participant)
    if (actor < 0) throw new Error('Nieznany uczestnik w projekcji audytu')
    return actor
  }
  async function wait(condition: (game: GameSnapshot) => boolean, label: string) {
    let snapshot: EngineSnapshot
    await expect.poll(async () => {
      snapshot = await f.read('tv')
      return snapshot.game && condition(snapshot.game) ? 'gotowe' : `${snapshot.game?.phase ?? 'lobby'} / ${snapshot.game?.round?.number ?? '-'}`
    }, { timeout:60_000, intervals:f.localClock ? [10] : [350, 600], message:label }).toBe('gotowe')
    return snapshot!.game!
  }
  const phase = (name: Phase, round?: number) => wait((game) =>
    game.phase === name && (round === undefined || game.round?.number === round), `${name} ${round ?? ''}`)
  const nomination = (round: number) => wait((game) =>
    game.round?.number === round && ['negotiation','dict_nominate'].includes(game.phase), `nominacja ${round}`)
  async function prepare(module: GameModule) {
    await f.command('prepare', { module, mode:'automatic' })
    const prepared=(await f.read()).game!
    const { config }=prepared
    gameId=prepared.id
    const times = f.scenario==='awarie' && module==='market'
      ? { ...phaseTimes.market, negotiationSeconds:4 }
      : phaseTimes[module]
    await f.command('configure', { ...config, ...times })
    await f.command('begin_game')
    await f.afterBegin(module)
  }
  function checkRows(rows: readonly Row[], scores: readonly number[], market = false, recipient: number | null = null) {
    const expected = ranked(scores, market, recipient)
    expect(rows).toHaveLength(size)
    expect(new Set(rows.map(({ id }) => id)).size).toBe(size)
    for (const { id, ...row } of rows) expect(row).toEqual(expected[index(id)])
    return expected
  }
  async function finish(module: GameModule, scores: number[], rounds: number, started: number, marketReward: number | null = null) {
    let active: GameSnapshot | null = null
    await expect.poll(async () => {
      active=(await f.read('tv')).game
      return active?.phase==='completed'||active===null
    },{timeout:60_000,intervals:f.localClock ? [10] : undefined,message:`rozliczenie ${module}`}).toBe(true)
    const complete = active ?? await f.readHistory(gameId)
    if (module === 'minority') {
      const history = await f.readHistory(gameId)
      expect(history.rounds).toHaveLength(rounds)
      expect(history.rounds.every(round => round.ballots === null)).toBe(true)
      expect(complete.rounds).toEqual(history.rounds)
    }
    const rows = module === 'dictator' ? complete.dictator!.scores!
      : module === 'market' ? complete.market!.positions!
      : module === 'race' ? complete.race!.roster.map((p) => ({ id:p.id, score:p.totalUnits!, place:p.place!, units:p.rankingUnits }))
      : module === 'mutiny' ? complete.mutiny!.standings!.map((p) => ({ id:p.id, score:p.scoreUnits, place:p.place, units:p.rankingUnits }))
      : complete.standings!.map(({ id, score, place, units }) => ({ id, score, place, units }))
    const expected = checkRows(rows.map(({ id, score, place, units }) => ({ id, score, place, units })), scores, module === 'market', marketReward)
    const points = expected.map(({ units }) => units)
    sumInto(totals, points)
    const state = await readAuditLobby(role => f.read(role), f.observe)
    expect(state.ranking).toHaveLength(size)
    expect(state.history?.map(({ key }) => key)).toEqual([...stages.map((entry) => entry.module), module])
    for (const row of state.ranking) expect(row.units).toBe(totals[index(row.id)])
    stages.push({ module, rounds, seconds:Math.round((Date.now() - started)/1000), points })
    f.observe(`${module}: rozliczenie i ranking zgodne z niezależnym przeliczeniem`)
    await f.afterStage?.(module)
  }

  async function playMinority() {
    const started = Date.now()
    const resumed=f.resumeMinority?(await f.read()).game:null
    if(resumed){
      expect(resumed.key).toBe('minority')
      expect(f.scenario).toBe('skrajny')
      gameId=resumed.id
      f.observe('Wznowiono od rundy '+resumed.round?.number)
    }else await prepare('minority')
    const scores = zeros()
    for (let round=1; round<=5; round++) {
      const historical=resumed?.rounds.some(r=>r.number===round)
      const current = historical ? resumed! : await phase('voting', round)
      const votes = players.map((actor) => f.scenario === 'skrajny'
        ? round === 1 ? 0 : round === 2 ? actor % 2 : round === 3 && actor === 0 ? null : actor === size - 1 ? 2 : actor % 2
        : (actor + round + Number(actor % 3 === 0)) % 3)
      const cast = (actor: number, color = votes[actor], error?: string) => f.request(actor, 'game25_minority_vote', {
        ...f.target, p_game:current.id, p_round:current.round!.id, p_color:COLORS[color!],
      }, error)
      if(historical){
        f.observe('Sprawdzenie zakończonej rundy '+round)
      }else if(resumed?.round?.number===round){
        for(const actor of players){
          if(votes[actor]!==null && !(await f.read(actor)).game?.yourVoted)await cast(actor)
        }
        if(votes.includes(null))await f.command('skip_phase',{reason:'Jeden brakujący głos w teście'})
      }else if (round === 1 && f.scenario === 'awarie') {
        await Promise.all(players.slice(1).map((actor) => cast(actor)))
        await f.minorityFault(current, () => cast(0))
      } else {
        if (round === 2 && f.scenario === 'skrajny') {
          await cast(0)
          await cast(0)
          await cast(0, 2, 'already_voted')
          f.observe('Mniejszość: zapis głosu odporny na ponowienie i próbę zmiany')
        }
        await Promise.all(players.filter((actor) => votes[actor] !== null && !(round === 2 && f.scenario === 'skrajny' && actor === 0))
          .map((actor) => cast(actor)))
        if (votes.includes(null)) {
          await f.command('skip_phase', { reason:'Audyt: jeden gracz nie zatwierdził decyzji' })
          f.observe('Mniejszość: awaryjne zamknięcie z uzasadnieniem i jednym brakującym głosem')
        }
      }
      const outcome = minority(votes)
      const verified = await wait((snapshot)=>snapshot.rounds.some(({number})=>number===round),`wynik rundy Mniejszości ${round}`)
      const resolved = verified.rounds.find(({number})=>number===round)!
      expect(resolved.result).toEqual({ counts:Object.fromEntries(COLORS.map((color,i)=>[color,outcome.counts[i]])),
        validVotes:votes.filter((vote)=>vote!==null).length, winner:outcome.winner===null?null:COLORS[outcome.winner],
        pointsPerWinner:outcome.points })
      expect(resolved.ballots).toBeNull()
      sumInto(scores,outcome.scores)
    }
    await finish('minority',scores,5,started)
  }

  async function playMarket() {
    const started = Date.now()
    await prepare('market')
    const scores = zeros()
    const decision = (actor: number, g: GameSnapshot, action: string, options: object, error?: string) => f.request(actor, 'game25_market_decide', {
      ...f.target, p_game:g.id, p_round:action==='reward'?null:g.round!.id, p_action:action, p_options:options,
    }, error)
    for (let round=1; round<=5; round++) {
      const negotiating = await phase('negotiation',round)
      if (round === 1 && f.scenario!=='awarie') {
        const fruits = negotiating.market!.roster.find((seller)=>seller.id===id(1))!.fruits
        const target = FRUITS.find((fruit)=>!fruits.includes(fruit))!
        const change = { from:fruits[0], to:target }
        await decision(1,negotiating,'change',change)
        if (f.scenario==='skrajny') {
          await decision(1,negotiating,'change',{ from:target,to:fruits[0] },'ability_used')
          f.observe('Targ: druga zdolność tej samej osoby odrzucona')
        }
      }
      const current = await phase('voting',round)
      const margins: Record<Fruit, Offer[]> = { apple:[],banana:[],strawberry:[],grape:[],watermelon:[],pineapple:[] }
      const proposals = players.map((actor) => {
        const { fruits } = current.market!.roster.find((seller)=>seller.id===id(actor))!
        const prices = Object.fromEntries(fruits.map((fruit,j)=>{
          const value = f.scenario==='skrajny' && round===1 ? 0 : actor===0 ? 39+round :
            f.scenario==='skrajny' && round===2 ? 50 : 46+(actor+j+round)%5
          margins[fruit].push({ actor,price:value })
          return [fruit,value]
        }))
        return { prices, secret:round===1 && actor===2 ? FRUITS.find((fruit)=>!fruits.includes(fruit))! : null }
      })
      if (round===1 && f.scenario==='skrajny') {
        const invalid = Object.fromEntries(Object.keys(proposals[0].prices).map((fruit)=>[fruit,51]))
        await decision(0,current,'prices',{prices:invalid,secret:null},'invalid_prices')
      }
      const deliveries=await Promise.allSettled(proposals.map((proposal,actor)=>decision(actor,current,'prices',proposal)))
      for (const [actor, delivery] of deliveries.entries()) {
        if (delivery.status==='fulfilled') continue
        const transient = /(?:57014|transport|HTTP 50[234])/.test(String(delivery.reason))
        if (!transient && !String(delivery.reason).includes('invalid_phase')) throw delivery.reason
        const ownState=(await f.read(actor)).game
        if (ownState?.id===current.id && ownState.round?.id===current.round!.id && ownState.yourVoted) {
          f.observe('Targ: odczyt potwierdził przyjęcie decyzji po przerwanej odpowiedzi')
          continue
        }
        const publicState=(await f.read('tv')).game
        if (publicState?.id===current.id && publicState.market!.rounds.some(({number})=>number===round)) {
          f.observe('Targ: po przerwanej odpowiedzi odnaleziono rozliczenie kompletnej rundy')
          continue
        }
        if (!transient || ownState?.id!==current.id || ownState.phase!=='voting' || ownState.round?.id!==current.round!.id) {
          throw delivery.reason
        }
        await decision(actor,current,'prices',proposals[actor])
        f.observe('Targ: ponowiono tę samą ofertę po anulowaniu lub przerwie transportu')
      }
      const revealed = await wait((snapshot)=>snapshot.market!.rounds.some(({number})=>number===round),`wynik rundy Targu ${round}`)
      if (round===1) expect(revealed.market?.rounds.find(({number})=>number===1)?.markets.find(({fruit})=>fruit===proposals[2].secret))
        .toEqual({fruit:proposals[2].secret,secret:true})
      sumInto(scores,marketRound(Object.values(margins),size))
    }
    await phase('market_summary')
    const awards = new Map<number,number | null>()
    const winners = players.filter((actor)=>scores[actor]===Math.max(...scores))
    if (winners.length<size) {
      const reward = await phase('reward')
      const last = scores.indexOf(Math.min(...scores))
      await Promise.all(winners.map((actor)=>{
        const choice = f.scenario==='awarie' ? null : last
        awards.set(actor,choice)
        return decision(actor,reward,'reward',{recipient:choice===null?null:id(choice)})
      }))
    }
    await finish('market',scores,5,started,rewardRecipient(scores,awards))
  }

  async function playDictator() {
    const started = Date.now()
    const before = (await f.read()).ranking
    await prepare('dictator')
    const initial = await nomination(1)
    const roles = await Promise.all(players.map(async (actor)=>(await f.read(actor)).game!.dictator!.own!.role))
    expect(initial.dictator!.roster.map(({id})=>before.find((entry)=>entry.id===id)!.place))
      .toEqual(before.map(({place})=>place).sort((a,b)=>a-b))
    expect(initial.dictator).toMatchObject({ own:null,roles:null,history:null,abilities:null })
    const select = (actor: number, g: GameSnapshot, action: string, value: string, error?: string, request = randomUUID()) =>
      f.request(actor,'game25_dictator_decide',{ ...f.target,p_game:g.id,p_turn:g.dictator!.turn,p_phase:g.phase,
        p_action:action,p_value:value,p_request:request },error)
    const votes: (number | null)[] = players.map(()=>null)
    let applied: Attack[] = []
    let laws: Law[] = []
    if(f.phones && f.scenario==='awarie'){
      const detective=roles.indexOf('detective')
      await select(detective,initial,'ability',id(roles.indexOf('dictator')))
      expect((await f.read(detective)).game!.dictator!.own!.actions[0].result).toBe('democrat')
      expect((await f.read('tv')).game!.dictator!.abilities).toBeNull()
      f.observe('Śledztwo: maskowanie Dyktatora i tajność wyniku na TV')
    }
    for (let round=1; round<=9; round++) {
      let lawPhase: GameSnapshot | null = null
      for (let attempt=0;attempt<2;attempt++) {
        let talking = await nomination(round)
        const leader = index(talking.dictator!.leader!)
        let convictedByTest = -1
        if (round===1 && attempt===0 && f.scenario==='skrajny') {
          const politician = roles.indexOf('politician')
          const target = roles.indexOf('maverick')
          convictedByTest = target
          const agent = roles.indexOf('agent')
          const doctor = roles.indexOf('doctor')
          await select(doctor,talking,'ability',id(doctor))
          await select(politician,talking,'ability',id(target))
          await select(agent,talking,'ability',id(doctor))
          applied = [{actor:politician,target,round,blocked:false},{actor:agent,target:doctor,round,blocked:true}]
          expect((await f.read('tv')).game!.dictator).toMatchObject({own:null,roles:null,abilities:null})
          f.observe('Dyktator: chroniony atak, skuteczny atak i tajność czynności')
        }
        let own = (await f.read(leader)).game!.dictator!.own!
        if (convictedByTest !== -1 && own.candidates.includes(id(convictedByTest))) {
          await select(leader,talking,'nominate',id(convictedByTest),'nomination_rejected')
          talking=await nomination(round)
          own=(await f.read(leader)).game!.dictator!.own!
          f.observe('Dyktator: niedozwolona nominacja ujawniła skazanie i pozostawiła próbę otwartą')
        }
        const deputy = index(own.candidates.find((candidate)=>convictedByTest===-1 || candidate!==id(convictedByTest))!)
        await select(leader,talking,'nominate',id(deputy))
        const voting = await phase('dict_vote',round)
        expect(voting.round?.eligible).toBe(size-2)
        const no = f.scenario === 'skrajny' && round===1 || f.scenario === 'zwykły' && round===2 && attempt===0
        const voters = players.filter(actor => actor !== leader && actor !== deputy)
        if (f.dictatorProbe && round === 2) await f.dictatorProbe(voting, voters, !no)
        else await Promise.all(voters.map(actor => select(actor,voting,'vote',no?'no':'yes')))
        const government = (snapshot: GameSnapshot) => snapshot.dictator!.publicHistory?.find(({number})=>number===round)
          ?.attempts.find((entry)=>entry.leader===id(leader) && entry.deputy===id(deputy) && entry.approved!==null)
        const result = await wait((snapshot)=>Boolean(government(snapshot)),`wynik głosowania rządu ${round}/${attempt+1}`)
        expect(government(result)).toMatchObject({ approved:!no,yes:no?0:size-2,no:no?size-2:0 })
        if (f.dictatorProbe && round === 2 && attempt === 1) return
        if (no && attempt===0) continue
        if (!no) {
          const discard = await phase('dict_discard',round)
          const hand = (await f.read(leader)).game!.dictator!.own!.hand
          const preferred = f.scenario==='skrajny'?'fascist':roles[leader]==='dictator'?'fascist':'democrat'
          const chosen = hand.find(({law})=>law!==preferred) ?? hand[0]
          await select(leader,discard,'discard',String(chosen.index))
          const enact = await phase('dict_enact',round)
          const remaining = (await f.read(deputy)).game!.dictator!.own!.hand
          const discarded = remaining.find(({law})=>law!==preferred) ?? remaining[0]
          const expected = remaining.find(({index})=>index!==discarded.index)!.law
          await select(deputy,enact,'discard_deputy',String(discarded.index))
          lawPhase = await wait((snapshot)=>snapshot.dictator!.laws.some(({number})=>number===round),`ustawa ${round}`)
          expect(lawPhase.dictator!.laws.find(({number})=>number===round)?.law).toBe(expected)
        } else {
          lawPhase = await wait((snapshot)=>snapshot.dictator!.laws.some(({number})=>number===round),`losowa ustawa ${round}`)
          expect(lawPhase.dictator!.laws.find(({number})=>number===round)?.random).toBe(true)
        }
        break
      }
      laws = lawPhase!.dictator!.laws.map(({law})=>law)
      if (['democrat','fascist'].some((law)=>laws.filter((entry)=>entry===law).length===5)) break
    }
    let winner: Law = 'democrat'
    if (laws.filter((law)=>law==='fascist').length===5) {
      const choosing=await phase('dict_final_vote')
      await Promise.all(players.map((actor)=>{
        votes[actor] = f.scenario==='skrajny' ? actor%2 : roles.indexOf('dictator')
        return select(actor,choosing,'identify',id(votes[actor]!))
      }))
      winner=finalDictatorWinner(roles,votes)
    }
    const summary=await phase('dict_summary')
    expect(summary.dictator!.winner).toBe(winner)
    expect(summary.timerEnd).toBeNull()
    const scores=dictatorScores(roles as DictatorRole[],winner,applied)
    await f.command('finish_dictator_summary')
    await finish('dictator',scores,laws.length,started)
  }

  async function playRace() {
    const started=Date.now()
    if(!f.resumeRace)await prepare('race')
    const positions=zeros()
    if(f.resumeRace){
      const state=await f.read()
      expect(state.game).toMatchObject({key:'race',phase:'voting',round:{number:2,submitted:0}})
      gameId=state.game!.id
      moveRace(positions,players.map(actor=>({card:1 as const,target:actor,direction:(actor+1)%2===0?1:-1})))
      for(const row of state.game!.race!.roster)expect(row.position).toBe(positions[index(row.id)])
      await restoreScores(state)
      f.observe('Wznowiono od drugiej rundy Wyścigu, pozycje i ranking z historii zgodne')
    }
    for(let round=1;round<=6;round++) {
      if(f.resumeRace && round===1)continue
      const g=await phase('voting',round)
      expect(g.race!.roster.every(({ally})=>ally===null)).toBe(true)
      const card=round as Move['card']
      const moves: Move[]=players.map((actor)=>({card,target:round<=3?actor:f.scenario==='skrajny'?(actor===0?1:0):(actor+1)%size,
        direction:(f.scenario==='skrajny' && round>=4 || (actor+round)%2===0)?1:-1}))
      await Promise.all(moves.map((move,actor)=>{
        const args={ ...f.target,p_game:g.id,p_round:g.round!.id,p_request:randomUUID(),
          p_card:move.card,p_direction:move.direction,p_target:id(move.target) }
        const send=()=>f.request(actor,'game25_race_move',args)
        return round===1 && actor===1 && f.scenario!=='zwykły' && !f.phones ? Promise.all([send(),send()]) : send()
      }))
      const result=await wait((snapshot)=>snapshot.phase==='revealed' && snapshot.round?.number===round ||
        (snapshot.round?.number??0)>round || snapshot.phase.startsWith('race_'),`wynik ruchu ${round}`)
      moveRace(positions,moves)
      for (const row of result.race!.roster) expect(row.position).toBe(positions[index(row.id)])
    }
    const end=await phase('race_summary')
    expect(end.race?.history).toHaveLength(6*size)
    const allies=zeros()
    for (const p of end.race!.roster) allies[index(p.id)]=index(p.ally!)
    expect(new Set(allies).size).toBe(size)
    expect(allies.every((ally,i)=>ally!==i && allies[ally]!==i)).toBe(true)
    await f.command('finish_race_summary')
    await finish('race',raceScores(positions,allies),6,started)
  }

  async function restoreScores(state:EngineSnapshot){
    for(const {key:module,id:past} of state.history!){
      const history=await f.readHistory(past)
      const entries=history.race?.roster.map(p=>({id:p.id,units:p.rankingUnits}))??history.standings??history.market?.positions??history.dictator?.scores
      const points=zeros()
      for(const row of entries!)points[index(row.id)]=row.units!
      sumInto(totals,points)
      stages.push({module,points,seconds:0,rounds:history.round?.number??history.rounds.length})
    }
    for(const row of state.ranking)expect(row.units).toBe(totals[index(row.id)])
  }
  async function playMutiny() {
    const started=Date.now()
    if(f.resumeMutiny){
      const state=await f.read()
      expect(state.game).toMatchObject({key:'mutiny',phase:'mutiny_vote',round:{number:1,submitted:0}})
      gameId=state.game!.id
      await restoreScores(state)
    }else await prepare('mutiny')
    const scores=zeros()
    const shares: number[][]=[]
    const cards=players.map(()=>2)
    const act=(actor:number,game:GameSnapshot,kind:string,value:string)=>f.request(actor,'game25_mutiny_decide',{
      ...f.target,p_game:game.id,p_round:game.round!.id,p_request:randomUUID(),p_kind:kind,p_value:value,
    })
    for(let round=1;round<=5;round++) {
      const restored=f.resumeMutiny && round===1
      const start=await phase(restored?'mutiny_vote':'mutiny_expedition',round)
      const captains=start.mutiny!.ships.map(({captain})=>index(captain))
      const options: Expedition[]=captains.map((_,j)=>f.scenario==='skrajny' && round===2?'cursed':
        round%2===0 && j===0?'treasure':'safe')
      if(!restored)await Promise.all(captains.map((actor,j)=>act(actor,start,'expedition',options[j])))
      const recruit=restored?start:await phase('mutiny_recruit',round)
      if(!restored)expect(recruit.mutiny!.ships.every(({crew})=>crew===null)).toBe(true)
      const crew=captains.map((captain)=>[captain])
      await Promise.all(players.filter((actor)=>!captains.includes(actor)).map((actor,j)=>{
        const ship=f.scenario==='skrajny' && round===1?0:j%3
        crew[ship].push(actor)
        if(!restored)return act(actor,recruit,'recruit',id(captains[ship]))
      }))
      const assembled=await wait((g)=>g.round?.number===round && ['mutiny_vote','revealed'].includes(g.phase),'zebrano załogi')
      const choices=crew.map((members,j)=>assembled.mutiny!.ships[j].sailed
        ? members.slice(1).filter((actor)=>cards[actor]>0 && (f.scenario==='skrajny' && round===1 || (actor+round)%4===0)) : [])
      if (assembled.phase==='mutiny_vote') {
        expect(assembled.mutiny!.ships.flatMap(({crew})=>crew??[]).every(({decision,units})=>decision===null&&units===null)).toBe(true)
        await Promise.all(crew.flatMap((members,j)=>assembled.mutiny!.ships[j].sailed
          ? members.slice(1).filter((actor)=>cards[actor]>0).map((actor)=>act(actor,assembled,'vote',choices[j].includes(actor)?'mutiny':'loyal')) : []))
      }
      const roundShares=zeros()
      for (const [j,members] of crew.entries()) {
        for (const actor of members) {
          const rebel=choices[j].includes(actor)
          if(rebel) cards[actor]--
          const units=mutinyShare(options[j],members.length,choices[j].length,rebel)
          roundShares[actor]=units
          scores[actor]+=units
        }
      }
      shares.push(roundShares)
    }
    const summary=await phase('mutiny_summary')
    expect(summary.mutiny!.history).toHaveLength(5)
    for (const round of summary.mutiny!.history) for (const ship of round.ships) {
      for (const sailor of ship.crew!) expect(sailor.units).toBe(shares[round.number-1][index(sailor.id)])
    }
    await f.command('finish_mutiny_summary')
    await finish('mutiny',scores,5,started)
  }

  if (f.dictatorProbe) {
    if (f.marketBeforeProbe) await playMarket()
    await playDictator()
    return { stages, totals }
  }
  if(!f.resumeRace && !f.resumeMutiny){
    await playMinority()
    await playMarket()
    await playDictator()
  }
  if(!f.resumeMutiny)await playRace()
  await playMutiny()
  return { stages, totals }
}
