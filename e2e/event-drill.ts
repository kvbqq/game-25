import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { LiveRoom } from './live-support'
import { setTimeout as delay } from 'node:timers/promises'

export async function drill(room:LiveRoom, admin:Page, phones:Page[], tv:Page, note:(s:string)=>void) {
  const button=(name:string)=>admin.getByRole('button',{name,exact:true})
  const state=async()=> (await room.engine()).game
  const phase=async(name:string)=>expect.poll(async()=> (await state())?.phase,{timeout:15000}).toBe(name)
  async function options(){
    const s=admin.locator('summary').filter({hasText:/^Opcje zaawansowane$/})
    if(!await button('Anuluj konkurencję').isVisible()) await s.click()
  }
  async function action(name:string, reason?:string){
    const confirm=async(d:import('@playwright/test').Dialog)=>{
      if(d.type()==='prompt') await d.accept(reason??'Próba obsługi awarii')
      else await d.accept()
    }
    admin.on('dialog',confirm)
    try{
      const [response]=await Promise.all([admin.waitForResponse(r=>r.url().endsWith('/rpc/game25_engine_change'),{timeout:15000}),button(name).click({timeout:12000})])
      const data=await response.json()
      if(name!=='Wymuś zamknięcie decyzji')expect(data.error,name).toBeUndefined()
      return data
    }finally{admin.off('dialog',confirm)}
  }
  if(!process.env.GAME25_DRILL_ID){
  await room.command('prepare',{module:'race'})
  const initial=(await state())!.id
  await action('Rozpocznij Środkowy Wyścig')
  await action('Zakończ prezentację zasad')
  await phase('voting')
  await options()
  expect((await action('Wymuś zamknięcie decyzji')).error).toBe('missing_moves')
  await expect(admin.getByText(/Brakuje wymaganych ruchów/).first()).toBeVisible()
  note('Wyścig: widoczny przycisk, missing_moves, komunikat panelu, bez zmiany rundy')
  await action('Pauza')
  const ms=(await state())!.timerRemainingMs
  await action('Dodaj 30 sekund')
  expect((await state())!.timerRemainingMs).toBe(ms+30000)
  const online=async()=> (await room.snapshot()).participants.filter(p=>p.connection==='connected'&&!p.isBot).length
  await expect.poll(online).toBe(14)
  await Promise.all(phones.map(p=>p.context().setOffline(true)))
  await delay(68000)
  await expect.poll(online,{timeout:12000}).toBe(0)
  expect((await state())!.timerRemainingMs).toBe(ms+30000)
  await Promise.all(phones.map(p=>p.context().setOffline(false)))
  await expect.poll(online,{timeout:30000}).toBe(14)
  await action('Wznów')
  await Promise.all(phones.map(p=>expect(p.locator('.race-cards button').first()).toBeEnabled({timeout:18000})))
  note('Pauza i +30 s, 14→0→14 po ponad 68 s, wszystkie telefony odblokowane po wznowieniu')
  await options()
  for (const reason of [null,'   ']) {
    admin.once('dialog',d=>reason===null?d.dismiss():d.accept(reason))
    await button('Anuluj konkurencję').click()
    await delay(500)
    await phase('voting')
  }
  await action('Anuluj konkurencję','x')
  await phase('cancelled')
  note('Anulowanie: odrzucenie okna i spacje bez skutku, jedna litera wystarcza do anulowania')
  await action('Wróć do menu')
  await action('Środkowy Wyścig')
  expect((await state())!.id).not.toBe(initial)
  await action('Rozpocznij Środkowy Wyścig')
  await action('Zakończ prezentację zasad')
  await phase('voting')
  await options()
  await action('Anuluj konkurencję')
  await phase('cancelled')
  await action('Wróć do menu')
  note('Powtórny start Wyścigu z nowym ID, pominięcie pozostałych gier')
  await room.command('prepare',{module:'minority'})
  await room.command('configure',{...(await state())!.config,rounds:1,rulesSeconds:15,votingSeconds:4,resultSeconds:3,standingsSeconds:4})
  }
  await expect(admin.getByLabel('Zasady w sekundach')).toHaveValue('15')
  await action('Rozpocznij Mniejszość')
  await action('Pomiń fazę')
  await phase('voting')
  const first=phones[0]
  const red=first.locator('[data-team=red]')
  await red.click()
  await first.reload()
  const send=first.getByRole('button',{name:'Potwierdź głos'})
  await expect(send).toBeDisabled()
  await red.click()
  let calls=0
  first.on('request',req=>{if(req.url().endsWith('/rpc/game25_minority_vote')) calls++})
  await send.click({clickCount:2})
  const saved=first.getByText(/Głos zapisany/).first()
  await expect(saved).toBeVisible()
  await first.reload()
  await expect(saved).toBeVisible()
  expect(calls).toBe(1)
  note('Odświeżenie przed i po głosie, dwuklik: jedno żądanie i trwałe potwierdzenie')
  const late=phones[1]
  await late.locator('[data-team=blue]').click()
  let release!:()=>void
  const gate=new Promise<void>(r=>{release=r})
  await late.route('**/rpc/game25_minority_vote',async route=>{await gate;await route.continue()},{times:1})
  const wait=late.waitForRequest(r=>r.url().endsWith('/rpc/game25_minority_vote'))
  await late.getByRole('button',{name:'Potwierdź głos'}).click()
  await wait
  await options()
  const response=late.waitForResponse(r=>r.url().endsWith('/rpc/game25_minority_vote'))
  await action('Wymuś zamknięcie decyzji')
  release()
  const error=(await (await response).json()).error
  expect(error).toBeTruthy()
  note('Ręczne pominięcie fazy, głos w trakcie zmiany fazy odrzucony: '+error)
  await expect.poll(async()=>await state(),{timeout:20000}).toBeNull()
  const before=await room.engine()
  expect(before.history).toHaveLength(1)
  admin.once('dialog',d=>d.accept())
  await button('Zakończ turniej').click()
  await expect(tv.getByRole('region',{name:'Wielki finał'})).toBeVisible({timeout:12000})
  await tv.reload()
  await expect(tv.getByRole('region',{name:'Finał turnieju'})).toBeVisible({timeout:25000})
  expect((await room.engine()).ranking).toEqual(before.ranking)
  note('Wcześniejszy finał i odświeżenie TV, zgodny ranking')
}
