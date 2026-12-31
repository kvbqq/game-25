import { mkdir, writeFile } from 'node:fs/promises'
import { expeditions } from '../src/domain/mutiny.ts'
import type { Expedition } from '../src/domain/mutiny.ts'

const units=360360
const styles=['ostrożny','ryzykowny','oszczędny','oportunista','lojalny','współpraca']
const codes=Object.keys(expeditions) as Expedition[]
const mean=(sum:number,n:number)=>n ? sum/n : 0

function seeded(seed:number) {
  let state=seed
  return ()=>{
    state=Math.imul(1664525,state)+1013904223|0
    return (state>>>0)/4294967296
  }
}

function shuffled<T>(values:readonly T[],random:()=>number) {
  const result=[...values]
  for(let i=result.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1))
    ;[result[i],result[j]]=[result[j],result[i]]
  }
  return result
}

function run(size:number,samples:number) {
  const trips=Object.fromEntries(codes.map((code)=>[code,{picked:0,sailed:0,seized:0,defended:0,earned:0}])) as Record<Expedition,{picked:number;sailed:number;seized:number;defended:number;earned:number}>
  const players=Array.from({length:size},(_,i)=>i)
  const ranks=styles.map((name)=>({name,points:0,count:0,first:0}))
  const appointments=[{total:0,count:0,first:0},{total:0,count:0,first:0}]
  const histogram:Record<number,number>={}
  const roles={captain:{loot:0,count:0},sailor:{loot:0,count:0},loyal:{loot:0,count:0},rebel:{loot:0,count:0}}
  let seized=0,defended=0,noMutiny=0,stranded=0,tiedFirst=0,scoreMax=0
  for(let sample=0;sample<samples;sample++) {
    const random=seeded(71+sample*397+size*41)
    const personality=shuffled(players.map((i)=>(i+sample)%6),random)
    const repeated=shuffled(players,random).slice(0,15-size)
    let schedule:number[]=[]
    do { schedule=shuffled([...players,...repeated],random) } while (
      [0,3,6,9,12].some((i)=>new Set(schedule.slice(i,i+3)).size!==3)
    )
    const points=players.map(()=>0)
    const stock=players.map(()=>2)
    for(let round=1;round<=5;round++) {
      const fleet=schedule.slice((round-1)*3,round*3).map((captain)=>({
        captain,crew:[captain],code: (['safe','cursed','treasure','safe','treasure',codes[round%3]] as Expedition[])[personality[captain]],
      }))
      // Recruits see only the three expedition choices, just like live players and bots.
      for(const player of players) if(!fleet.some(({captain})=>player===captain)) {
        const preference=personality[player]
        const choices=fleet.map((ship,i)=>{
          const {minimum,treasure}=expeditions[ship.code]
          const strength=[-minimum*2,treasure,-Math.abs(minimum-5)*2,0,treasure/minimum*2,-Math.abs(minimum-5)*3-i*.1][preference]
          return {ship,score:strength+(preference===5?0:random())}
        })
        choices.sort((a,b)=>b.score-a.score)[0].ship.crew.push(player)
      }
      for(const {captain,crew,code} of fleet) {
        const {minimum,treasure}=expeditions[code]
        const stats=trips[code]
        stats.picked++
        if(crew.length<minimum) {
          stranded++
          roles.captain.count++
          roles.sailor.count+=crew.length-1
          continue
        }
        stats.sailed++
        const rebels=crew.filter((player)=>{
          if(player===captain||stock[player]===0) return false
          const style=personality[player]
          const probability=[0,.58,round>=4?.7:0,crew.length<=5?.55:0,.28,crew.length>=5&&round!==1&&round!==3?1:0][style]
          if(random()>=probability) return false
          stock[player]--
          return true
        })
        const success=rebels.length*2>crew.length
        if(success){seized++;stats.seized++}
        else if(rebels.length){defended++;stats.defended++}
        else noMutiny++
        for(const player of crew) {
          const rebel=rebels.includes(player)
          const share=success ? (rebel?treasure*units/rebels.length:0) : (rebel?0:treasure*units/crew.length)
          points[player]+=share
          stats.earned+=share
          const role=player===captain?roles.captain:roles.sailor
          role.loot+=share
          role.count++
          if(player!==captain) {
            const decision=rebel?roles.rebel:roles.loyal
            decision.loot+=share
            decision.count++
          }
        }
      }
    }
    const max=Math.max(...points)
    scoreMax=Math.max(scoreMax,max)
    if(points.filter((score)=>score===max).length>1) tiedFirst++
    for(const id of players) {
      const score=points[id]/units
      const group=appointments[repeated.includes(id)?1:0]
      group.first+=Number(points[id]===max)
      group.total+=score
      group.count++
      const style=ranks[personality[id]]
      style.points+=score
      style.count++
      style.first+=Number(points[id]===max)
      const bracket=Math.floor(score/5)*5
      histogram[bracket]=(histogram[bracket]??0)+1
    }
  }
  return {
    size,samples,ships:samples*15,stranded,seized,defended,noMutiny,tiedFirst,scoreMax:scoreMax/units,histogram,
    expeditions:Object.fromEntries(codes.map((code)=>[code,{...trips[code],earned:trips[code].earned/units,
      pointsPerTrip:mean(trips[code].earned/units,trips[code].picked)}])),
    roles:Object.fromEntries(Object.entries(roles).map(([key,{loot,count}])=>[key,{count,mean:mean(loot/units,count)}])),
    appearances:appointments.map(({total,count,first})=>({count,mean:mean(total,count),winner:mean(first,count)})),
    strategies:ranks.map(({name,points,count,first})=>({name,count,mean:mean(points,count),winner:mean(first,count)})),
  }
}

const results=[12,13,14,15].map((size)=>run(size,size===14?1200:350))
await mkdir('test-results/stage-7',{recursive:true})
await writeFile('test-results/stage-7/mutiny-balance.json',JSON.stringify(results,null,2))
console.log(results[2])
