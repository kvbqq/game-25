import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { games, profiles, tournament } from './model.ts'
import type { ModelOptions } from './model.ts'
import { maxRanking, players, point, ranking } from './rules.ts'

type GameResult = ReturnType<typeof tournament>
const firstSeed=Number(process.argv[2]??20261219)
const paired=Number(process.argv[3]??6000)
const variants=Number(process.argv[4]??3000)
const output=resolve(process.argv[5]??'docs/audit')
if(!Number.isSafeInteger(firstSeed)||firstSeed<0||!Number.isInteger(paired)||paired<1||
  !Number.isInteger(variants)||variants<1||variants>paired||firstSeed+paired>=2**32) {
  throw new Error('Składnia: node scripts/audit/report.ts [pierwsze ziarno] [liczba par] [liczba par wariantów] [katalog]')
}

const sum = (values:readonly number[])=>values.reduce((a,b)=>a+b,0)
const mean = (values:readonly number[])=>sum(values)/values.length
const winners = (scores:readonly number[])=>players.filter((actor)=>scores[actor]===Math.max(...scores))
const round = (n:number)=>Math.round(n*10000)/10000
const rate = (n:number,d:number)=>d?round(n/d):null
function quantiles(samples:number[]) {
  const sorted=[...samples].sort((a,b)=>a-b)
  return Object.fromEntries([.05,.25,.5,.75,.95].map((p)=>[`p${p*100}`,round(sorted[Math.floor((sorted.length-1)*p)])]))
}
function association(a:number[],b:number[]) {
  const av=mean(a), bv=mean(b)
  const numerator=sum(a.map((x,i)=>(x-av)*(b[i]-bv)))
  const den=Math.sqrt(sum(a.map((x)=>(x-av)**2))*sum(b.map((y)=>(y-bv)**2)))
  return den?round(numerator/den):null
}

interface Bucket { n:number; stage:number; total:number; win:number; previous:number }
const empty=():Bucket=>({n:0,stage:0,total:0,win:0,previous:0})
function add(group:Map<string,Bucket>, key:string, stage:number, total:number, win:number, previous:number) {
  const row=group.get(key)??empty()
  row.n++
  row.stage+=stage/point
  row.total+=total/point
  row.win+=win
  row.previous+=previous/point
  group.set(key,row)
}
const describe=(group:Map<string,Bucket>)=>Object.fromEntries([...group].sort(([a],[b])=>a.localeCompare(b,'pl',{numeric:true}))
  .map(([key,b])=>[key,{n:b.n,stage:round(b.stage/b.n),total:round(b.total/b.n),win:round(b.win/b.n),previous:round(b.previous/b.n)}]))

function summarize(results: GameResult[]) {
  const n=results.length
  const buckets={profiles:new Map<string,Bucket>(),fruits:new Map<string,Bucket>(),capacity:new Map<string,Bucket>(),
    roles:new Map<string,Bucket>(),seats:new Map<string,Bucket>(),allies:new Map<string,Bucket>(),captains:new Map<string,Bucket>()}
  const byGame=games.map((game)=>({game,available:0,tied:0,win:0,sole:0,soleWin:0,deadLast:0,lastSlots:0,lastWinners:0,
    changed:0,noCommonLeader:0,points:[] as number[],final:[] as number[]}))
  const gaps:number[]=[], all:number[]=[], histogram=Array.from({length:11},()=>0)
  const changes:number[]=[], disjoint:number[]=[]
  const perProfileStage=games.map(()=>new Map<string,Bucket>())
  let ties=0, locked=0, cannotLose=0, noShift=0, awards=0, awardTotal=0, awardChanged=0, awardDecisive=0
  let deals=0,defections=0,helps=0,blocks=0,mutinies=0,loyalShips=0,stranded=0,randomLaws=0,governmentRejections=0
  for (const result of results) {
    const final=winners(result.total)
    const scores=[...result.total].sort((a,b)=>b-a)
    gaps.push((scores[0]-scores[1])/point)
    all.push(...result.total.map((value)=>value/point))
    for (const points of result.total) histogram[Math.min(10,Math.floor(points/point/5))]++
    if(final.length>1) ties++
    deals+=result.events.deals; defections+=result.events.defections; helps+=result.events.helps; blocks+=result.events.blocks
    mutinies+=result.events.mutinies; loyalShips+=result.events.loyalShips; stranded+=result.events.stranded
    randomLaws+=result.events.randomLaws; governmentRejections+=result.events.governmentRejections
    if(result.events.award!==null){
      awards++
      awardTotal+=result.events.awardBoost/point
      const noAward=[...result.total]
      noAward[result.events.award]-=result.events.awardBoost
      const neutral=winners(noAward)
      if(neutral.join()!==final.join()) awardChanged++
      if(!neutral.some((actor)=>final.includes(actor))) awardDecisive++
    }

    let prev:number[] | undefined
    let changed=0, completelyChanged=0
    for(const [j,g] of result.history.entries()){
      const k=games.indexOf(g.game)
      const stage=byGame[k]
      const next=winners(g.cumulative)
      const last=players.filter((actor)=>g.cumulative[actor]===Math.min(...g.cumulative))
      const lastWinners=last.filter((actor)=>final.includes(actor)).length
      stage.available++
      stage.tied+=Number(next.length>1)
      stage.win+=Number(next.some((actor)=>final.includes(actor)))
      stage.sole+=Number(next.length===1)
      stage.soleWin+=Number(next.length===1&&final.includes(next[0]))
      stage.deadLast+=Number(lastWinners>0)
      stage.lastSlots+=last.length
      stage.lastWinners+=lastWinners
      stage.points.push(...g.units)
      stage.final.push(...result.total)
      if(prev){
        if(prev.join()!==next.join()){ changed++; stage.changed++ }
        if(!prev.some((leader)=>next.includes(leader))){ completelyChanged++; stage.noCommonLeader++ }
      }
      if(g.game==='race' && j===result.history.length-2){
        const [leader,second]=[...g.cumulative].sort((a,b)=>b-a)
        if(leader-second>maxRanking) locked++
        if(leader-second>=maxRanking) cannotLose++
        if(next.join()===final.join()) noShift++
      }
      prev=next
      for (const actor of players) {
        const win=final.includes(actor)?1/final.length:0
        const previous=j?result.history[j-1].cumulative[actor]:0
        const stageUnits=g.units[actor]
        add(perProfileStage[k],profiles[result.profile[actor]],stageUnits,result.total[actor],win,previous)
        if(g.game==='market'){
          add(buckets.fruits,result.luck.fruitPair[actor],stageUnits,result.total[actor],win,previous)
          add(buckets.capacity,String(result.luck.fruitCapacity[actor]),stageUnits,result.total[actor],win,previous)
        } else if(g.game==='dictator'){
          add(buckets.roles,result.luck.role[actor],stageUnits,result.total[actor],win,previous)
          add(buckets.seats, String(result.luck.seats[actor]),stageUnits,result.total[actor],win,previous)
        } else if(g.game==='race'){
          const ally=result.luck.allies[actor]
          const allyRank=ranking(result.history[j-1].cumulative)[ally]
          const band=allyRank<=4?'1–4':allyRank<=10?'5–10':'11–14'
          add(buckets.allies,band,stageUnits,result.total[actor],win,previous)
        } else if(g.game==='mutiny'){
          add(buckets.captains,String(result.luck.captains[actor]),stageUnits,result.total[actor],win,previous)
        }
        if(j===result.history.length-1) add(buckets.profiles,profiles[result.profile[actor]],stageUnits,result.total[actor],win,previous)
      }
    }
    changes.push(changed)
    disjoint.push(completelyChanged)
  }
  const margin=mean(gaps)
  const sd=Math.sqrt(mean(gaps.map((gap)=>(gap-margin)**2)))
  return { n, points:{mean:round(mean(all)),...quantiles(all),histogram},
    gap:{mean:round(margin),ci95:[round(margin-1.96*sd/Math.sqrt(n)),round(margin+1.96*sd/Math.sqrt(n))],...quantiles(gaps)},
    ties:rate(ties,n), locked:rate(locked,n), cannotLose:rate(cannotLose,n), sameFinalAsBeforeMutiny:rate(noShift,n),
    meanChanges:round(mean(changes)), meanDisjoint:round(mean(disjoint)), anyChange:rate(changes.filter(Boolean).length,n),
    award:{frequency:rate(awards,n), meanBoost:awards?round(awardTotal/awards):0, changed:rate(awardChanged,n), decisive:rate(awardDecisive,n)},
    behavior:{ deals:round(deals/n), defections:round(defections/n), helps:round(helps/n), blocks:round(blocks/n),
      mutinies:round(mutinies/n), loyalShips:round(loyalShips/n), stranded:round(stranded/n),
      randomLaws:round(randomLaws/n), governmentRejections:round(governmentRejections/n)},
    game:byGame.filter((s)=>s.available).map((s)=>({ game:s.game, leadTie:rate(s.tied,s.available),
      anyLeaderWins:rate(s.win,s.available), uniqueLeaderWins:rate(s.soleWin,s.sole),
      uniqueLeaderN:s.sole, lastContainsWinner:rate(s.deadLast,s.available), lastPlayerWins:rate(s.lastWinners,s.lastSlots),
      leadChanged:rate(s.changed,s.available), leadReplaced:rate(s.noCommonLeader,s.available),
      r:association(s.points,s.final), mean:round(mean(s.points)/point)})),
    profilesByGame:Object.fromEntries(games.map((game,i)=>[game,describe(perProfileStage[i])])),
    profiles:describe(buckets.profiles), fruits:describe(buckets.fruits), capacity:describe(buckets.capacity),
    roles:describe(buckets.roles), seats:describe(buckets.seats), allies:describe(buckets.allies), captains:describe(buckets.captains),
  }
}

function compare(base:readonly GameResult[], alternative:readonly GameResult[]) {
  let different=0, disjoint=0, staticDifferent=0, staticDisjoint=0
  let rankChange=0
  const omitted=games.find((game)=>!alternative[0].history.some((entry)=>entry.game===game))
  for (const [i,scenario] of alternative.entries()) {
    const original=winners(base[i].total)
    const newWinners=winners(scenario.total)
    const rank=ranking(base[i].total), newRank=ranking(scenario.total)
    rankChange+=mean(players.map((actor)=>Math.abs(rank[actor]-newRank[actor])))
    if(original.join()!==newWinners.join()) different++
    if(!original.some((actor)=>newWinners.includes(actor))) disjoint++
    if(omitted){
      const contribution=base[i].history.find(({game})=>game===omitted)!.units
      const frozen=winners(base[i].total.map((units,actor)=>units-contribution[actor]))
      if(original.join()!==frozen.join()) staticDifferent++
      if(!original.some((actor)=>frozen.includes(actor))) staticDisjoint++
    }
  }
  const n=alternative.length
  return {n,different:rate(different,n),disjoint:rate(disjoint,n),meanRankChange:round(rankChange/n),
    ...(omitted?{staticDifferent:rate(staticDifferent,n),staticDisjoint:rate(staticDisjoint,n)}:{})}
}

function makeRuns(options:ModelOptions,n=paired) {
  return Array.from({length:n},(_,i)=>tournament(firstSeed+i,options))
}

const specs = [
  ...games.map((omit)=>({ name:`bez-${omit}`,options:{omit} })),
  {name:'bez-nagrody',options:{noReward:true}},
  {name:'losowi-liderzy',options:{randomLeaders:true}},
] as const
const summaries=[]
const baselines:GameResult[][]=[]
for(const alliances of [false,true]){
  const baseline=makeRuns({alliances})
  const full=summarize(baseline)
  baselines.push(baseline)
  const alternatives={}
  for(const {name,options} of specs){
    const candidate=makeRuns({alliances,...options},variants)
    const comparison=compare(baseline,candidate)
    const { gap,ties,locked,game,award,meanChanges }=summarize(candidate)
    Object.assign(alternatives,{[name]:{...comparison,gap,ties,locked,game,award,meanChanges}})
  }
  summaries.push({alliances,full,alternatives})
}
const directories=['scripts/audit','supabase/migrations']
const digests=Object.fromEntries(await Promise.all(directories.map(async(directory)=>{
  const hash=createHash('sha256')
  for(const file of (await readdir(directory)).filter((name)=>/\.(sql|ts)$/.test(name)).sort()){
    hash.update(file)
    hash.update(await readFile(resolve(directory,file)))
  }
  return [directory,hash.digest('hex')]
})))
const result={schema:1,players:14,seed:{first:firstSeed,last:firstSeed+paired-1,variantLast:firstSeed+variants-1},
  paired,variants,fullTournaments:2*paired+4*variants,omissionTournaments:10*variants,modules:games,profiles,
  prng:'Mulberry32; osobny strumień per gra; te same ziarna w porównaniach',digests,
  allianceDifference:compare(baselines[0],baselines[1]),summaries}

const palette=['#236c91','#bd5b2c']
const gameLabels=['Mniejszość','Targ','Dyktator','Środkowy Wyścig','Bunt na Statku']
function chart(title:string,labels:readonly string[],left:number[],right:number[],format:(value:number)=>string,max:number) {
  const content=labels.map((label,i)=>{
    const y=76+i*47
    const bars=[left[i],right[i]].map((value,j)=>{
      const width=value/max*425, by=y-13+j*16
      return `<rect x="194" y="${by}" width="${width}" height="12" rx="2" fill="${palette[j]}"/><text x="${200+width}" y="${by+10}" fill="#243042" font-size="12">${format(value)}</text>`
    }).join('')
    return `<text x="20" y="${y+4}" fill="#243042" font-size="14">${label}</text>${bars}`
  }).join('')
  const height=labels.length*47+87
  return `<svg xmlns="http://www.w3.org/2000/svg" width="710" height="${height}" viewBox="0 0 710 ${height}" role="img" aria-label="${title}">
<rect width="100%" height="100%" fill="#fff"/><g font-family="Arial, sans-serif"><text x="20" y="29" fill="#243042" font-size="20" font-weight="bold">${title}</text>
<rect x="20" y="44" width="12" height="9" fill="${palette[0]}"/><text x="38" y="53" font-size="13">Bez trwałych sojuszy</text>
<rect x="178" y="44" width="12" height="9" fill="${palette[1]}"/><text x="196" y="53" font-size="13">Trwałe sojusze</text>${content}</g></svg>`
}
const pct=(value:number)=>`${(100*value).toFixed(1).replace('.',',')}%`
const [plain,allied]=summaries
await mkdir(output,{recursive:true})
await Promise.all([
  writeFile(resolve(output,'balans.json'),JSON.stringify(result,null,2)+'\n'),
  writeFile(resolve(output,'liderzy.svg'),chart('Czy samotny lider wygrywa turniej?',gameLabels,
    plain.full.game.map((g)=>g.uniqueLeaderWins??0),allied.full.game.map((g)=>g.uniqueLeaderWins??0),pct,1)),
  writeFile(resolve(output,'punkty.svg'),chart('Rozkład końcowych punktów uczestnika',Array.from({length:11},(_,i)=>`${i*5}–${i*5+5} pkt`),
    plain.full.points.histogram.map((n)=>n/(14*paired)),allied.full.points.histogram.map((n)=>n/(14*paired)),pct,.5)),
  writeFile(resolve(output,'profile.svg'),chart('Udział w zwycięstwie według profilu',profiles,
    profiles.map((profile)=>plain.full.profiles[profile].win),profiles.map((profile)=>allied.full.profiles[profile].win),pct,.22)),
])
console.log(`Pełne: ${result.fullTournaments}. Warianty bez gry: ${result.omissionTournaments}. Ziarna ${firstSeed}–${firstSeed+paired-1}.`)
