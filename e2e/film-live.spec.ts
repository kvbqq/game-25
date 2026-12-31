import { test, expect } from '@playwright/test'
import { liveAdmin, liveGuests, liveRoom, rpc, seedBrowser } from './live-support'
import type { LiveClient } from './live-support'
import type { GameModule } from '../src/domain/engine'

const hosted=process.env.GAME25_HOSTED_E2E==='1'
test.use({channel:'chrome', launchOptions:{args:[hosted?'--autoplay-policy=document-user-activation-required':'--autoplay-policy=no-user-gesture-required']}})
test('filmy · izolowany pokój', async ({browser,baseURL})=>{
  test.setTimeout(400_000)
  const admin=await liveAdmin()
  const [viewer,player]=await liveGuests(2)
  const room=await liveRoom(admin)
  async function tab(user:LiveClient,role:'admin'|'display'|'player',url:string){
    const c=await browser.newContext({baseURL,viewport:role==='player'?{width:375,height:667}:{width:1280,height:720}})
    await seedBrowser(c,baseURL!,user,role,room.id)
    const page=await c.newPage()
    if(role==='display')await page.addInitScript(()=>{
      if(!localStorage.getItem('game25-tv-mix-v1'))localStorage.setItem('game25-tv-mix-v1',JSON.stringify({musicEnabled:false}))
    })
    page.on('request',req=>{if(role!=='display'&&req.url().includes('game25-instructions/'))otherRequests++})
    page.on('pageerror',()=>errors++)
    await page.goto(url,{waitUntil:'domcontentloaded'})
    return page
  }
  let otherRequests=0,errors=0
  try{
    await room.join(player,'Próba')
    await rpc(viewer,'game25_display_authorize',{...room.target,p_token:room.lobby.displayToken})
    await room.change('start')
    const [operator,tv,phone]=await Promise.all([tab(admin,'admin','/admin'),tab(viewer,'display','/display?tournament='+room.id),
      tab(player,'player','/play?room='+room.lobby.roomCode)])
    let panel=operator
    const click=(name:string)=>panel.getByRole('button',{name,exact:true}).click({timeout:14000})
    const video=tv.locator('video')
    const current=()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)
    const film=async()=> (await room.engine()).film?.state??'none'
    const playing=async()=>{
      await expect.poll(film,{timeout:20000}).toBe('playing')
      await expect.poll(current,{timeout:12000}).toBeGreaterThan(.6)
      const g=(await room.engine()).game!
      expect(g.timerEnd).toBeNull()
      expect(g.configLocked).toBe(false)
      await expect(phone.getByText('Obejrzyj instrukcję na telewizorze')).toBeVisible()
      expect(await phone.locator('button,[role=timer]').count()).toBe(0)
      expect(await video.evaluate((v:HTMLVideoElement)=>[v.videoWidth,v.videoHeight,v.paused,v.muted,v.controls,v.loop,v.volume,v.getVideoPlaybackQuality().totalVideoFrames>0]))
        .toEqual([1920,1080,false,false,false,false,1,true])
      console.log('Odtwarzanie 1080p',g.key)
    }
    const titles={minority:'Mniejszość',market:'Targ',dictator:'Dyktatora',race:'Środkowy Wyścig',mutiny:'Bunt na Statku'}
    const first={minority:'voting',market:'negotiation',dictator:'dict_roles',race:'voting',mutiny:'mutiny_expedition'}
    const rules=async(module:GameModule,wait:boolean)=>{
      const start=panel.getByRole('button',{name:'Rozpocznij rozgrywkę',exact:true})
      const intro=tv.locator('.show-intro,.race-intro')
      await expect(start).toBeEnabled({timeout:18000})
      await expect(intro).toBeVisible({timeout:10000})
      await expect(video).not.toBeVisible()
      await expect(phone.getByText('Obejrzyj instrukcję na telewizorze')).not.toBeVisible()
      await expect(tv.getByRole('timer')).toHaveCount(0)
      await expect(phone.getByRole('timer')).toHaveCount(0)
      const before=await room.engine()
      expect(before.game).toMatchObject({key:module,phase:'rules',timerEnd:null,configLocked:true,paused:false})
      if(wait){
        const seconds=before.game!.config.rulesSeconds!
        console.log('Zasady bez zegara',module,'sprawdzam po',seconds+2,'s')
        if(module==='minority'){
          await panel.reload({waitUntil:'domcontentloaded'})
          await tv.reload({waitUntil:'domcontentloaded'})
          await expect(start).toBeEnabled({timeout:12000})
          await expect(intro).toBeVisible()
          await phone.context().setOffline(true)
          await phone.waitForTimeout(1500)
          await phone.context().setOffline(false)
          await phone.reload({waitUntil:'domcontentloaded'})
          await expect(phone.locator('[data-phase="rules"]').first()).toBeVisible({timeout:12000})
        }
        await tv.waitForTimeout((seconds+2)*1000)
      }
      const after=await room.engine(viewer)
      expect(after.version).toBe(before.version)
      expect(after.game).toMatchObject({phase:'rules',timerEnd:null})
      await expect(intro).toBeVisible()
      await start.dblclick({timeout:10000})
      await expect.poll(async()=>(await room.engine()).game?.phase,{timeout:10000}).toBe(first[module])
      const started=(await room.engine()).game!
      expect(started.timerEnd).toBeTruthy()
      expect(started.config).toEqual(before.game!.config)
      await expect(intro).not.toBeVisible()
      await expect(tv.getByRole('timer').first()).toBeVisible({timeout:10000})
      await expect(start).toHaveCount(0)
      console.log('Ręczny start OK',module,started.phase)
    }
    const prepare=async(module:GameModule)=>{
      if((await room.engine()).game) await room.command('cancel',{reason:'Test odtwarzacza'})
      await room.command('prepare',{module})
      await expect(panel.getByRole('button',{name:'Rozpocznij '+titles[module],exact:true})).toBeVisible({timeout:12000})
    }
    const unblock=async()=>{
      await expect.poll(film,{timeout:16000}).toMatch(/^(blocked|playing)$/)
      if(await film()==='blocked'){
        await expect(panel.getByText(/Na TV kliknij/)).toBeVisible()
        await tv.getByRole('button',{name:'Odtwórz film z dźwiękiem'}).click()
      }
    }
    if(hosted){
      expect(Object.keys((await room.engine()).films??{}).sort()).toEqual(Object.keys(titles).sort())
      for(const module of Object.keys(titles) as GameModule[]){
        await prepare(module)
        await click('Rozpocznij '+titles[module])
        await unblock()
        await playing()
        await expect(panel.getByRole('button',{name:'Pauza filmu'})).toBeVisible()
        if(module==='mutiny'){
          await panel.close()
          await expect(tv.locator('.show-intro')).toBeVisible({timeout:115000})
          panel=await tab(admin,'admin','/admin')
          console.log('Naturalny koniec filmu i ponowne otwarcie panelu')
        }else await click('Pomiń film i przejdź do zasad')
        await rules(module,true)
      }
    }else{
      await prepare('minority')
      await click('Rozpocznij bez filmu')
      await rules('minority',false)
      await tv.route('**/game25-instructions/market-*.mp4*',r=>r.abort())
      await prepare('market')
      await tv.reload({waitUntil:'domcontentloaded'})
      await click('Rozpocznij Targ')
      await rules('market',false)
      await tv.unrouteAll()
      await prepare('race')
      const films=panel.getByLabel('Pokazuj filmy przed konkurencjami')
      await films.click()
      await expect(films).not.toBeChecked()
      expect((await room.engine()).filmsEnabled).toBe(false)
      await expect(panel.getByRole('button',{name:'Rozpocznij bez filmu'})).toHaveCount(0)
      await click('Rozpocznij Środkowy Wyścig')
      await rules('race',false)
      console.log('Bez filmu, błąd pobierania i wyłączone prezentacje OK')
    }
    expect(otherRequests).toBe(0)
    expect(errors).toBe(0)
  }finally{await room.finish()}
})
