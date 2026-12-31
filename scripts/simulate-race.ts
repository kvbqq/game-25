import { mkdir, writeFile } from 'node:fs/promises'
import { RACE_CARDS, RACE_POINT_UNIT, cardDistance } from '../src/domain/race.ts'
import type { RaceCard } from '../src/domain/race.ts'

const scores = [
  [0,1,2,4,7,10,10,7,4,2,1,0],
  [0,1,2,3,5,7,10,7,5,3,2,1,0],
  [0,1,2,3,5,7,10,10,7,5,3,2,1,0],
  [0,1,2,3,4,5,7,10,7,5,4,3,2,1,0],
]
const strategies = ['losowa','własna pozycja','pomoc sojusznikowi','sabotaż','oszczędzanie kart','wspólny interes']
function randomFrom(seed:number) {
  let state = seed
  return () => {
    state = Math.imul(1664525,state)+1013904223|0
    return (state>>>0)/4294967296
  }
}
function shuffle<T>(input:T[],random:()=>number) {
  const values = [...input]
  for(let i=values.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1))
    ;[values[i],values[j]]=[values[j],values[i]]
  }
  return values
}
function placement(values:number[],points:number[]) {
  const ordered=[...values].sort((a,b)=>b-a)
  return values.map((value)=>{
    const start=ordered.indexOf(value), end=ordered.lastIndexOf(value)
    return points.slice(start,end+1).reduce((a,b)=>a+b,0)*RACE_POINT_UNIT/(end-start+1)
  })
}
type Scenario = 'mixed' | 'push' | 'cancel' | 'allies'
function play(n:number, seed:number, scenario:Scenario) {
  const random=randomFrom(seed)
  const ids = Array.from({length:n},(_,i)=>i)
  let ally:number[]
  do { ally=shuffle(ids,random) } while (ally.some((target,i)=>i===target || ally[target]===i))
  const table = scores[n-12]
  const positions=ids.map(()=>0)
  const hands=ids.map(()=>[...RACE_CARDS])
  const styles=ids.map((i)=>scenario==='allies'?2:(i+seed)%6)
  let maxIncoming=0
  let maxDelta=0
  const last:RaceCard[]=[]
  for(let round=1;round<=6;round++) {
    const ordered=[...positions].sort((a,b)=>a-b)
    const center=(ordered[Math.floor((n-1)/2)]+ordered[Math.floor(n/2)])/2
    const changes=ids.map(()=>0), incoming=ids.map(()=>0)
    for(const i of ids) {
      let best=-Infinity, picked=hands[i][0], target=i, direction=1
      for(const card of hands[i]) for(const to of card<=3?[i]:ids.filter((id)=>id!==i)) for(const sign of [-1,1]) {
        const step=cardDistance(card)
        const distance=Math.abs(positions[to]-center)
        const improvement=distance-Math.abs(positions[to]+sign*step-center)
        const weight = [
          0, to===i?3*improvement:-.5*improvement, to===ally[i]?4*improvement:to===i?improvement:0,
          to===i||to===ally[i]?improvement:-2*improvement/(1+distance), -step*(6-round)+improvement,
          to===i||to===ally[i]?2.5*improvement:-.65*improvement,
        ][styles[i]]
        let score=weight+random()
        if (scenario==='push' && i!==0 && to===0 && sign===1) score+=40+step
        if (scenario==='cancel') score+=40*Number(card===round)+20*Number(sign===(step===3?-1:1))+20*Number(to===(card<=3?i:(i+1)%n))
        if(score>best) { best=score; picked=card; target=to; direction=sign }
      }
      hands[i]=hands[i].filter((card)=>card!==picked)
      changes[target]+=direction*cardDistance(picked)
      if (target!==i) incoming[target]++
      if (round===6) last[i]=picked
    }
    for (const id of ids) positions[id]+=changes[id]
    maxIncoming=Math.max(maxIncoming,...incoming)
    maxDelta=Math.max(maxDelta,...changes.map(Math.abs))
  }
  const own=placement(positions,table)
  const total=own.map((units,i)=>units+own[ally[i]])
  const places=total.map((row)=>1+total.filter((other)=>other>row).length)
  const ranking=placement(total,ids.map((i)=>10*(n-1-i)/(n-1)))
  return {styles,own,total,places,ranking,last,positions,maxIncoming,maxDelta}
}

function evaluate(n:number,runs:number,scenario:Scenario) {
  const games=Array.from({length:runs},(_,i)=>play(n,25+149*i,scenario))
  const flatten=games.flatMap((game)=>game.styles.map((style,id)=>({
    style, own:game.own[id]/RACE_POINT_UNIT, total:game.total[id]/RACE_POINT_UNIT, place:game.places[id],
    ranking:game.ranking[id]/RACE_POINT_UNIT,last:cardDistance(game.last[id]),selfLast:game.last[id]<=3,
  })))
  const mean=(sample:number[])=>sample.reduce((a,b)=>a+b,0)/(sample.length || 1)
  const byStyle=strategies.map((strategy,index)=>{
    const rows=flatten.filter(({style})=>style===index)
    return {strategy,players:rows.length,own:mean(rows.map(({own})=>own)),ally:mean(rows.map(({own,total})=>total-own)),
      total:mean(rows.map(({total})=>total)),winRate:mean(rows.map(({place})=>Number(place===1))),
      ranking:mean(rows.map(({ranking})=>ranking)),lastStrong:mean(rows.map(({last})=>Number(last===3)))}
  }).filter(({players})=>players>0)
  return {n,runs,scenario,byStyle,
    tiedWin:mean(games.map(({places})=>Number(places.filter((p)=>p===1).length>1))),
    tiedPlayers:mean(games.map(({places})=>places.filter((p)=>places.indexOf(p)!==places.lastIndexOf(p)).length)),
    range:mean(games.map(({positions})=>Math.max(...positions)-Math.min(...positions))),
    maxDeparture:Math.max(...games.map(({positions})=>Math.max(...positions.map(Math.abs)))),
    maxIncoming:Math.max(...games.map(({maxIncoming})=>maxIncoming)),maxDelta:Math.max(...games.map(({maxDelta})=>maxDelta)),
    equalFinish:games.filter(({positions})=>new Set(positions).size===1).length,
    lastSelf:mean(flatten.map(({selfLast})=>Number(selfLast))),
    rankingHistogram:Object.fromEntries(Array.from({length:11},(_,i)=>[i,flatten.filter(({ranking})=>Math.min(10,Math.floor(ranking+1e-8))===i).length])),
    lastStrongRanking:mean(flatten.filter(({last})=>last===3).map(({ranking})=>ranking)),
    lastSmallRanking:mean(flatten.filter(({last})=>last===1).map(({ranking})=>ranking)),
  }
}

const result={
  seed:25, mixed:[12,13,14,15].map((n)=>evaluate(n,n===14?1000:300,'mixed')),
  scenarios:(['push','cancel','allies'] as const).map((scenario)=>evaluate(14,150,scenario)),
  sameField:placement(Array(14).fill(0),scores[2])[0]/RACE_POINT_UNIT,
}
await mkdir('test-results/stage-6',{recursive:true})
await writeFile('test-results/stage-6/race-balance.json',JSON.stringify(result,null,2))
console.table(result.mixed[2].byStyle)
