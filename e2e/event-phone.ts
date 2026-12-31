import {expect} from '@playwright/test'
import type {Page,Locator} from '@playwright/test'
import {fruitLabels} from '../src/domain/market'
import type {Fruit} from '../src/domain/market'
import {roleNames} from '../src/domain/dictator'
import type {GameSnapshot} from '../src/domain/engine'

export const sizes=[{width:320,height:568},{width:375,height:667},{width:390,height:844},{width:430,height:932}]
export async function inspectLayout(page:Page){
  return page.evaluate(()=>{
    const visible=[...document.querySelectorAll('button,input,select,summary')].filter(e=>e.getBoundingClientRect().width>0)
    const clipped=visible.filter(el=>{
      const r=el.getBoundingClientRect()
      return r.left < -1 || r.right>innerWidth+1 || (el.tagName==='BUTTON'&&el.scrollWidth>el.clientWidth+2)
    })
    return {width:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,clipped:clipped.length}
  })
}
export async function phoneDecision(page:Page, actor:number, ids:string[], rpc:string,args:Record<string,unknown>,
    own:()=>Promise<GameSnapshot>,note:(s:string)=>void,checks:Set<string>,expectedError?:string){
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const action=String(args.p_action??args.p_kind??rpc)
  const value=String(args.p_value)
  const key=rpc+':'+action+':'+page.viewportSize()!.width
  const verify=!checks.has(key)
  const tap=async(l:Locator)=>l.tap({timeout:11000})
  let send:Locator
  let confirm=false
  if(rpc==='game25_minority_vote'){
    const pick=page.locator('button[data-team='+String(args.p_color)+']')
    await tap(pick)
    await expect(pick).toHaveAttribute('aria-pressed','true')
    send=button('Potwierdź głos')
  }else if(rpc==='game25_market_decide'){
    const o=args.p_options as {from:Fruit;to:Fruit;prices:Record<Fruit,number>;secret:Fruit|null;recipient:string|null}
    if(action==='change'){
      await tap(page.locator('summary').filter({hasText:'Użyj ZMIANY'}))
      await page.getByLabel('Opuszczasz rynek').selectOption(o.from)
      await page.getByLabel('Wchodzisz na rynek').selectOption(o.to)
      send=button('Zatwierdź ZMIANĘ')
      confirm=true
    }else if(action==='prices'){
      await expect(page.locator('.market-prices input[type=range]')).toHaveCount(2,{timeout:12000})
      for(const [fruit,price] of Object.entries(o.prices)){
        const name=fruitLabels[fruit as Fruit]
        const input=page.getByLabel('Cena — '+name,{exact:true})
        if(actor===0&&verify){
          await tap(page.getByLabel('Ustaw cenę — '+name))
          await tap(button('Podnieś cenę — '+name))
          await tap(button('Obniż cenę — '+name))
        }
        await input.fill((price/10).toFixed(2).replace('.',','))
        await expect(page.getByLabel('Ustaw cenę — '+name)).toHaveValue(String(price))
      }
      if(o.secret)await page.locator('.market-controls select').selectOption(o.secret)
      send=button('Zatwierdź ceny')
    }else{
      await page.getByLabel('Nagroda zwycięzcy',{exact:true}).selectOption(o.recipient??'none')
      send=button('Zatwierdź nagrodę')
    }
  }else if(rpc==='game25_dictator_decide'){
    const root=page.locator('.dict-phone-decision')
    if(action==='ability'){
      const section=page.locator('details.action-disclosure').filter({has:page.locator('select')})
      await tap(section.locator('summary'))
      await section.locator('select').selectOption(value)
      send=button('Zatwierdź zdolność')
      confirm=true
    }else if(action==='vote'){
      await tap(button(value==='yes'?'ZA':'PRZECIW'))
      send=button('Zatwierdź głos')
    }else if(action==='nominate'||action==='identify'){
      await root.locator('select').selectOption(value,{timeout:12000})
      send=action==='nominate'?button('Nominuj i rozpocznij głosowanie'):button('Zatwierdź głos')
      confirm=action==='nominate'
    }else{
      const hand=(await own()).dictator!.own!.hand
      const cards=root.locator('.dict-phone-hand button')
      await expect(cards).toHaveCount(hand.length,{timeout:10000})
      const index=hand.findIndex(c=>String(c.index)===value)
      expect(index).toBeGreaterThanOrEqual(0)
      await expect(cards.nth(index)).toHaveAttribute('data-law',hand[index].law)
      await tap(cards.nth(index))
      send=button('Odrzuć wybraną ustawę')
      confirm=true
    }
    if(verify){
      const role=(await own()).dictator!.own!.role
      await expect(page.locator('summary').filter({hasText:'Twoja rola: '+roleNames[role]})).toBeVisible()
    }
  }else if(rpc==='game25_race_move'){
    const card=Number(args.p_card)
    await tap(page.locator('.race-cards button').nth(card-1))
    await tap(button(args.p_direction===1?'Do przodu':'Do tyłu'))
    if(card>3)await page.locator('.race-controls select').selectOption(String(args.p_target))
    send=button('Zatwierdź ruch')
  }else if(rpc==='game25_mutiny_decide'){
    const picks=page.locator('.mutiny-pick')
    if(action==='expedition')await tap(page.locator('.mutiny-pick[data-expedition='+value+']'))
    else if(action==='recruit')await tap(picks.filter({hasText:'Audyt '+String(ids.indexOf(value)+1).padStart(2,'0')}))
    else await tap(page.locator('.mutiny-vote-options button').filter({
      has:page.locator('strong',{hasText:value==='mutiny'?/^Bunt$/:/^Lojalność$/}),
    }))
    send=button('Zatwierdź decyzję')
  }else throw Error('Nieobsługiwana decyzja '+rpc)
  if(verify){
    const layout=await inspectLayout(page)
    if(layout.overflow>1||layout.clipped)note(JSON.stringify({action,...layout}))
    checks.add(key)
  }
  if(confirm)page.once('dialog',d=>d.accept())
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/rpc/'+rpc),{timeout:17000}),tap(send)
  ])
  const result=await response.json()
  if(expectedError)expect(result.error).toBe(expectedError)
  else if(!result.ok)throw Error(rpc+' '+action+' '+(result.error??result.code??response.status()))
  if(action==='ability'){
    await expect(page.locator('dialog.action-dialog')).toBeVisible({timeout:8000})
    if((await own()).dictator!.own!.role==='detective'){
      await expect(page.locator('dialog .dict-proof-result')).toHaveAttribute('data-observation','democrat')
    }
    await tap(button('Zamknij'))
  }
}

