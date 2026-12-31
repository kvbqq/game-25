import { FRUITS } from '../../src/domain/market.ts'
import { expeditions } from '../../src/domain/mutiny.ts'
import { RACE_CARDS, cardDistance } from '../../src/domain/race.ts'
import type { DictatorRole, Law } from '../../src/domain/dictator.ts'
import type { GameModule } from '../../src/domain/engine.ts'
import type { Expedition } from '../../src/domain/mutiny.ts'
import { dictatorScores, faction, finalDictatorWinner, marketRound, minority, moveRace, mutinyShare,
  players, raceScores, ranked, ranking, rewardRecipient, sumInto, zeros } from './rules.ts'
import type { Attack, Move, Offer } from './rules.ts'

export const games = ['minority','market','dictator','race','mutiny'] as const
export const profiles = ['analityczny','współpracujący','oportunista','ryzykant','ostrożny','nieprzewidywalny','rankingowy'] as const
const analytical = 0, cooperative = 1, opportunist = 2, risky = 3, cautious = 4, wildcard = 5, competitive = 6
const colors = [0,1,2]
const fruits = FRUITS.map((_,index)=>index)
const expeditionCodes = Object.keys(expeditions) as Expedition[]
const rolePool: DictatorRole[] = ['democrat','democrat','democrat','democrat','democrat','democrat',
  'detective','doctor','politician','politician','fascist','dictator','agent','maverick']
type Random = () => number

export function randomFrom(seed: number): Random {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ state >>> 15, state | 1)
    value ^= value + Math.imul(value ^ value >>> 7, value | 61)
    return ((value ^ value >>> 14) >>> 0) / 4294967296
  }
}

function shuffle<T>(values: readonly T[], random: Random): T[] {
  const shuffled = [...values]
  for (let n=shuffled.length-1;n>0;n--) {
    const other=Math.floor(random()*(n+1))
    ;[shuffled[n],shuffled[other]]=[shuffled[other],shuffled[n]]
  }
  return shuffled
}

function best<T>(items: readonly T[], score: (item:T)=>number) {
  let chosen=items[0]
  let high=-Infinity
  for (const item of items) {
    const value=score(item)
    if(value>high){ high=value; chosen=item }
  }
  return chosen
}

export interface ModelOptions {
  alliances: boolean
  omit?: GameModule
  noReward?: boolean
  randomLeaders?: boolean
}

type Stage = { scores: number[]; recipient?: number | null }
interface Luck {
  fruitPair: string[]
  fruitCapacity: number[]
  role: DictatorRole[]
  seats: number[]
  leaderships: number[]
  allies: number[]
  captains: number[]
}

export function tournament(seed: number, options: ModelOptions) {
  const random = randomFrom(seed)
  const streams = games.map(()=>Math.floor(random()*2**32))
  const profile=shuffle(players.map((actor)=>actor%7),random)
  const groups=shuffle(players,random)
  const team=players.map((actor)=>Math.floor(groups.indexOf(actor)/3))
  const trust: number[][]=players.map((actor)=>players.map((partner)=>options.alliances && team[actor]===team[partner] && actor!==partner ? .65 : 0))
  const total=zeros()
  const history: {game:GameModule; units:number[]; cumulative:number[]}[]=[]
  const luck: Luck={fruitPair:[],fruitCapacity:[],role:[],seats:[],leaderships:zeros(),allies:[],captains:zeros()}
  const events={deals:0,defections:0,helps:0,blocks:0,mutinies:0,loyalShips:0,stranded:0,randomLaws:0,
    governmentRejections:0,awardBoost:0,award:null as number|null}

  const places=()=>ranking(total)
  const other=(id:number)=>players.filter((actor)=>actor!==id)
  const partner=(id:number,rng:Random)=>best(other(id),(actor)=>trust[id][actor]+rng()*.3)
  function remember(a:number,b:number,delta:number) {
    if (a===b) return
    trust[a][b]=Math.min(1,Math.max(-1,trust[a][b]+delta))
  }
  function alignment(actor:number,target:number,rank:readonly number[]) {
    if(profile[actor]!==competitive && profile[actor]!==opportunist) return 0
    return rank[target]===1 && rank[actor]>1 ? -.62
      : rank[target]>=11 && rank[actor]<rank[target] ? .32 : 0
  }
  function recordTarget(actor:number,target:number,rank:readonly number[],help:boolean) {
    if (target===actor) return
    if (help && rank[target]>=11) events.helps++
    if (!help && rank[target]===1 && rank[actor]>1) events.blocks++
  }

  function playMinority(rng:Random): Stage {
    const scores=zeros()
    let trend=[5,5,4]
    let last=players.map(()=>-1)
    const previous=places()
    for(let n=0;n<5;n++){
      const announced=players.map((actor)=>profile[actor]===cautious&&last[actor]>=0?last[actor]:
        Math.floor(rng()*3))
      const publicClaims=colors.map((color)=>announced.filter((choice)=>choice===color).length)
      const agreed=players.map((actor)=>partner(actor,rng))
      const votes=players.map((actor)=>{
        const style=profile[actor], friend=agreed[actor]
        const trustPartner=trust[actor][friend]>.12
        if(style===wildcard || style===risky && rng()<.33) return Math.floor(rng()*3)
        if(style===cooperative && trustPartner){
          events.deals++
          return announced[friend]
        }
        return best(colors,(color)=>{
          const estimated=publicClaims[color]*.63+trend[color]*.37
          const quiet=5-estimated-Number(estimated<1.6)*2
          const switchColor=style===cautious?Number(color===last[actor])*.8:0
          const align=style===competitive?players.reduce((sum,target)=>sum+
            (announced[target]===color?alignment(actor,target,previous):0),0)*.62:0
          return quiet+switchColor+align+rng()*(style===analytical?1.8:3.0)+Number(color===announced[actor])*.22
        })
      })
      const result=minority(votes)
      sumInto(scores,result.scores)
      trend=result.counts
      last=votes
    }
    return {scores}
  }

  function playMarket(rng:Random): Stage {
    const scores=zeros()
    const prior=places()
    const ability=players.map(()=>true)
    const shuffledFruits=shuffle(fruits,rng)
    const pairs=fruits.flatMap((first)=>fruits.filter((second)=>second>first).map((second)=>[first,second]))
      .filter(([a,b])=>![shuffledFruits[0],shuffledFruits[1]].every((fruit)=>fruit===a||fruit===b))
    const holdings=shuffle(pairs,rng)
    const capacity = (fruit:number)=>holdings.filter((pair)=>pair.includes(fruit)).length
    luck.fruitPair=holdings.map(([a,b])=>`${FRUITS[a]}+${FRUITS[b]}`)
    luck.fruitCapacity=holdings.map((pair)=>pair.reduce((n,fruit)=>n+capacity(fruit),0))
    const reference=fruits.map(()=>37)
    for(let n=0;n<5;n++){
      const allies=players.map((actor)=>partner(actor,rng))
      for (const actor of shuffle(players,rng)) {
        const style=profile[actor]
        if (!ability[actor] || rng()>(style===analytical||style===competitive?.19:.075)) continue
        const [from]=[...holdings[actor]].sort((a,b)=>capacity(b)-capacity(a))
        const to=best(fruits.filter((fruit)=>!holdings[actor].includes(fruit)),(fruit)=>
          reference[fruit]/12-capacity(fruit)*.42+Number(holdings[allies[actor]].includes(fruit))*.55+rng()*.30)
        if (capacity(from)-capacity(to)<1 && reference[to]-reference[from]<7) continue
        holdings[actor]=holdings[actor].map((fruit)=>fruit===from?to:fruit)
        ability[actor]=false
      }
      const offers:Offer[][]=fruits.map(()=>[])
      const secrets=new Set<number>()
      for(const actor of players){
        const style=profile[actor], friend=allies[actor]
        if(ability[actor] && rng()<(style===opportunist?.26:.085)) {
          const target=best(fruits,(fruit)=>Number(holdings[actor].includes(fruit))*1.1 + rng()*2)
          secrets.add(target)
          ability[actor]=false
        }
        for(const fruit of holdings[actor]){
          const sellers=players.filter((id)=>holdings[id].includes(fruit))
          const cartel=sellers.filter((id)=>id!==actor && trust[actor][id]>.23)
          const deal=cartel.length>0 || style===cooperative && rng()<.30
          const strategy=[-3,3,-7,-13,1,0,-6][style]
          const lead=sellers.find((id)=>prior[id]===1 && prior[actor]>1)
          let price=style===wildcard ? Math.floor(rng()*51) : reference[fruit]+strategy+(rng()-.5)*(style===risky?23:9)
          if(deal) {
            events.deals++
            const agreed=Math.min(50,reference[fruit]+7)
            const betray=style===opportunist||style===risky&&rng()<.34||style===competitive&&lead!==undefined
            price=betray?agreed-1-Math.floor(rng()*3):agreed
            if(betray) events.defections++
          }
          if (lead!==undefined && style===competitive) { price-=3; recordTarget(actor,lead,prior,false) }
          if (sellers.length===1 && style!==wildcard) price=50
          if (style===cooperative && cartel.includes(friend)) price=Math.min(50,reference[fruit]+7)
          offers[fruit].push({actor,price:Math.min(50,Math.max(0,Math.round(price)))})
        }
      }
      sumInto(scores,marketRound(offers))
      for (const [fruit,sellers] of offers.entries()) {
        if(!sellers.length||secrets.has(fruit)) continue
        const clearing=Math.min(...sellers.map(({price})=>price!))
        for (const a of sellers) for(const b of sellers) {
          if(options.alliances&&trust[a.actor][b.actor]>.10) {
            if (a.price===b.price) remember(a.actor,b.actor,.12)
            else if (b.price! < a.price! - 1) remember(a.actor,b.actor,-.16)
          }
        }
        reference[fruit]=Math.max(3,Math.round(reference[fruit]*.61+clearing*.39))
      }
    }
    const winners=players.filter((actor)=>scores[actor]===Math.max(...scores))
    const choices=new Map<number,number|null>()
    for (const winner of winners) {
      const eligible=players.filter((actor)=>!winners.includes(actor))
      if (!eligible.length||options.noReward||rng()<.16) { choices.set(winner,null); continue }
      const recipient=best(eligible,(id)=>trust[winner][id]*1.3+alignment(winner,id,prior)+prior[id]*.042+rng()*.74)
      choices.set(winner,recipient)
    }
    const recipient=rewardRecipient(scores,choices)
    events.award=recipient
    if(recipient!==null) {
      events.awardBoost=3_603_600-ranked(scores,true)[recipient].units
      if(options.alliances) remember(recipient,winners[0],.33)
      recordTarget(winners[0],recipient,prior,true)
    }
    return {scores,recipient}
  }

  function playDictator(rng:Random): Stage {
    const prior=places()
    const roles=shuffle(rolePool,rng)
    const order=shuffle(players,rng)
    if(!options.randomLeaders) order.sort((a,b)=>prior[a]-prior[b])
    luck.role=roles
    luck.seats=players.map((actor)=>order.indexOf(actor)+1)
    const deck=shuffle<Law>([...Array<Law>(10).fill('democrat'),...Array<Law>(20).fill('fascist')],rng)
    const convicted=new Set<number>(), policeUsed=new Set<number>(), policeTargets=new Set<number>(), agentTargets=new Set<number>()
    const attacks:Attack[]=[]
    const detective=roles.indexOf('detective'), medic=roles.indexOf('doctor'), agent=roles.indexOf('agent')
    const observed=players.map(()=>false)
    const distrust=zeros()
    const laws:Law[]=[]
    let previous: number[]=[]
    let seat=-1
    let handAt=0
    function evidence(actor:number,target:number) {
      const secretFaction = roles[actor]==='politician'||roles[actor]==='fascist'
      const known=secretFaction && faction(roles[target])==='fascist'
        || actor===detective && observed[target] && ['politician','fascist'].includes(roles[target])
      return distrust[target]+Number(known)*1.6
    }
    function nextLeader(){
      do { seat=(seat+1)%14 } while (convicted.has(order[seat]))
      luck.leaderships[order[seat]]++
      return order[seat]
    }
    function attack(actor:number,target:number,round:number,shield:number) {
      const blocked=target===shield
      attacks.push({actor,target,round,blocked})
      if(!blocked&&roles[actor]==='politician') convicted.add(target)
    }
    for(let round=1;round<=9;round++){
      const investigate=best(other(detective).filter((actor)=>!observed[actor]),(actor)=>distrust[actor]+rng()*2)
      observed[investigate]=true
      const shield=best(players,(actor)=>trust[medic][actor]+Number(actor===medic)*.18+
        Number(actor===order[(seat+1)%14])*.24+rng()*.7)
      for(const actor of shuffle(players.filter((id)=>roles[id]==='politician'),rng)){
        if(policeUsed.has(actor) || rng() > .24+round*.055) continue
        const target=best(other(actor).filter((id)=>!policeTargets.has(id)&&faction(roles[id])!=='fascist'),
          (id)=>1/prior[id] -trust[actor][id]*.47+rng()*.86)
        policeUsed.add(actor); policeTargets.add(target)
        attack(actor,target,round,shield)
        recordTarget(actor,target,prior,false)
      }
      if(rng()<.20+round*.047+Number(profile[agent]===risky)*.16){
        const target=best(other(agent).filter((id)=>!agentTargets.has(id)),(id)=>
          evidence(agent,id)-trust[agent][id]*.20+rng()*1.7)
        agentTargets.add(target)
        attack(agent,target,round,shield)
      }
      let law:Law='fascist'
      for(let attempt=0;attempt<2;attempt++){
        const leader=nextLeader()
        const red=faction(roles[leader])==='fascist'
        const eligible=other(leader).filter((candidate)=>!previous.includes(candidate) && !convicted.has(candidate))
        const deputy=best(eligible,(actor)=>trust[leader][actor]*.85+alignment(leader,actor,prior)+
          (red?1:-1)*evidence(leader,actor)*.38+rng()*1.15)
        let yes=0
        for(const actor of players) {
          if(actor===leader||actor===deputy) continue
          const redVote=faction(roles[actor])==='fascist'
          const appraisal=trust[actor][leader]+trust[actor][deputy]+alignment(actor,leader,prior)+alignment(actor,deputy,prior)
          const sign=redVote?1:-1
          const approve=.65+appraisal*.17+sign*(evidence(actor,leader)+evidence(actor,deputy))*.075
          if(rng()<(profile[actor]===wildcard?.5:approve)) yes++
        }
        if(yes<6){
          events.governmentRejections++
          if(attempt===1){ law=deck[handAt++]; previous=[]; events.randomLaws++ }
          continue
        }
        const hand=deck.slice(handAt,handAt+3)
        handAt+=3
        for(const actor of [leader,deputy]) {
          const side=faction(roles[actor])
          const preferred=side==='neutral'?rng()<.55?'democrat':'fascist':side
          const undesired=hand.findIndex((color)=>color!==preferred)
          hand.splice(undesired===-1?0:undesired,1)
        }
        law=hand[0]
        if(law==='fascist') {
          distrust[leader]+=.31; distrust[deputy]+=.43
          if(options.alliances) remember(leader,deputy,-.12)
        }
        previous=[leader,deputy]
        break
      }
      laws.push(law)
      if(laws.filter((color)=>color===law).length===5) break
    }
    const winner=laws.at(-1)==='democrat'?'democrat':finalDictatorWinner(roles,players.map((actor)=>
      best(other(actor),(target)=>evidence(actor,target)-.18*trust[actor][target]+rng()*2)))
    if (options.alliances) for(const {actor,target,blocked} of attacks) {
      if (!blocked && roles[actor]==='politician') remember(target,actor,-.22)
    }
    return { scores:dictatorScores(roles,winner,attacks) }
  }

  function playRace(rng:Random): Stage {
    const positions=zeros()
    let secret:number[]
    do { secret=shuffle(players,rng) } while(secret.some((ally,id)=>ally===id||secret[ally]===id))
    luck.allies=secret
    const cards=players.map(()=>[...RACE_CARDS])
    const prior=places()
    for (let round=0;round<6;round++) {
      const sorted=[...positions].sort((a,b)=>a-b)
      const middle=(sorted[6]+sorted[7])/2
      const moves: Move[]=players.map((actor)=>{
        const friend=partner(actor,rng)
        const style=profile[actor]
        const legal=cards[actor].flatMap((card)=>(card<=3?[actor]:other(actor)).flatMap((target)=>
          ([-1,1] as const).map((direction)=>({card,target,direction}))))
        const choice=best(legal,(move)=>{
          const {card,target,direction}=move
          const distance=cardDistance(card)
          const shift=Math.abs(positions[target]-middle)-Math.abs(positions[target]+direction*distance-middle)
          const helping=target===actor?1.05:target===secret[actor]?.88:
            trust[actor][target]*(style===cooperative?1.1:.55)+alignment(actor,target,prior)
          const wild=style===wildcard?6:style===risky?3.5:style===analytical?.65:1.55
          return shift*helping+distance*(style===risky?.26:style===cautious?-.13:0)+rng()*wild+
            Number(style===cooperative&&target===friend)*.35
        })
        cards[actor].splice(cards[actor].indexOf(choice.card),1)
        const moved=positions[choice.target]+choice.direction*cardDistance(choice.card)
        recordTarget(actor,choice.target,prior,Math.abs(moved-middle)<Math.abs(positions[choice.target]-middle))
        return choice
      })
      moveRace(positions,moves)
    }
    return {scores:raceScores(positions,secret)}
  }

  function playMutiny(rng:Random): Stage {
    const scores=zeros()
    const prior=places()
    const last=shuffle(players,rng)[0]
    let slots:number[]
    do{ slots=shuffle([...players,last],rng) }
    while(players.slice(0,5).some((n)=>new Set(slots.slice(n*3,n*3+3)).size!==3))
    for(const actor of slots) luck.captains[actor]++
    const cards=players.map(()=>2)
    for(let n=0;n<5;n++){
      const caps=slots.slice(n*3,n*3+3)
      const expeditionsChosen=caps.map((captain)=>best(expeditionCodes,(code)=>{
        const style=profile[captain], {treasure,minimum}=expeditions[code]
        const expected=4.8+trust[captain].filter((value)=>value>.30).length*.44
        return Math.log(treasure)* (style===risky?2.45:1.2)-
          Math.max(0,minimum-expected)*(style===cautious?2.5:1.1)+rng()*(style===wildcard?4:1.4)
      }))
      const crews=caps.map((captain)=>[captain])
      const promises=players.map((actor)=>best(caps,(captain)=>trust[actor][captain]*1.52+alignment(actor,captain,prior)+rng()))
      const predicted=caps.map((captain)=>promises.filter((other)=>other===captain).length)
      for(const actor of shuffle(players.filter((candidate)=>!caps.includes(candidate)),rng)){
        const style=profile[actor]
        const ship=best([0,1,2],(seat)=>{
          const {minimum,treasure}=expeditions[expeditionsChosen[seat]], captain=caps[seat]
          const chances=predicted[seat]+1
          const risk=Math.max(0,minimum-chances)*(style===risky?.22:style===cautious?1.8:1)
          return Math.log(treasure/Math.max(minimum,chances))+trust[actor][captain]*1.7-risk+
            alignment(actor,captain,prior)+rng()*(style===wildcard?2.5:1.05)
        })
        crews[ship].push(actor)
      }
      for(const [seat,crew] of crews.entries()){
        const code=expeditionsChosen[seat], captain=crew[0]
        if(crew.length<expeditions[code].minimum){ events.stranded++; continue }
        const plans=crew.filter((actor)=>actor!==captain&&cards[actor]>0).map((actor)=>{
          const style=profile[actor]
          const probability=[.44,.15,.69,.74,.19,.52,.45][style]+
            (crew.length<8?.08:0)+n*.028-trust[actor][captain]*.29-alignment(actor,captain,prior)*.26
          return {actor,promised:rng()<probability}
        })
        const plausibility=plans.filter(({promised})=>promised).length
        const rebels=plans.filter(({actor,promised})=>promised&&
          (plausibility*2>crew.length||rng()< (profile[actor]===risky?.72:profile[actor]===cautious?.11:.36))).map(({actor})=>actor)
        const seized=rebels.length*2>crew.length
        if (seized) events.mutinies++
        if (!rebels.length) events.loyalShips++
        for(const actor of crew){
          const rebel=rebels.includes(actor)
          if (rebel) {
            cards[actor]--
            recordTarget(actor,captain,prior,false)
            if(options.alliances) { remember(captain,actor,-.31); events.defections++ }
          } else if(options.alliances) remember(captain,actor,.08)
          scores[actor]+=mutinyShare(code,crew.length,rebels.length,rebel)
        }
      }
    }
    return {scores}
  }

  const modules = [playMinority,playMarket,playDictator,playRace,playMutiny]
  for (const [index,game] of games.entries()) {
    if (options.omit === game) continue
    const {scores,recipient}=modules[index](randomFrom(streams[index]))
    const units=ranked(scores,game==='market',recipient).map((entry)=>entry.units)
    sumInto(total,units)
    history.push({game,units,cumulative:[...total]})
  }
  return {seed,profile,total,history,luck,events}
}
