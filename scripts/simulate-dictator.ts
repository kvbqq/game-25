import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { DICTATOR_ROLES } from '../src/domain/dictator.ts'
import type { DictatorRole, Faction, Law } from '../src/domain/dictator.ts'
import { openLocalDb } from '../supabase/local-db.ts'

const { values } = parseArgs({ options: {
  runs: { type:'string', default:'1000' }, seed: {type:'string',default:'25'},
  profile: {type:'string',default:'standard'}, rules: {type:'string',default:'5.2'}, out: {type:'string'},
  'exclude-government': { type:'boolean' },
  'agent-cap': {type:'string'},
} })
const runs = Number(values.runs)
const seed = Number(values.seed)
if (!Number.isSafeInteger(runs) || runs<1 || runs>100_000 || !Number.isSafeInteger(seed)
  || !['standard','cautious'].includes(values.profile) || !['5','5.1','5.2'].includes(values.rules)
  || values['agent-cap'] && !['legacy','round'].includes(values['agent-cap'])) {
  throw new Error('Dostępne opcje: --runs=1000 --seed=25 --profile=standard|cautious --rules=5|5.1|5.2 --agent-cap=legacy|round --exclude-government --out=ścieżka')
}
const cautious = values.profile === 'cautious'
const rulesVersion = values.rules === '5.2' ? 3 : values.rules === '5.1' ? 2 : 1
const excludeGovernment = rulesVersion >= 3 || values['exclude-government'] === true
const out = values.out ?? (values['agent-cap']
  ? `test-results/stage-6/agent-${values['agent-cap']}.json`
  : `test-results/stage-5-2/etap-${values.rules}-${values.profile}${values['exclude-government'] ? '-bez-rzadu' : ''}.json`)
type Variant = 'faction' | 'role'

const db = await openLocalDb()
const metadata = await db.query<{role:DictatorRole; faction:Faction; broad:string; exact:string}>(
  "select r role,game25_private.dict_faction(r) faction,game25_private.dict_observe(r,'faction') broad,game25_private.dict_observe(r,'role') exact from unnest($1::text[]) r",
  [DICTATOR_ROLES],
)
const shares = await db.query<{first:number; last:number; units:number}>(
  'select a as first,b as last,game25_private.placement_units(14,a,b)::int units from generate_series(1,14) a cross join generate_series(a,14) b',
)
const agentHits = await db.query<{role:DictatorRole; points:number; blocked:number}>(
  'select r as role, game25_private.dict_agent_hit($2,r,false) as points, game25_private.dict_agent_hit($2,r,true) as blocked from unnest($1::text[]) r',
  [DICTATOR_ROLES,rulesVersion],
)
const agentBonuses = await db.query<{winner:Law; points:number}>(
  "select r as winner, game25_private.dict_agent_bonus($1,r) as points from unnest(array['democrat','fascist']) r",
  [rulesVersion],
)
const thresholds = await db.query<{key:string; support:number}>(`
  select concat_ws(':',role,case when ally then 'true' else 'false' end,trust,failed,blue,red,seat) as key,
    game25_private.dict_bot_support(role,ally,trust,0,failed,blue,red,seat) as support
  from unnest($1::text[]) role cross join unnest(array[true,false]) ally
    cross join generate_series(-4,6) trust cross join generate_series(0,1) failed
    cross join unnest(array[0,4]) blue cross join unnest(array[0,4]) red cross join generate_series(0,6) seat
`, [DICTATOR_ROLES])
await db.close()
const byRole = new Map(metadata.rows.map((row)=>[row.role,row]))
const placement = new Map(shares.rows.map(({first,last,units})=>[`${first}:${last}`,units / 360360]))
const hitByRole = new Map(agentHits.rows.map(({role,...hit})=>[role,hit]))
const bonusByWinner = new Map(agentBonuses.rows.map(({winner,points})=>[winner,points]))
const voteSupport = new Map(thresholds.rows.map(({key,support})=>[key,support / 100]))

function sample(key: number, ...parts: number[]) {
  let n = key | 0
  for (const part of parts) {
    n = Math.imul(n ^ part, 2654435761)
    n ^= n >>> 16
  }
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

interface Player { id:number; role:DictatorRole; faction:Faction }
interface Attempt { leader:number; deputy:number; yes:number; no:number; hand?: Law[]; discard?:number; enacted?:number }
interface AbilityEvent { time:number; round:number; actor:number; target:number; kind:string; blocked?:boolean; points?:number; observation?:string; revealedAt?:number }
interface RoundRecord { number:number; attempts:Attempt[]; law:Law; random:boolean }

function simulate(index:number,variant:Variant) {
  const identity = [...Array<DictatorRole>(6).fill('democrat'),'doctor','detective','politician','politician','fascist','dictator','agent','maverick'] as DictatorRole[]
  const key = seed + index * 149
  const shuffled = identity.map((role,i)=>({role,order:sample(key,1,i)})).sort((a,b)=>a.order-b.order)
  const players:Player[] = shuffled.map(({role},id)=>({id,role,faction:byRole.get(role)!.faction}))
  const deck = Array.from({length:30},(_,i)=>({ law:i<10 ? 'democrat' as const : 'fascist' as const, order:sample(key,2,i) }))
    .sort((a,b)=>a.order-b.order).map(({law})=>law)
  const detective = players.find(({role})=>role==='detective')!
  const doctor = players.find(({role})=>role==='doctor')!
  const agent = players.find(({role})=>role==='agent')!
  const mad = players.find(({role})=>role==='maverick')!
  const dictator = players.find(({role})=>role==='dictator')!
  const politicians = players.filter(({role})=>role==='politician')
  const history:RoundRecord[] = []
  const events:AbilityEvent[] = []
  const blue = new Array<number>(14).fill(0)
  const red = new Array<number>(14).fill(0)
  const findings = new Map<number,string>()
  const convicted = new Set<number>()
  const usedPolitician = new Set<number>()
  const policeTargets = new Set<number>()
  const agentTargets = new Set<number>()
  let chair = -1
  let lastGovernment:number[] = []
  let drawn = 0
  let blueLaws = 0
  let redLaws = 0
  let votes = 0
  let randomLaws = 0
  let policeUses = 0
  let blockedAttacks = 0
  let agentGood = 0
  let agentBad = 0
  let firstMad = 0
  let agentScore = 0

  const trust = (actor:Player,subject:Player) => {
    const observation = actor.role==='detective' ? findings.get(subject.id) : undefined
    const deduction = observation === 'not_democrat' ? -2.7
      : observation === 'politician' || observation === 'fascist' ? -5.5
      : observation === 'agent' || observation === 'maverick' ? -.8 : observation ? 3.2 : 0
    return blue[subject.id] * 1.15 - red[subject.id] * .64 + deduction
  }
  const knowsFaction = (actor:Player,subject:Player) =>
    (actor.role==='politician' || actor.role==='fascist') && subject.faction==='fascist'
  const governmentVoteTrust = (actor:Player,subject:Player) => {
    const observation = actor.role === 'detective' ? findings.get(subject.id) : undefined
    const deduction = !observation ? 0 : ['democrat','detective','doctor'].includes(observation) ? 5 : -5
    return 2 * blue[subject.id] - red[subject.id] + deduction
  }
  const chosen = (allowed:Player[], grade:(candidate:Player)=>number) =>
    allowed.map((candidate)=>({candidate,score:grade(candidate)})).sort((a,b)=>b.score-a.score)[0]?.candidate
  function attack(kind:'agent'|'politician',actor:Player,target:Player,round:number,time:number,protectedId:number,protectedAt:number) {
    const blocked = protectedId===target.id && protectedAt<time
    const hit = hitByRole.get(target.role)!
    const points = kind==='agent' ? blocked ? hit.blocked : hit.points : undefined
    if (kind==='politician') {
      policeUses++
      usedPolitician.add(actor.id)
      policeTargets.add(target.id)
      if (!blocked) convicted.add(target.id)
    } else {
      agentTargets.add(target.id)
      const score = points ?? 0
      agentScore+=score
      if (score>0) agentGood++
      if (score<0) agentBad++
    }
    if (blocked) blockedAttacks++
    else if (!firstMad && target.id===mad.id) firstMad=round
    events.push({time,round,actor:actor.id,target:target.id,kind,blocked,points,
      revealedAt:kind==='politician' && !blocked ? time+45+Math.floor(sample(key,round,target.id,991)*46) : undefined})
  }
  function nextLeader() {
    do { chair=(chair+1)%players.length } while (convicted.has(chair))
    return players[chair]
  }
  for (let round=1;blueLaws<5 && redLaws<5 && round<=9;round++) {
    const lead = nextLeader()
    const inspected = chosen(players.filter(({id})=>id!==detective.id && !findings.has(id)),
      (candidate)=>.44*Math.abs(trust(detective,candidate)) + Number(candidate.id===lead.id)*.7+sample(key,round,candidate.id,51))
    if (inspected) {
      const row = byRole.get(inspected.role)!
      const observation = variant==='faction' ? row.broad : row.exact
      findings.set(inspected.id,observation)
      events.push({time:round*200+12,round,actor:detective.id,target:inspected.id,kind:'detective',observation})
    }
    const protectedPerson = chosen(players,(candidate)=>trust(doctor,candidate)+Number(candidate.id===lead.id)*.9+sample(key,round,candidate.id,50)*3)!
    const protectAt = round*200+15+Math.floor(sample(key,round,3,80)*55)
    events.push({time:protectAt,round,actor:doctor.id,target:protectedPerson.id,kind:'doctor'})
    const attacks: {actor:Player;target:Player;time:number;kind:'agent'|'politician'}[] = []
    for (const police of politicians.filter(({id})=>!usedPolitician.has(id))) {
      if (sample(key,round,police.id,21)>(round===1 ? .2 : .38)) continue
      const person = chosen(players.filter(({id})=>id!==police.id && !policeTargets.has(id) && !attacks.some((entry)=>entry.target.id===id)),
        (candidate)=>trust(police,candidate) - Number(knowsFaction(police,candidate))*5 + sample(key,round,police.id,candidate.id,83)*4)
      if (person) attacks.push({actor:police,target:person,time:round*200+22+Math.floor(sample(key,round,police.id,81)*55),kind:'politician'})
    }
    const suspect = chosen(players.filter((player)=>player.id!==agent.id && !agentTargets.has(player.id)),
      (candidate)=>-trust(agent,candidate)+sample(key,round,agent.id,candidate.id,24)*1.6)
    if (suspect) {
      const evidence = trust(agent,suspect)
      const exploratory = sample(key,round,agent.id,55)
      const attacksSuspect = evidence < (cautious ? -.9 : -.5) || (rulesVersion === 1
        ? exploratory < (cautious ? .12 : .27)
        : round >= 3 && evidence <= 0 && exploratory < (cautious ? .03 : .13))
      if (attacksSuspect) {
        attacks.push({actor:agent,target:suspect,time:round*200+30+Math.floor(sample(key,round,agent.id,12)*40),kind:'agent'})
      }
    }
    // Both arms model the same late-game appetite. The round cap admits the first proposal only.
    if (values['agent-cap'] && round>=6) {
      const alreadySelected = attacks.find(({kind})=>kind==='agent')?.target.id
      const alternatives = players.filter(({id})=>id!==agent.id && id!==alreadySelected && !agentTargets.has(id)
        && trust(agent,players[id])<-.5).sort((a,b)=>trust(agent,a)-trust(agent,b))
      const allowed = values['agent-cap']==='round' ? (alreadySelected===undefined ? 1 : 0) : 2
      for (const [index,target] of alternatives.slice(0,allowed).entries()) {
        attacks.push({actor:agent,target,time:round*200+73+index,kind:'agent'})
      }
    }
    attacks.sort((a,b)=>a.time-b.time)
    for (const {kind,actor,target,time} of attacks) attack(kind,actor,target,round,time,protectedPerson.id,protectAt)
    const attempts:Attempt[] = []
    let enacted:Law | undefined
    for (let attempt=0;attempt<2 && !enacted;attempt++) {
      const leader=attempt===0 ? lead : nextLeader()
      const eligible=players.filter(({id})=>id!==leader.id && !convicted.has(id) && !lastGovernment.includes(id))
      const deputy=chosen(eligible,(candidate)=>trust(leader,candidate)+ Number(knowsFaction(leader,candidate))*3 +
        sample(key,round,attempt,candidate.id,25)*2)!
      const voters = excludeGovernment ? players.filter(({id})=>id!==leader.id && id!==deputy.id) : players
      const count=voters.filter((actor)=>{
        if (rulesVersion >= 3) {
          const ally = knowsFaction(actor,leader) || knowsFaction(actor,deputy)
          const evidence = Math.max(-4,Math.min(6,2 * governmentVoteTrust(actor,deputy) + governmentVoteTrust(actor,leader)))
          const support = voteSupport.get([actor.role,ally,evidence,attempt,blueLaws === 4 ? 4 : 0,redLaws === 4 ? 4 : 0,(actor.id+1)%7].join(':'))!
          return sample(key,round,attempt,actor.id,26) < support
        }
        if (rulesVersion === 2 && actor.role === 'agent') {
          const support = .70 + .05 * trust(actor,deputy) + .035 * trust(actor,leader) + (attempt === 1 ? .18 : 0)
          return sample(key,round,attempt,actor.id,26) < support
        }
        const likelihood=.70+ Math.min(.19,trust(actor,deputy)*.055) + Number(attempt===1)*(cautious ? .24 : .13) +
          Number(knowsFaction(actor,deputy))*.13 - Number(actor.id===mad.id)*.19
        return sample(key,round,attempt,actor.id,26)<likelihood
      }).length
      votes++
      const record:Attempt={leader:leader.id,deputy:deputy.id,yes:count,no:voters.length-count}
      attempts.push(record)
      if (record.yes>=record.no) {
        const preference=(player:Player):Law=>{
          const chance=sample(key,round,player.id,30)
          return (player.faction==='fascist' && chance>(redLaws===4 ? .02 : .17) || player.role==='maverick' && chance>.6) ? 'fascist' : 'democrat'
        }
        const hand=deck.slice(drawn,drawn+3)
        drawn+=3
        const options=hand.map((law,index)=>({law,index}))
        const discard=options.find(({law})=>law!==preference(leader)) ?? options[0]
        const remaining=options.filter(({index})=>index!==discard.index)
        const chosenLaw=remaining.find(({law})=>law===preference(deputy)) ?? remaining[0]
        enacted=chosenLaw.law
        record.hand=hand
        record.discard=discard.index+1
        record.enacted=chosenLaw.index+1
        lastGovernment=[leader.id,deputy.id]
        for (const person of [leader,deputy]) (enacted==='democrat' ? blue : red)[person.id]++
      }
    }
    const random=!enacted
    if (!enacted) {
      enacted=deck[drawn++]
      randomLaws++
      lastGovernment=[]
    }
    history.push({number:round,attempts,law:enacted,random})
    if (enacted==='democrat') blueLaws++
    else redLaws++
  }
  const counts=new Map<number,number>()
  if (redLaws===5) for (const voter of players.filter(({faction})=>faction==='democrat')) {
    const target=chosen(players.filter(({id})=>id!==voter.id),(candidate)=>-trust(voter,candidate)+
      sample(key,21,voter.id,candidate.id)*3 + Number(convicted.has(candidate.id))*0.2)!
    counts.set(target.id,(counts.get(target.id) ?? 0)+1)
  }
  const dictatorVotes=counts.get(dictator.id) ?? 0
  const identified=redLaws===5 && dictatorVotes>0 && [...counts].every(([id,count])=>id===dictator.id || count<dictatorVotes)
  const winner=blueLaws===5 || identified ? 'democrat' : 'fascist'
  agentScore += bonusByWinner.get(winner)!
  const madScore=firstMad ? Math.max(0,7-firstMad) : 0
  const sorted=players.map((player)=>({...player,score:player.role==='agent' ? agentScore : player.role==='maverick' ? madScore :
    player.faction===winner ? winner==='democrat' ? 3 : 4 : 0})).sort((a,b)=>b.score-a.score)
  const standings=sorted.map((player)=> {
    const first=sorted.findIndex(({score})=>score===player.score)+1
    const last=first+sorted.filter(({score})=>score===player.score).length-1
    return {...player,place:first,ranking:placement.get(`${first}:${last}`)!}
  })
  return {variant,seed:key,history,events:events.sort((a,b)=>a.time-b.time),winner,identified,blueLaws,redLaws,votes,drawn,randomLaws,
    policeUses,blockedAttacks,agentGood,agentBad,agentScore,madScore,firstMad,standings,finalVotes:Object.fromEntries(counts)}
}

function aggregate(variant:Variant) {
  const cases=Array.from({length:runs},(_,i)=>simulate(i,variant))
  const ratio=(n:number,d:number)=>100*n/(d||1)
  const sum=(field:'votes'|'randomLaws'|'policeUses'|'blockedAttacks'|'agentGood'|'agentBad'|'agentScore'|'madScore')=>
    cases.reduce((total,row)=>total+row[field],0)
  const count=(test:(row:ReturnType<typeof simulate>)=>boolean)=>cases.filter(test).length
  const lawWins=count((row)=>row.blueLaws===5)
  const identified=count((row)=>row.identified)
  const attempts=cases.reduce((total,row)=>total+row.events.filter(({kind})=>kind==='agent'||kind==='politician').length,0)
  const roleStats=Object.fromEntries(DICTATOR_ROLES.map((role)=>{
    const entries=cases.flatMap(({standings})=>standings.filter((person)=>person.role===role))
    return [role,{score:entries.reduce((total,entry)=>total+entry.score,0)/entries.length,
      ranking:entries.reduce((total,entry)=>total+entry.ranking,0)/entries.length,
      first:ratio(entries.filter(({place})=>place===1).length,entries.length)}]
  }))
  const agents = cases.map((row) => ({
    ...row.standings.find(({role})=>role==='agent')!,
    winner: row.winner,
    attacks: row.events.filter(({kind})=>kind==='agent'),
    topCount: row.standings.filter(({place})=>place===1).length,
  }))
  const ranks = agents.map(({ranking})=>ranking).sort((a,b)=>a-b)
  const median = (ranks[Math.floor((runs-1)/2)] + ranks[Math.floor(runs/2)]) / 2
  const histogram = (samples: number[]) => {
    const counts = new Map<number,number>()
    for (const n of samples) counts.set(n,(counts.get(n) ?? 0)+1)
    return [...counts].sort(([a],[b])=>a-b).map(([value,count])=>({value,count}))
  }
  const agentStats = {
    firstAlone:ratio(agents.filter(({place,topCount})=>place===1&&topCount===1).length,runs),
    firstTied:ratio(agents.filter(({place,topCount})=>place===1&&topCount>1).length,runs),
    attacks:agents.reduce((total,agent)=>total+agent.attacks.length,0)/runs,
    attacksBlocked:agents.reduce((total,agent)=>total+agent.attacks.filter(({blocked})=>blocked).length,0),
    noAttacks:ratio(agents.filter(({attacks})=>attacks.length===0).length,runs),
    scoreByWinner:Object.fromEntries((['democrat','fascist'] as const).map((winner)=>{
      const batch=agents.filter((agent)=>agent.winner===winner)
      return [winner,batch.length ? batch.reduce((total,agent)=>total+agent.score,0)/batch.length : null]
    })),
    rawDistribution:histogram(agents.map(({score})=>score)),
    rankingDistribution:histogram(ranks.map((rank)=>Number(rank.toFixed(5)))),
    rankingMedian:median,rankingBelow2:ratio(ranks.filter((rank)=>rank<2).length,runs),
    rankingAbove8:ratio(ranks.filter((rank)=>rank>8).length,runs),
  }
  const ballots = cases.flatMap(({history})=>history.flatMap(({attempts})=>attempts))
  const rejected = ({yes,no}: Attempt) => yes < no
  const opening = cases.flatMap(({history})=>history.map(({attempts})=>attempts[0]))
  const replacements = cases.flatMap(({history})=>history.flatMap(({attempts})=>attempts.slice(1)))
  const government = {
    rejectedPerGame: ballots.filter(rejected).length / runs,
    rejectedFirst: ratio(opening.filter(rejected).length,opening.length),
    rejectedSecond: ratio(replacements.filter(rejected).length,replacements.length),
    unanimous: ratio(ballots.filter(({yes,no})=>yes===0 || no===0).length,ballots.length),
    yes: ballots.reduce((sum,entry)=>sum+entry.yes,0)/ballots.length,
    no: ballots.reduce((sum,entry)=>sum+entry.no,0)/ballots.length,
    gamesWithRandom: ratio(count(({randomLaws})=>randomLaws>0),runs),
  }
  return {democrats:ratio(lawWins+identified,runs),fascists:ratio(runs-lawWins-identified,runs),lawWins:ratio(lawWins,runs),
    identificationWins:ratio(identified,runs),identificationRate:ratio(identified,count((row)=>row.redLaws===5)),
    rounds:cases.reduce((total,row)=>total+row.history.length,0)/runs,votes:sum('votes')/runs,randomLaws:sum('randomLaws')/runs,
    policeUses:sum('policeUses')/runs,blocked:ratio(sum('blockedAttacks'),attempts),
    agentScore:sum('agentScore')/runs,agentGood:sum('agentGood'),agentBad:sum('agentBad'),madScore:sum('madScore')/runs,
    madByRound:Object.fromEntries(Array.from({length:9},(_,i)=>[i+1,ratio(count((row)=>row.firstMad===i+1),runs)])),
    roleStats,agentStats,government,example:cases[0]}
}

const result={runs,seed,profile:values.profile,rules:values.rules,excludeGovernment,agentCap:values['agent-cap'],A:aggregate('faction'),B:aggregate('role')}
await mkdir(dirname(out),{recursive:true})
await writeFile(out,JSON.stringify(result,null,2))
console.log(`Dyktator · etap ${values.rules} · po ${runs} gier · seed ${seed} · ${values.profile}`)
console.table([result.A,result.B].map((row)=>({
  wariant:row.example.variant, demokraci:row.democrats, faszysci:row.fascists, ustawy:row.lawWins,
  wskazanie:row.identificationWins, rundy:row.rounds, glosy:row.votes, losowe:row.randomLaws,
  atakiPolityka:row.policeUses, zablokowane:row.blocked, agent:row.agentScore, szaleniec:row.madScore,
})))
console.log(out)
