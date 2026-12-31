import { liveOrigin } from './live-support'
import { randomUUID } from 'node:crypto'
import { drill } from './event-drill'
import { phoneDecision,sizes } from './event-phone'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Page, WebSocket } from '@playwright/test'
import { COLORS } from '../src/domain/engine'
import type { EngineAction, EngineSnapshot, GameSnapshot } from '../src/domain/engine'
import type { PlayerLobbySnapshot } from '../src/domain/tournament'
import { liveAdmin, liveGuests, liveRoom, observeUpdates, phase, rpc, seedBrowser } from './live-support'
import type { LiveClient } from './live-support'
import { liveRequest, playAudit } from './audit-live'
import type { Scenario } from './audit-live'

let admin: LiveClient
let guests: LiveClient[]
test.beforeAll(async () => {
  test.setTimeout(60_000)
  admin = await liveAdmin()
  guests = await liveGuests(16)
})

for (const scenario of ['zwykły','awarie','skrajny'] as const satisfies readonly Scenario[]) {
  test(`Audyt pełnego turnieju · ${scenario}`, async ({ browser, baseURL }, info) => {
    test.setTimeout(1_200_000)
    if (!baseURL) throw new Error('Brak adresu frontendu w Playwright.')
    const started = Date.now()
    const resume = process.env.GAME25_EVENT_DRILL==='1' ? process.env.GAME25_DRILL_ID : process.env.GAME25_EDGE_ROOM
    const room = await liveRoom(admin,resume)
    const clients = guests.slice(0,14)
    const tvClient = guests[14]
    const replacement = guests[15]
    const notes: { at:number; event:string }[] = []
    const observe = (event: string) => {
      notes.push({ at:Date.now()-started,event })
      if (event.includes('rozliczenie i ranking') || event.includes('"heap"')) console.log(event)
    }
    const marketBeforeProbe = process.env.GAME25_DICTATOR_SYNC === 'after-market'
    const probe = (marketBeforeProbe || process.env.GAME25_DICTATOR_SYNC === '1') && scenario === 'zwykły'
    const ui=process.env.GAME25_PHONE_UI==='1' && process.env.GAME25_HOSTED_E2E==='1'
    const fullControllers = ui || (probe || process.env.GAME25_HOSTED_E2E === '1') && scenario === 'zwykły'
    const paced = fullControllers && !probe && process.env.GAME25_PACED === '1'
    let simultaneousRound: unknown
    const usage = { sdkRequests:0, browserSupabaseRequests:0, browserFrontendRequests:0, browser429:0,
      sqlTimeouts:0, failedRpc:0, controllers:0,
      realtimePeak:0, realtimeFrames:0, realtimeFramesInPeakSecond:0, observers:0, observerFrames:0 }
    const sockets = new Set<WebSocket>()
    const channels=new Map<WebSocket,Set<string>>()
    const layoutChecks=new Set<string>()
    const uiCounts:Record<string,number>={}
    const seen=new Set<string>()
    const confirmations=new Set<string>()
    const perSecond = new Map<number,number>()
    const contexts: BrowserContext[] = []
    const observers: Awaited<ReturnType<typeof observeUpdates>>[] = []
    let activeRequests=0
    const queued: (()=>void)[]=[]
    let failed=false
    function measure(page: Page) {
      page.on('requestfailed',request=>{
        const rpcName = new URL(request.url()).pathname.match(/\/rpc\/(game25_\w+)$/)?.[1]
        if (rpcName) observe(JSON.stringify({utc:new Date().toISOString(),rpcName,transport:request.failure()?.errorText}))
      })
      page.on('request',(request)=>{
        const origin=new URL(request.url()).origin
        if (origin === liveOrigin()) usage.browserSupabaseRequests++
        else if (origin === new URL(baseURL!).origin) usage.browserFrontendRequests++
      })
      page.on('response',async (response)=>{
        if (response.status()===429) usage.browser429++
        if (!response.ok() && response.url().includes('/rest/v1/rpc/')) {
          usage.failedRpc++
          const body = await response.json().catch(() => null)
          if (body?.code === '57014') usage.sqlTimeouts++
        }
      })
      page.on('websocket',(socket)=>{
        if(!socket.url().includes('/realtime/v1/websocket')) return
        sockets.add(socket)
        usage.realtimePeak=Math.max(sockets.size,usage.realtimePeak)
        socket.on('close',()=>{sockets.delete(socket);channels.delete(socket)})
        if(ui) socket.on('framesent',({payload})=>{
          try{
            const frame=JSON.parse(String(payload))
            const topic=frame.topic??frame[2],event=frame.event??frame[3]
            if(!String(topic).startsWith('realtime:'))return
            const set=channels.get(socket)??new Set<string>()
            if(event==='phx_join')set.add(topic)
            if(event==='phx_leave')set.delete(topic)
            channels.set(socket,set)
          }catch{ /* Ignore binary frames. */ }
        })
        socket.on('framereceived',({payload})=>{
          if(!/"postgres_changes"\s*[,}]/.test(String(payload))) return
          const second=Math.floor((Date.now()-started)/1000)
          const count=(perSecond.get(second)??0)+1
          perSecond.set(second,count)
          usage.realtimeFrames++
          usage.realtimeFramesInPeakSecond=Math.max(usage.realtimeFramesInPeakSecond,count)
        })
      })
    }
    const device = async (client: LiveClient, role: 'player' | 'display' | 'admin', viewport: {width:number;height:number}) => {
      const context=await browser.newContext({baseURL,viewport,...(ui && role==='player'?{isMobile:true,hasTouch:true}:{})})
      contexts.push(context)
      await seedBrowser(context,baseURL!,client,role,room.id)
      const page=await context.newPage()
      measure(page)
      return { context,page }
    }
    const screen={width:1280,height:720}
    const handheld={width:390,height:844}
    try {
      if(!resume) for (const bot of room.lobby.participants.filter(({isBot})=>isBot)) await room.adjust('remove',{participant:bot.id})
      if(!resume) for (let batch=0;batch<clients.length;batch+=4) await Promise.all(clients.slice(batch,batch+4)
        .map((client,actor)=>room.join(client,`Audyt ${String(batch+actor+1).padStart(2,'0')}`)))
      const { participants } = await room.snapshot()
      const ids = clients.map((_,actor)=>participants.find(({name})=>name===`Audyt ${String(actor+1).padStart(2,'0')}`)!.id)
      expect(new Set(ids).size).toBe(14)
      const active=participants.filter(({presence})=>presence==='active')
      expect(active).toHaveLength(14)
      expect(active.every(({isBot})=>!isBot)).toBe(true)
      await rpc(tvClient,'game25_display_authorize',{...room.target,p_token:room.lobby.displayToken})
      if(!resume) await room.change('start')
      const phones=[await device(clients[0],'player',handheld),await device(clients[4],'player',handheld)]
      const others=clients.filter((_,actor)=>actor!==0&&actor!==4)
      if (fullControllers) {
        for (const client of others) phones.push(await device(client, 'player', handheld))
      }
      usage.controllers = phones.length
      if(ui) await Promise.all(phones.map(({page},i)=>page.setViewportSize(sizes[i%sizes.length])))
      let tv=await device(tvClient,'display',screen)
      let operator=await device(admin,'admin',screen)
      const playerUrl=`/play?room=${room.lobby.roomCode}`
      const tvUrl=`/display?tournament=${room.id}`
      const track = (page:Page,games=new Set<string>()) => {
        if (fullControllers) page.on('response', async response => {
          if (!response.url().endsWith('/rpc/game25_engine_snapshot')) return
          const state = await response.json().catch(() => null)
          if (state?.game?.configLocked) games.add(state.game.key)
        })
        return games
      }
      const observedGames = phones.map(({page})=>track(page))
      await Promise.all([...phones.map(({page})=>page.goto(playerUrl,{waitUntil:'domcontentloaded'})),
        tv.page.goto(tvUrl),operator.page.goto('/admin')])
      if(!resume) await expect(tv.page.getByRole('heading',{name:'Ranking generalny'})).toBeVisible({timeout:20_000})
      await expect.poll(()=>usage.realtimePeak,{timeout:20_000}).toBeGreaterThanOrEqual(phones.length + 2)
      if(ui && process.env.GAME25_EVENT_DRILL==='1'){
        await drill(room,operator.page,phones.map(p=>p.page),tv.page,s=>{observe(s);console.log(s)})
        await writeFile(info.outputPath('drill.json'),JSON.stringify({notes,usage},null,2))
        return
      }
      if (fullControllers && process.env.GAME25_MARKET_SYNC === '1') {
        await room.command('prepare', { module: 'market' })
        await room.command('configure', {
          rounds: 5, rulesSeconds: 3, negotiationSeconds: 6, votingSeconds: 60, resultSeconds: 15,
          summarySeconds: 6, rewardSeconds: 4, standingsSeconds: 12, awardSeconds: 3, botMode: 'mixed',
        })
        await room.command('begin_game')
        await phase(room, clients[0], 'voting', 1)
        const buttons = await Promise.all(phones.map(async ({page}, index) => {
          const prices = page.getByRole('textbox', { name: /^Cena/ })
          await expect(prices).toHaveCount(2, {timeout: 15_000})
          for (const input of await prices.all()) await input.fill(index % 2 ? '2,30' : '3,10')
          const button = page.getByRole('button', { name: 'Zatwierdź ceny' })
          await expect(button).toBeEnabled()
          return button
        }))
        const sent: number[] = []
        const responses = phones.map(({page}) => {
          page.on('request', request => {
            if (request.url().endsWith('/rpc/game25_market_decide')) sent.push(performance.now())
          })
          return page.waitForResponse(response => response.url().endsWith('/rpc/game25_market_decide'))
        })
        await Promise.all(buttons.map(button => button.evaluate(element => (element as HTMLButtonElement).click())))
        const replies = await Promise.all(responses.map(async response => {
          const result = await response
          const body = await result.json().catch(() => null)
          return { status: result.status(), ok: body?.ok === true, code: body?.code ?? body?.error }
        }))
        const duration = Math.round(performance.now() - Math.min(...sent))
        const spread = Math.round(Math.max(...sent) - Math.min(...sent))
        observe(JSON.stringify({duration, spread, replies}))
        expect(replies.every(reply => reply.ok)).toBe(true)
        const revealed = await phase(room, clients[0], 'revealed', 1)
        const offers = revealed.game.market?.rounds.at(-1)?.markets.flatMap(market => market.offers ?? [])
        expect(offers).toHaveLength(28)
        await expect(tv.page.locator('.market-offers').first()).toBeVisible({timeout:10_000})
        await writeFile(info.outputPath('market-sync.json'), JSON.stringify({usage, duration, spread, replies}))
        expect(usage.sqlTimeouts).toBe(0)
        return
      }
      // Other participants subscribe without refreshing a full page on each notification.
      const listeners=fullControllers ? [] : others
      for (let batch=0;batch<listeners.length;batch+=4) observers.push(...await Promise.all(
        listeners.slice(batch,batch+4).map((client)=>observeUpdates(client,room))))
      usage.observers=observers.length
      const byActor = [clients[0], clients[4], ...others].map(client => clients.indexOf(client))
      let prevRequests=usage.browserSupabaseRequests, prevTime=Date.now()
      async function sample(stage:string){
        const heap=await Promise.all(phones.map(async({page})=>{
          const cdp=await page.context().newCDPSession(page)
          try{
            await cdp.send('HeapProfiler.collectGarbage')
            return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize/104857.6)/10
          }finally{await cdp.detach()}
        }))
        const now=Date.now()
        observe(JSON.stringify({stage,heap,sockets:sockets.size,channels:[...channels.values()].reduce((s,c)=>s+c.size,0),
          rps:Math.round((usage.browserSupabaseRequests-prevRequests)*10000/(now-prevTime))/10,uiCounts,checks:layoutChecks.size}))
        prevTime=now;prevRequests=usage.browserSupabaseRequests
        await writeFile(info.outputPath('progress.json'),JSON.stringify({notes,usage},null,2))
      }
      const result=await playAudit({
        ids,scenario,target:room.target,observe,marketBeforeProbe,phones:ui,
        resumeMinority:Boolean(resume)&&!process.env.GAME25_RACE_RESTORE&&!process.env.GAME25_MUTINY_RESTORE,
        resumeMutiny:Boolean(resume)&&Boolean(process.env.GAME25_MUTINY_RESTORE),
        resumeRace:Boolean(resume)&&Boolean(process.env.GAME25_RACE_RESTORE),
        afterStage:ui?sample:undefined,
        dictatorProbe: probe ? async (game, voters, approve) => {
          expect(voters).toHaveLength(12)
          if (marketBeforeProbe) {
            const state = await room.engine(tvClient)
            expect(state.lastCompleted).toBeNull()
            expect(state.history?.some(entry => entry.key === 'market')).toBe(true)
          }
          const controllers = voters.map(actor => phones[byActor.indexOf(actor)].page)
          const choose = async (page: Page) => {
            const option = page.getByRole('button', {name: approve ? 'ZA' : 'PRZECIW', exact:true})
            await option.click({timeout:15_000})
          }
          const submit = (page: Page) => page.getByRole('button', {name:'Zatwierdź głos', exact:true}).click({timeout:15_000})
          await Promise.all(controllers.map(choose))
          console.log('dict_vote', game.dictator!.turn, new Date().toISOString())
          if (approve) {
            for (const [index, page] of controllers.slice(0,2).entries()) {
              const intercepted = page.waitForEvent('requestfailed', req => req.url().endsWith('/rpc/game25_dictator_decide'))
              await page.route('**/rest/v1/rpc/game25_dictator_decide', async route => {
                if (index === 1) {
                  const saved = await route.fetch({maxRetries:0})
                  expect((await saved.json()).ok).toBe(true)
                }
                await route.abort('connectionreset')
              }, {times:1})
              await submit(page)
              await intercepted
              await page.reload()
              const state = (await room.engine(clients[voters[index]])).game!
              expect(state.dictator!.turn).toBe(game.dictator!.turn)
              expect(state.dictator!.own!.choice !== null).toBe(index === 1)
              if (!index) await choose(page)
              else await expect(page.getByText('Decyzja zapisana.', {exact:true}).first()).toBeVisible()
            }
          }
          await Promise.all(controllers.filter((_,index)=>!approve || index!==1).map(submit))
        } : undefined,
        read(role='admin') {
          usage.sdkRequests++
          const client = role==='admin'?admin:role==='tv'?tvClient:clients[role]
          return rpc<EngineSnapshot>(client,'game25_engine_snapshot',room.target,observe)
        },
        async readHistory(game) {
          const roles = fullControllers ? [tvClient,admin,clients[0],clients[1]] : [tvClient]
          usage.sdkRequests+=roles.length
          const histories = await Promise.all(roles.map(client =>
            rpc<GameSnapshot>(client,'game25_game_history',{...room.target,p_game:game})))
          if (histories[0].key === 'minority') {
            for (const history of histories) {
              expect(history.rounds.every(round => round.ballots === null)).toBe(true)
              expect(JSON.stringify(history).includes('"color"')).toBe(false)
            }
          }
          return histories[0]
        },
        command(action,options) {
          usage.sdkRequests+=2
          return room.command(action as EngineAction,options)
        },
        async request(role,name,args,error) {
          if(ui && typeof role==='number' && (!error || error==='nomination_rejected')){
            const fingerprint=JSON.stringify([role,name,args])
            if(!seen.has(fingerprint)){
              seen.add(fingerprint)
              const phone=phones[byActor.indexOf(role)].page
              const act=name+':'+String(args.p_action??args.p_kind??'submit')
              const status=({prices:'Ceny zapisane',game25_race_move:'Ruch zapisany',
                vote:'Decyzja zapisana',expedition:'Decyzja zapisana',recruit:'Decyzja zapisana'} as Record<string,string>)[String(args.p_action??args.p_kind??name)]
              const verify=Boolean(status && !confirmations.has(act))
              if(verify) confirmations.add(act)
              await delay(verify?50:800+Math.floor(Math.random()*1850))
              try{
                await phoneDecision(phone,role,ids,name,args,async()=>(await room.engine(clients[role])).game!,observe,layoutChecks,error)
                uiCounts[act]=(uiCounts[act]??0)+1
                if(verify){
                  const visible=await phone.getByText(status,{exact:false}).first().waitFor({state:'visible',timeout:3300}).then(()=>true,()=>false)
                  observe('Potwierdzenie '+act+': '+visible)
                }
                return
              }catch(e){
                observe('Problem UI '+act+' gracz '+role)
                throw e
              }
            }
          }
          if (paced && typeof role==='number') {
            if (name==='game25_minority_vote') simultaneousRound ??= args.p_round
            // First ballot deliberately simultaneous. Later decisions have overlapping think times.
            if (name!=='game25_minority_vote' || args.p_round!==simultaneousRound) {
              const single = ['nominate','discard','enact','change'].includes(String(args.p_action))
              await delay(1200 + Math.floor(Math.random() * (single ? 1300 : 3900)))
            }
          }
          if(activeRequests===(paced ? 14 : 3)) await new Promise<void>((ready)=>queued.push(ready))
          else activeRequests++
          usage.sdkRequests++
          const client = role==='admin'?admin:role==='tv'?tvClient:clients[role]
          try { await liveRequest(client,name,args,error,observe) }
          catch (failure) {
            if (!error && typeof role==='number' && /transport|57014|HTTP 50[234]/.test(String(failure))) {
              const current = await room.engine(client).catch(()=>null)
              const game = current?.game
              const same = game?.id===args.p_game && game?.phase===args.p_phase && game?.dictator?.turn===args.p_turn
              const confirmed = current ? same && args.p_action==='vote' && game?.dictator?.own?.choice===args.p_value : null
              observe(JSON.stringify({phase:game?.phase,turn:game?.dictator?.turn,confirmed}))
              if (confirmed) return
              if (game && game.id===args.p_game && (!args.p_round || game.round?.id===args.p_round)
                && (name!=='game25_dictator_decide' || same)
                && (args.p_request || name==='game25_minority_vote' || name==='game25_market_decide')) {
                observe('Ponowienie tej samej decyzji po sprawdzeniu stanu serwera')
                return await liveRequest(client,name,args,error,observe)
              }
            }
            throw failure
          }
          finally {
            const next=queued.shift()
            if(next) next()
            else activeRequests--
          }
        },
        async afterBegin(module) {
          if (module==='market' && scenario!=='zwykły' && !ui) {
            await Promise.all(observers.map((observer)=>observer.close()))
            observe('Pomiar 12 lekkich subskrypcji zakończony po Mniejszości. Wszystkie sesje Auth pozostają aktywne.')
          }
          if (scenario==='awarie') {
            await phones[0].page.reload({waitUntil:'domcontentloaded'})
            await expect(phones[0].page.getByRole('timer').first()).toBeVisible()
            observe(`${module}: telefon odświeżony podczas gry`)
            if (module==='minority') {
              await operator.context.close()
              observe('Panel administratora zamknięty w trakcie automatycznej gry')
            }
            if (module==='race') {
              await tv.context.close()
              tv=await device(tvClient,'display',screen)
              await tv.page.goto(tvUrl)
              await expect(tv.page.getByRole('timer').first()).toBeVisible()
              if(ui){
                await expect(tv.page.locator('.race-ally')).toHaveCount(0)
                for(const actor of [0,4]){
                  const ally=(await room.engine(clients[actor])).game!.race!.own!.ally
                  await expect(phones[byActor.indexOf(actor)].page.locator('.race-ally strong')).toHaveText('Audyt '+String(ids.indexOf(ally)+1).padStart(2,'0'))
                }
                observe('Sojusznicy zgodni w dwóch sesjach, brak prywatnego pola TV')
              }
              observe('Proces TV zamknięty, ponownie otwarty i zsynchronizowany')
            }
            if (module==='mutiny') {
              await phones[1].context.close()
              phones[1]=await device(clients[4],'player',handheld)
              track(phones[1].page,observedGames[1])
              await phones[1].page.goto(playerUrl)
              await expect(phones[1].page.getByRole('timer').first()).toBeVisible()
              observe('Przeglądarka uczestnika zamknięta i otwarta w nowym kontekście')
            }
          }
          if (scenario==='skrajny' && module==='minority') {
            expect((await clients[1].rpc('game25_admin_access')).data).toBe(false)
            const game=(await room.engine()).game!
            await liveRequest(clients[1],'game25_engine_change',{...room.target,p_game:game.id,p_version:0,
              p_request:randomUUID(),p_action:'cancel',p_options:{reason:'Asercja uprawnień'}},'forbidden')
            const unavailable=await clients[1].schema('game25_private').from('score_ledger').select('units').limit(1)
            expect(unavailable.error).not.toBeNull()
            observe('Uczestnik bez uprawnień operatora i bez bezpośredniego odczytu księgi')
          }
        },
        async minorityFault(game, submit) {
          const first=phones[0]
          if(ui){
            await first.page.locator('button[data-team=green]').tap()
            const failed=first.page.waitForEvent('requestfailed',req=>req.url().endsWith('/rpc/game25_minority_vote'))
            await first.page.route('**/rest/v1/rpc/game25_minority_vote',async route=>{
              await first.context.setOffline(true)
              await route.abort('internetdisconnected')
            },{times:1})
            await first.page.getByRole('button',{name:'Potwierdź głos'}).tap()
            await failed
          }else await first.context.setOffline(true)
          await expect.poll(async ()=>(await room.engine()).game?.round?.submitted).toBe(13)
          const end=Date.parse(game.timerEnd!)
          await expect.poll(async()=>Date.parse((await room.engine()).serverNow),{timeout:15_000}).toBeGreaterThan(end)
          expect((await room.engine()).game).toMatchObject({phase:'voting',round:{submitted:13,eligible:14}})
          observe('Brakujący głos po 00:00. Odłączenie przed zapisem nie utworzyło decyzji.')
          await first.context.setOffline(false)
          const active=await room.engine(clients[0])
          expect(active.game?.yourVoted).toBe(false)
          await first.page.route('**/rest/v1/rpc/game25_minority_vote',async (route)=>{
            const response=await route.fetch()
            expect((await response.json()).ok).toBe(true)
            await route.abort('connectionreset')
          },{times:1})
          const color=COLORS[2]
          await first.page.getByRole('group',{name:'Drużyny'}).getByRole('button',{name:'Zielona'}).click()
          await first.page.getByRole('button',{name:'Potwierdź głos'}).click()
          await expect.poll(async()=>(await room.engine()).game?.rounds.some(({number})=>number===1),{timeout:12_000}).toBe(true)
          if(ui) await rpc(clients[0],'game25_minority_vote',{...room.target,p_game:game.id,p_round:game.round!.id,p_color:color})
          else await submit()
          observe('Serwer zapisał głos pomimo utraty odpowiedzi. Kolejne żądanie potwierdziło ten sam zapis.')
          const {recoveryCode}=await rpc<{recoveryCode:string}>(clients[0],'game25_player_recovery_code',room.target)
          if(ui){
            phones[0]=await device(replacement,'player',handheld)
            track(phones[0].page,observedGames[0])
            const newPhone=phones[0].page
            await newPhone.goto(playerUrl)
            await newPhone.getByRole('button',{name:'Mam kod odzyskiwania'}).tap({timeout:15000})
            await newPhone.locator('input[type=password]').fill(recoveryCode)
            await newPhone.getByRole('button',{name:'Odzyskaj dostęp'}).tap()
            await expect(newPhone.getByRole('button',{name:'Ustawienia uczestnika'})).toBeVisible({timeout:15000})
          }else await rpc(replacement,'game25_player_submit',{p_room:room.lobby.roomCode,p_request:randomUUID(),p_action:'recover',p_value:recoveryCode})
          await liveRequest(clients[0],'game25_minority_vote',{...room.target,p_game:game.id,p_round:game.round!.id,p_color:color},'forbidden')
          const player=await rpc<PlayerLobbySnapshot>(replacement,'game25_player_snapshot',{p_room:room.lobby.roomCode,p_touch:true})
          expect(player.participant.id).toBe(ids[0])
          clients[0]=replacement
          await first.context.close()
          if(!ui){
            phones[0]=await device(replacement,'player',handheld)
            track(phones[0].page,observedGames[0])
            await phones[0].page.goto(playerUrl)
          }
          observe('Odzyskanie na drugim urządzeniu zachowało uczestnika i unieważniło poprzednią sesję.')
        },
      })
      if (probe) {
        expect(usage.sqlTimeouts).toBe(0)
        expect(usage.failedRpc).toBe(0)
        await writeFile(info.outputPath('dictator-sync.json'), JSON.stringify({notes,usage}))
        return
      }
      if (scenario==='awarie') {
        operator=await device(admin,'admin',screen)
        await operator.page.goto('/admin')
        await expect(operator.page.getByRole('heading',{name:'Ranking generalny'})).toBeVisible()
      }
      const winners = result.totals.flatMap((units, i) => units===Math.max(...result.totals)
        ? [participants.find(p=>p.id===ids[i])!.name] : [])
      await room.change('finish')
      await expect(tv.page.getByRole('region',{name:'Wielki finał'})).toBeVisible({timeout:16_000})
      if (scenario==='awarie') {
        await tv.context.setOffline(true)
        if(ui){
          await tv.context.close()
          tv=await device(tvClient,'display',screen)
          await tv.page.goto(tvUrl)
          await expect(tv.page.getByRole('region',{name:'Wielki finał'})).toBeVisible()
        }else{
          await expect.poll(()=>sockets.size).toBeLessThan(usage.realtimePeak)
          await tv.context.setOffline(false)
          await tv.page.reload()
        }
        observe('Ponowne zestawienie połączenia TV w trakcie wielkiego finału')
      }
      const reveal = tv.page.locator('[data-scene="winner"] .grand-names li')
      await expect(reveal).toHaveCount(winners.length,{timeout:25_000})
      expect((await reveal.allTextContents()).sort()).toEqual(winners.sort())
      const final = tv.page.getByRole('region',{name:'Finał turnieju'})
      await expect(final).toBeVisible({timeout:25_000})
      await expect(final.locator('tbody tr')).toHaveCount(14)
      expect((await final.locator('[data-place="1"] li span').allTextContents()).sort()).toEqual(winners)
      const finalState = await room.engine(tvClient)
      for (const row of finalState.ranking) {
        expect(row.units).toBe(result.totals[ids.indexOf(row.id)])
        expect(row.place).toBe(1+result.totals.filter(total=>total>row.units).length)
      }
      observe('Zwycięzcy i klasyfikacja TV zgodni z przeliczeniem: '+winners.join(', '))
      if (fullControllers) expect(observedGames.map(games => games.size)).toEqual(Array(14).fill(process.env.GAME25_MUTINY_RESTORE?1:process.env.GAME25_RACE_RESTORE?2:5))
      expect(usage.browser429).toBe(0)
      expect(usage.realtimeFrames).toBeGreaterThan(0)
      expect(observers.every(({revisions})=>revisions.length>0)).toBe(true)
      usage.observerFrames=observers.reduce((total,observer)=>total+observer.revisions.length,0)
      const file=info.outputPath('audyt.json')
      await writeFile(file,JSON.stringify({scenario,elapsedSeconds:Math.round((Date.now()-started)/1000),...result,notes,usage},null,2))
      await info.attach('audyt', {path:file,contentType:'application/json'})
    } catch (error) {
      failed=true
      await writeFile(info.outputPath('przebieg-czesciowy.json'),JSON.stringify({scenario,notes,usage},null,2))
      throw error
    } finally {
      await Promise.allSettled(contexts.map((context)=>context.close()))
      await Promise.allSettled(observers.map((observer)=>observer.close()))
      if (failed) console.log('Zachowano pokój testowy do sprawdzenia w panelu administratora.')
      else await room.finish()
    }
  })
}
