import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { devices, expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import type { PGlite } from '@electric-sql/pglite'
import { accepted, createLocalActor, localRpc, openLocalDb } from '../supabase/local-db'
import type { LocalActor } from '../supabase/local-db'
import { localTournament } from '../supabase/local-engine'
import { FRUITS } from '../src/domain/market'
import { qrDestination } from './qr'
import { effectPeak, installAudioProbe, readAudio } from './audio-probe'

const params: Record<string, readonly string[]> = {
  game25_admin_rooms: [],
  game25_admin_snapshot: ['p_tournament'],
  game25_admin_change: ['p_tournament', 'p_request', 'p_action', 'p_version', 'p_participant', 'p_value'],
  game25_engine_snapshot: ['p_tournament'],
  game25_finale_skip: ['p_tournament'],
  game25_game_history: ['p_tournament','p_game'],
  game25_race_move: ['p_tournament','p_game','p_round','p_request','p_card','p_direction','p_target'],
  game25_mutiny_decide: ['p_tournament','p_game','p_round','p_request','p_kind','p_value'],
  game25_player_snapshot: ['p_room', 'p_touch'],
  game25_player_submit: ['p_room', 'p_request', 'p_action', 'p_value'],
  game25_player_recovery_code: ['p_tournament'],
  game25_admin_diagnostics: ['p_tournament'],
  game25_display_snapshot: ['p_tournament'],
  game25_display_authorize: ['p_tournament', 'p_token'],
  game25_engine_change: ['p_tournament', 'p_game', 'p_version', 'p_request', 'p_action', 'p_options'],
  game25_minority_vote: ['p_tournament', 'p_game', 'p_round', 'p_color'],
  game25_market_decide: ['p_tournament', 'p_game', 'p_round', 'p_action', 'p_options'],
  game25_dictator_decide: ['p_tournament', 'p_game', 'p_turn', 'p_phase', 'p_request', 'p_action', 'p_value'],
  game25_test_create: ['p_request'],
  game25_test_change: ['p_tournament', 'p_request', 'p_action', 'p_options'],
  game25_test_reset: ['p_tournament', 'p_request'],
  game25_test_tick: ['p_tournament', 'p_round'],
  game25_cleanup_preview: [],
  game25_cleanup_apply: ['p_items'],
}

async function localSession(context: BrowserContext, db: PGlite, baseURL: string, role: string, actor: LocalActor) {
  const project = new URL(baseURL)
  const expires = Math.floor(Date.now() / 1000) + 3600
  const user = { id: actor.id, is_anonymous: actor.anonymous, aud: 'authenticated', role: 'authenticated' }
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const claims = Buffer.from(JSON.stringify({ sub: actor.id, exp: expires, role: 'authenticated' })).toString('base64url')
  await context.addInitScript(({ host, key, session }) => {
    if (location.host === host && !localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(session))
  }, { host: project.host, key: `game25-${project.host}-${role}`, session: {
    access_token: `${header}.${claims}.local-test`, refresh_token: 'local-test', expires_at: expires, token_type: 'bearer', user,
  } })

  await context.route(`${project.origin}/rest/v1/rpc/**`, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1) ?? ''
    const keys = params[name]
    if (!keys) {
      await route.fulfill({ status: 404, json: { code: 'PGRST202' } })
      return
    }
    const input = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
    try { await route.fulfill({ json: await localRpc(db, actor, name, keys.map((key) => input[key])) }) }
    catch (error) {
      await route.fulfill({ status: 400, json: { code: 'P0001', message: error instanceof Error ? error.message : 'db_error' } })
    }
  })
}

async function wake(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}

function latch() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, resolve: release }
}

async function prepareManual(admin: Page) {
  const menu = admin.getByRole('region', { name: 'Menu konkurencji' })
  await menu.getByText('Opcje zaawansowane', { exact: true }).click()
  await menu.getByRole('button', { name: 'Przygotuj Mniejszość w trybie ręcznym' }).click()
}

function startLocalWorker(db: PGlite) {
  let running: Promise<unknown> | undefined
  let failure: unknown
  const interval = setInterval(() => {
    running ??= db.query('select game25_private.run_automation()')
      .catch((error: unknown) => { failure = error }).finally(() => { running = undefined })
  }, 300)
  return async () => { clearInterval(interval); await running; if (failure) throw failure }
}

test('trzy widoki rozgrywają rundę, zachowują tajność, odtwarzają stan i pokazują ranking', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
  const db = await openLocalDb()
  const adminContext = await browser.newContext({ baseURL })
  const phoneContext = await browser.newContext({ baseURL, viewport: { width: 360, height: 800 } })
  const tvContext = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 } })

  try {
    await db.exec('update game25_private.engine_settings set allow_small_games = true')
    const room = await localTournament(db, 3)
    await localSession(adminContext, db, baseURL, 'admin', room.admin)
    await localSession(phoneContext, db, baseURL, 'player', room.players[0])
    await localSession(tvContext, db, baseURL, 'display', room.tv)
    const admin = await adminContext.newPage()
    const phone = await phoneContext.newPage()
    const tv = await tvContext.newPage()

    await admin.goto('/admin')
    await prepareManual(admin)
    await admin.getByLabel('Liczba rund').fill('1')
    await admin.getByRole('button', { name: 'Zapisz ustawienia' }).click()
    await expect.poll(async () => (await room.engine()).game?.config.rounds).toBe(1)
    await admin.getByRole('button', { name: 'Rozpocznij Mniejszość' }).click()
    await admin.getByRole('button', { name: 'Uruchom lub wznów timer' }).click()
    await phone.goto(`/play?room=${room.roomCode}`)
    await tv.goto(`/display?tournament=${room.id}`)
    await expect(tv.getByRole('timer')).toBeVisible()
    const recovery = phone.getByRole('region', { name: 'Twój kod odzyskiwania' })
    await expect(recovery).toHaveCount(0)
    await phone.getByRole('button', { name: 'Ustawienia uczestnika' }).click()
    await expect(phone.getByRole('dialog')).toBeVisible()
    await phone.getByRole('button', { name: 'Pokaż kod odzyskiwania' }).click()
    const recoveryCode = recovery.locator('code')
    await expect(recoveryCode).toHaveText(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/)
    await phoneContext.grantPermissions(['clipboard-read', 'clipboard-write'])
    await recovery.getByRole('button', { name: 'Skopiuj kod' }).click()
    await expect(recovery.getByRole('status')).toHaveText('Kod skopiowany.')
    expect(await phone.evaluate(() => navigator.clipboard.readText())).toBe(await recoveryCode.textContent())
    await recovery.getByRole('button', { name: 'Ukryj kod' }).click()
    await expect(recovery).toHaveCount(0)
    await phone.getByRole('button', { name: 'Zamknij ustawienia' }).click()
    await admin.getByRole('button', { name: 'Wstrzymaj konkurencję' }).click()
    await expect(admin.getByText('Pauza · Negocjacje')).toBeVisible()
    await admin.reload()
    await expect(admin.getByText('Pauza · Negocjacje')).toBeVisible()
    await tv.reload()
    await expect(tv.getByText('Pauza · Negocjacje')).toBeVisible()
    await admin.getByRole('button', { name: 'Wznów konkurencję' }).click()
    await admin.getByRole('button', { name: 'Otwórz głosowanie' }).click()
    await phone.reload()
    await tv.reload()

    const options = phone.getByRole('group', { name: 'Drużyny' })
    await expect(options.getByRole('button')).toHaveCount(3)
    await expect(options.getByRole('button', { name: 'Czerwona' })).toBeVisible()
    await expect(options.getByRole('button', { name: 'Niebieska' })).toBeVisible()
    await options.getByRole('button', { name: 'Zielona' }).click()
    await phone.getByRole('button', { name: 'Potwierdź głos' }).click()
    await expect(phone.getByText(/Głos zapisany/)).toBeVisible()

    await phoneContext.setOffline(true)
    await expect(phone.getByText('Utracono połączenie. Trwa ponowne łączenie.')).toBeVisible()
    await phoneContext.setOffline(false)
    await expect(phone.getByText('Utracono połączenie. Trwa ponowne łączenie.')).toHaveCount(0)
    await phone.reload()
    await expect(phone.getByText(/Głos zapisany/)).toBeVisible()

    const state = await room.engine()
    if (!state.game?.round) throw new Error('Brakuje rundy testowej')
    accepted(await room.vote(room.players[1], 'red', state.game.id, state.game.round.id))
    accepted(await room.vote(room.players[2], 'red', state.game.id, state.game.round.id))
    await wake(admin)
    await expect(admin.getByText('Oddane głosy 3 / 3')).toBeVisible()
    await expect(tv.getByText(/Wygrywa drużyna/)).toHaveCount(0)
    await admin.getByRole('button', { name: 'Zamknij głosowanie' }).click()
    await admin.getByRole('button', { name: 'Ujawnij wyniki rundy' }).waitFor()
    await tv.reload()
    await expect(tv.getByText('Głosowanie zamknięte', { exact: true })).toBeVisible()
    await expect(tv.getByText(/Wygrywa drużyna/)).toHaveCount(0)

    await admin.getByRole('button', { name: 'Ujawnij wyniki rundy' }).click()
    await expect(admin.getByText('Wyniki rundy', { exact: true })).toBeVisible()
    await tv.reload()
    await expect(tv.getByText(/Wygrywa drużyna zielona/)).toBeVisible()
    await expect(tv.getByText('Indywidualne głosy', { exact: true })).toHaveCount(0)
    admin.on('dialog', (dialog) => dialog.accept())
    await admin.getByRole('button', { name: 'Rozlicz konkurencję' }).click()
    await expect(admin.getByText('Wyniki konkurencji', { exact: true })).toBeVisible()
    await phone.reload()
    await expect(phone.getByText('Indywidualne głosy', { exact: true })).toHaveCount(0)
    await expect(phone.getByText('Ranking generalny', { exact: true })).toHaveCount(0)
    await expect(phone.getByRole('row', { name: /Gracz 1.*\+10,0/ })).toHaveClass('ranking-self')
    await admin.getByRole('button', { name: 'Wróć do menu' }).click()
    await expect(phone.getByRole('heading', { name: 'Rozegrane konkurencje: 1' })).toBeVisible()
    const self = phone.getByRole('row', { name: /Gracz 1.*10,0/ })
    await expect(self).toHaveClass('ranking-self')
    await expect(self.getByText('Ty', { exact:true })).toHaveCount(0)
  } finally {
    await Promise.all([adminContext.close(), phoneContext.close(), tvContext.close()])
    await db.close()
  }
})

for (const bots of [11, 13]) {
  test(`pięć rund i podium z jednym graczem oraz ${bots} botami`, async ({ browser, baseURL }) => {
    test.setTimeout(110_000)
    if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
    const db = await openLocalDb()
    const stopWorker = startLocalWorker(db)
    const adminContext = await browser.newContext({ baseURL })
    const phoneContext = await browser.newContext({ baseURL, viewport: { width: 360, height: 800 } })
    const tvContext = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 } })

    try {
      await localSession(adminContext, db, baseURL, 'admin', await createLocalActor(db, 'admin'))
      await localSession(phoneContext, db, baseURL, 'player', await createLocalActor(db))
      await localSession(tvContext, db, baseURL, 'display', await createLocalActor(db))
      const admin = await adminContext.newPage()
      const phone = await phoneContext.newPage()
      const tv = await tvContext.newPage()
      admin.on('dialog', (dialog) => dialog.accept())
      await admin.goto('/admin')
      await admin.getByRole('button', { name: 'Utwórz turniej testowy' }).click()
      await expect(admin.getByText('Turniej testowy', { exact: true })).toBeVisible()
      const panel = admin.getByRole('region', { name: 'Boty' })
      await expect(panel.getByText('Gracze 0 · Boty 13 · Razem 13 / 15')).toBeVisible()
      await expect(admin.getByRole('region', { name: 'Bieżący turniej testowy' }).getByRole('button', { name: 'Otwórz turniej' })).toBeVisible()

      const registration = admin.getByRole('region', { name: 'Rejestracja' })
      const room = (await registration.locator('.room-code').textContent()) ?? ''
      expect(room).toMatch(/^[0-9]{6}$/)
      const displayLink = new URL(await registration.getByRole('link', { name: 'Otwórz ekran TV' }).getAttribute('href') ?? '')
      await tv.goto(`/display${displayLink.search}${displayLink.hash}`)
      await tv.getByRole('button', { name: 'Połącz ekran' }).click()
      await expect(tv.getByText('Turniej testowy', { exact: true })).toBeVisible()

      await phone.goto(`/play?room=${room}`)
      await phone.getByLabel('Imię lub pseudonim').fill('Gracz testowy')
      await phone.getByRole('button', { name: 'Dołącz do gry' }).click()
      await expect(phone.getByText('Turniej testowy', { exact: true })).toBeVisible()
      await wake(admin)
      await expect(panel.getByText('Gracze 1 · Boty 13 · Razem 14 / 15')).toBeVisible()
      if (bots === 11) {
        for (const [index, name] of ['Bot 01', 'Bot 02', 'Bot 03'].entries()) {
          await admin.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Usuń bota' }).click()
          await expect(panel.getByText(`Gracze 1 · Boty ${12 - index} · Razem ${13 - index} / 15`)).toBeVisible()
        }
        await panel.getByRole('button', { name: 'Uzupełnij do 12' }).click()
      }
      await expect(panel.getByText(`Gracze 1 · Boty ${bots} · Razem ${bots + 1} / 15`)).toBeVisible()

      await panel.getByText('Scenariusz głosów botów').click()
      await panel.getByLabel('Czerwona').fill(String(bots))
      await panel.getByRole('button', { name: 'Zapisz rozkład' }).click()
      await expect(panel.getByText(/Ustawiono rozkład/)).toBeVisible()
      await admin.getByRole('button', { name: 'Rozpocznij turniej' }).click()
      await prepareManual(admin)
      await admin.getByRole('button', { name: 'Rozpocznij Mniejszość' }).click()

      for (let round = 1; round <= 5; round++) {
        await admin.getByRole('button', { name: 'Otwórz głosowanie' }).click()
        await expect(admin.getByText(new RegExp(`Oddane głosy \\d+ / ${bots + 1}`))).toBeVisible()
        if (round === 1) await admin.reload()
        await phone.reload()
        await phone.getByRole('button', { name: 'Zielona', exact: true }).click()
        await phone.getByRole('button', { name: 'Potwierdź głos' }).click()
        await expect(phone.getByText(/Głos zapisany/)).toBeVisible()
        await wake(admin)
        await expect(admin.getByText(`Oddane głosy ${bots + 1} / ${bots + 1}`)).toBeVisible({ timeout: 10_000 })
        await admin.getByRole('button', { name: 'Zamknij głosowanie' }).click()
        await admin.getByRole('button', { name: 'Ujawnij wyniki rundy' }).waitFor()
        if (round === 1) {
          await tv.reload()
          await expect(tv.getByText('Głosowanie zamknięte', { exact: true })).toBeVisible()
          await expect(tv.getByText(/Wygrywa drużyna/)).toHaveCount(0)
        }
        await admin.getByRole('button', { name: 'Ujawnij wyniki rundy' }).click()
        await expect(admin.getByText(/Wygrywa drużyna zielona/)).toBeVisible()
        await expect(admin.getByText('Indywidualne głosy', { exact: true })).toHaveCount(0)
        if (round < 5) await admin.getByRole('button', { name: 'Następna runda' }).click()
      }

      await admin.getByRole('button', { name: 'Rozlicz konkurencję' }).click()
      await expect(admin.getByText('Wyniki konkurencji', { exact: true })).toBeVisible()
      await admin.getByRole('button', { name: 'Zakończ turniej' }).click()
      await expect(admin.getByRole('heading', { name: 'Finał turnieju' })).toBeVisible()
      if (bots === 13) {
        await admin.getByRole('button', { name: 'Pomiń prezentację finału' }).click()
        await tv.reload()
      } else {
        await expect(tv.getByRole('heading', { name: 'Zwycięzca turnieju' })).toBeVisible({ timeout: 18_000 })
        await expect(tv.locator('.grand-names')).toHaveText('Gracz testowy')
      }
      const finale = tv.getByRole('region', { name: 'Finał turnieju' })
      await expect(finale.getByRole('region', { name: 'Miejsce 1' })).toContainText('Gracz testowy', { timeout: 8_000 })
      await expect(finale.getByRole('row', { name: /Gracz testowy 10,0/ })).toBeVisible()
      await expect(finale.locator('tbody tr')).toHaveCount(bots + 1)

      if (bots === 13) {
        await panel.getByRole('button', { name: 'Resetuj turniej testowy' }).click()
        await expect(panel.getByText('Gracze 0 · Boty 13 · Razem 13 / 15')).toBeVisible()
        await expect(registration.locator('.room-code')).not.toHaveText(room)
      }
    } finally {
      await stopWorker()
      await Promise.all([adminContext.close(), phoneContext.close(), tvContext.close()])
      await db.close()
    }
  })
}

test('automat rozgrywa pięć rund po zamknięciu karty administratora', async ({ browser, baseURL }) => {
  test.setTimeout(110_000)
  if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
  const db = await openLocalDb()
  const contexts = await Promise.all([
    browser.newContext({ baseURL }), browser.newContext({ baseURL, viewport: { width: 360, height: 640 } }),
    browser.newContext({ baseURL, viewport: { width: 1280, height: 720 } }),
  ])
  const [adminContext, phoneContext, tvContext] = contexts
  const stopWorker = startLocalWorker(db)
  try {
    await localSession(adminContext, db, baseURL, 'admin', await createLocalActor(db, 'admin'))
    await localSession(phoneContext, db, baseURL, 'player', await createLocalActor(db))
    await localSession(tvContext, db, baseURL, 'display', await createLocalActor(db))
    const admin = await adminContext.newPage()
    const phone = await phoneContext.newPage()
    const tv = await tvContext.newPage()
    admin.on('dialog', (dialog) => dialog.accept())
    await admin.goto('/admin')
    await admin.getByRole('button', { name: 'Utwórz turniej testowy' }).click()
    const panel = admin.getByRole('region', { name: 'Boty' })
    await expect(panel.getByText('Gracze 0 · Boty 13 · Razem 13 / 15')).toBeVisible()
    const registration = admin.getByRole('region', { name: 'Rejestracja' })
    const code = await registration.locator('.room-code').textContent()
    const link = new URL(await registration.getByRole('link', { name: 'Otwórz ekran TV' }).getAttribute('href') ?? '')
    await tv.goto(`/display${link.search}${link.hash}`)
    await tv.getByRole('button', { name: 'Połącz ekran' }).click()
    await phone.goto(`/play?room=${code}`)
    await phone.getByLabel('Imię lub pseudonim').fill('Gracz automatu')
    await phone.getByRole('button', { name: 'Dołącz do gry' }).click()
    await wake(admin)
    await expect(panel.getByText('Gracze 1 · Boty 13 · Razem 14 / 15')).toBeVisible()
    await panel.getByText('Scenariusz głosów botów').click()
    await panel.getByLabel('Czerwona').fill('13')
    await panel.getByRole('button', { name: 'Zapisz rozkład' }).click()
    await expect(panel.getByText(/Ustawiono rozkład/)).toBeVisible()
    await admin.getByRole('button', { name: 'Rozpocznij turniej' }).click()
    await admin.getByRole('button', { name: 'Mniejszość', exact: true }).click()
    const controls = admin.getByRole('region', { name: 'Sterowanie konkurencją' })
    await controls.getByText('Opcje zaawansowane', { exact: true }).click()
    await controls.getByRole('button', { name: 'Ustaw szybki test' }).click()
    await expect(controls.getByLabel('Zasady w sekundach')).toHaveValue('3')
    await controls.getByLabel('Wynik rundy w sekundach').fill('4')
    await controls.getByLabel('Klasyfikacja w sekundach').fill('10')
    await controls.getByRole('button', { name: 'Zapisz ustawienia' }).click()
    await controls.getByRole('button', { name: 'Rozpocznij Mniejszość' }).click()
    await expect(admin.getByRole('timer')).toBeVisible()
    await adminContext.close()

    for (let round = 1; round <= 5; round++) {
      await expect(phone.getByText(`Runda ${round} z 5`, { exact: true })).toBeVisible({ timeout: 17_000 })
      const ballot = phone.getByRole('region', { name: 'Tajny głos' })
      await expect(ballot).toBeVisible({ timeout: 9_000 })
      await expect(phone.getByRole('heading', { name: 'Widok uczestnika' })).toHaveCount(0)
      await expect(phone.getByText('Ranking generalny', { exact: true })).toHaveCount(0)
      await expect(ballot.getByRole('button', { name: 'Potwierdź głos' })).toBeInViewport({ ratio: 1 })
      await ballot.getByRole('button', { name: 'Zielona', exact: true }).click()
      await ballot.getByRole('button', { name: 'Potwierdź głos' }).click()
      await expect(ballot).toHaveCount(0)
    }

    await expect(tv.getByText('Wyniki konkurencji', { exact: true })).toBeVisible({ timeout: 14_000 })
    await expect(tv.getByRole('cell', { name: '+10,0', exact: true })).toBeVisible()
    expect(await tv.locator('.tv-ranking-columns table').evaluateAll((tables) => tables.map((table) => table.querySelectorAll('tbody tr').length))).toEqual([7, 7])
    await expect(tv.getByRole('heading', { name: 'Ranking generalny', exact: true })).toBeVisible({ timeout: 16_000 })
    await expect(tv.getByRole('row', { name: /Gracz automatu 10,0/ })).toBeVisible()
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
    try { await stopWorker() } finally { await db.close() }
  }
})

test('TV mieści dwukolumnowe rankingi 12–15 osób oraz wyniki konkurencji na obu rozdzielczościach', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
  const db = await openLocalDb()
  try {
    for (const size of [12, 13, 14, 15]) {
      const room = await localTournament(db, size)
      if (size === 15) await db.query(`with players as (
        select id, row_number() over (order by id)::text as number from game25_private.participants where tournament_id = $1
      ) update game25_private.participants p set name = repeat('Ż', 30) || lpad(players.number, 2, '0')
        from players where p.id = players.id`, [room.id])
      const context = await browser.newContext({ baseURL })
      try {
        await localSession(context, db, baseURL, 'display', room.tv)
        const page = await context.newPage()
        async function fits(width: number, height: number) {
          await page.setViewportSize({ width, height })
          await expect(page.locator('.tv-ranking-columns table')).toHaveCount(2)
          expect(await page.locator('.tv-ranking-columns table').evaluateAll((tables) => tables.map((table) => table.querySelectorAll('tbody tr').length)))
            .toEqual([Math.ceil(size / 2), Math.floor(size / 2)])
          const viewport = await page.evaluate(() => ({ pageHeight: document.documentElement.scrollHeight,
            pageWidth: document.documentElement.scrollWidth }))
          expect(viewport.pageHeight).toBeLessThanOrEqual(height)
          expect(viewport.pageWidth).toBeLessThanOrEqual(width)
        }
        await page.goto(`/display?tournament=${room.id}`)
        await expect(page.getByRole('heading', { name: 'Ranking generalny' })).toBeVisible()
        await fits(1920, 1080)
        await fits(1280, 720)
        if (size === 15) {
          accepted(await room.command('prepare', { module: 'minority' }))
          accepted(await room.configure({ rounds: 1, negotiationSeconds: 30, votingSeconds: 30, reveal: 'after_game' }))
          accepted(await room.command('begin_game'))
          accepted(await room.command('open_vote'))
          const game = (await room.engine()).game!
          await Promise.all(room.players.map(async (actor, index) => {
            accepted(await room.vote(actor, index === 0 ? 'green' : 'red', game.id, game.round!.id))
          }))
          accepted(await room.command('close_vote'))
          accepted(await room.command('reveal'))
          accepted(await room.command('finish_game'))
          await page.reload()
          await expect(page.getByText('Wyniki konkurencji', { exact: true })).toBeVisible()
          await expect(page.getByRole('cell', { name: '+10,0', exact: true })).toBeVisible()
          await fits(1280, 720)
          await fits(1920, 1080)
        }
      } finally { await context.close() }
    }
  } finally { await db.close() }
})

test('pięć wprowadzeń TV pokazuje hasło i cztery przypomnienia w obu rozdzielczościach', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu.')
  const db = await openLocalDb()
  const intros = [
    ['minority', 'Nie idź za tłumem.', 'Wybierz jeden z trzech kolorów.'],
    ['market', 'Negocjuj. Sprzedawaj. Zarabiaj.', 'Handlujesz dwoma rodzajami owoców.'],
    ['dictator', 'Komu możesz zaufać?', 'Każdy uczestnik otrzymuje tajną rolę.'],
    ['race', 'Celuj w środek stawki.', 'Najlepsze miejsca znajdują się w środku wyścigu.'],
    ['mutiny', 'Razem zdobądźcie skarb. Albo przejmijcie go dla siebie.', 'W każdej z 5 rund trzy statki walczą o skarby.'],
  ] as const
  try {
    for (const [module, title, first] of intros) {
      const room = await localTournament(db, 12)
      accepted(await room.command('prepare', { module, mode: 'automatic' }))
      const context = await browser.newContext({ baseURL })
      try {
        await localSession(context, db, baseURL, 'display', room.tv)
        const tv = await context.newPage()
        await tv.goto(`/display?tournament=${room.id}`)
        const intro = tv.getByRole('region', { name: module === 'race' ? 'Zasady wyścigu' : 'Zasady konkurencji' })
        await expect(intro.getByRole('heading', { name: title, exact: true })).toBeVisible()
        await expect(intro.getByRole('listitem')).toHaveCount(4)
        await expect(intro.getByText(first, { exact: true })).toBeVisible()
        for (const [width, height] of [[1280,720], [1920,1080]]) {
          await tv.setViewportSize({ width, height })
          expect(await tv.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
          expect(await tv.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        }
      } finally { await context.close() }
    }
  } finally { await db.close() }
})

test('Mniejszość mieści 15 długich nicków, remis rundy i wspólne podium', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu.')
  const db = await openLocalDb()
  const tvContext = await browser.newContext({ baseURL })
  const phoneContext = await browser.newContext({ baseURL })
  try {
    const room = await localTournament(db, 15, { start: false })
    await db.query(`with players as (
      select id, row_number() over (order by id)::text as number from game25_private.participants where tournament_id = $1
    ) update game25_private.participants p set name = repeat('Ż', 30) || lpad(players.number, 2, '0')
      from players where p.id = players.id`, [room.id])
    await localSession(tvContext, db, baseURL, 'display', room.tv)
    await localSession(phoneContext, db, baseURL, 'player', room.players[0])
    const [tv, phone] = await Promise.all([tvContext.newPage(), phoneContext.newPage()])
    await Promise.all([tv.goto(`/display?tournament=${room.id}`), phone.goto(`/play?room=${room.roomCode}`)])
    const stage = tv.getByRole('region', { name: 'Mniejszość' })
    await expect(tv.getByRole('region', { name: 'Uczestnicy' })).toBeVisible()
    const soundSettings = tv.getByRole('button', { name: 'Dźwięk TV' })
    await soundSettings.click()
    await tv.getByRole('button', { name: 'Włącz dźwięk' }).click()
    for (let step=0; step<4; step++) await tv.getByLabel('Głośność główna', { exact: true }).press('ArrowLeft')
    await expect(tv.getByLabel('Głośność główna', { exact: true })).toHaveValue('0.55')
    await tv.keyboard.press('Escape')
    async function fitTv(selector: string) {
      for (const [width, height] of [[1280, 720], [1920, 1080]]) {
        await tv.setViewportSize({ width, height })
        const fit = await tv.evaluate((selector) => ({
          width: document.documentElement.scrollWidth,
          height: document.documentElement.scrollHeight,
          landmarks: Array.from(document.querySelectorAll('.show-ranking-head,.show-podium,.tv-ranking-columns,.show-ranking,.tv-stage--ranking'))
            .map((node) => [node.className, Math.round(node.getBoundingClientRect().height), Math.round(node.getBoundingClientRect().width)]),
          outside: Array.from(document.querySelectorAll(selector)).filter((node) => {
            const rect = node.getBoundingClientRect()
            return rect.left < 0 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1
          }).length,
        }), selector)
        expect(fit.width, selector).toBeLessThanOrEqual(width)
        expect(fit.height, `${selector} · ${JSON.stringify(fit.landmarks)}`).toBeLessThanOrEqual(height)
        expect(fit.outside, selector).toBe(0)
      }
    }

    accepted(await room.lobbyChange('start'))
    accepted(await room.command('prepare', { module: 'minority', mode: 'manual' }))
    accepted(await room.configure({ rounds: 1, negotiationSeconds: 30, votingSeconds: 30, reveal: 'each_round' }))
    await wake(tv)
    await expect(stage.getByRole('region', { name: 'Zasady konkurencji' })).toBeVisible()
    await fitTv('.show-intro-steps li')
    await soundSettings.click()
    await expect(tv.getByLabel('Głośność główna', { exact: true })).toHaveValue('0.55')
    await tv.keyboard.press('Escape')
    accepted(await room.command('begin_game'))
    accepted(await room.command('open_vote'))
    await Promise.all([wake(tv), wake(phone)])
    await expect(stage.getByRole('region', { name: 'Gotowość uczestników' }).getByRole('listitem')).toHaveCount(15)
    await expect(stage.getByRole('progressbar')).toHaveAttribute('max', '15')
    await fitTv('.minority-teams article,.decision-readiness li')
    const options = phone.getByRole('group', { name: 'Drużyny' })
    for (const width of [360, 390, 430]) {
      await phone.setViewportSize({ width, height: 800 })
      await expect(options.getByRole('button')).toHaveCount(3)
      await expect(phone.getByRole('button', { name: 'Potwierdź głos' })).toBeInViewport()
      expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await options.getByRole('button', { name: 'Czerwona' }).click()
    await phone.getByRole('button', { name: 'Potwierdź głos' }).click()
    await expect(phone.getByText(/Głos zapisany/)).toBeVisible()
    const game = (await room.engine()).game!
    const colors = ['red', 'blue', 'green'] as const
    for (const [index, player] of room.players.entries()) {
      if (index > 0) accepted(await room.vote(player, colors[Math.floor(index / 5)], game.id, game.round!.id))
    }
    await wake(tv)
    await expect(stage.getByRole('progressbar')).toHaveAttribute('value', '15')
    await expect(stage.getByText('Indywidualne głosy', { exact: true })).toHaveCount(0)
    accepted(await room.command('close_vote'))
    accepted(await room.command('reveal'))
    await wake(tv)
    await expect(stage.getByText('Brak zwycięzcy', { exact: true })).toBeVisible()
    await expect(stage.getByText('0 pkt', { exact: true })).toBeVisible()
    await expect(stage.locator('.minority-count')).toHaveText(['5', '5', '5'])
    await fitTv('.minority-teams article,.minority-verdict')
    await expect(stage.getByText('Indywidualne głosy', { exact: true })).toHaveCount(0)
    accepted(await room.command('finish_game'))
    const finishedSnapshot = latch()
    const endpoint = '**/rest/v1/rpc/game25_engine_snapshot'
    await tv.route(endpoint, async (route) => {
      await finishedSnapshot.promise
      const state = await room.engine(room.tv)
      await route.fulfill({ json: state }).catch(() => undefined)
    })
    try {
      accepted(await room.lobbyChange('finish'))
      await wake(tv)
      await expect(tv.getByText('Wczytywanie finału…')).toBeVisible()
      await expect(tv.getByRole('region', { name: 'Finał turnieju' })).toHaveCount(0)
    } finally { finishedSnapshot.resolve() }
    await expect(tv.getByRole('heading', { name: 'Wielki finał GAME25' })).toBeVisible()
    await expect(tv.getByRole('heading', { name: 'Współzwycięzcy turnieju' })).toBeVisible({ timeout: 8_000 })
    await expect(tv.locator('.grand-names li')).toHaveCount(15)
    await fitTv('.grand-names li,.grand-points')
    await tv.reload()
    await expect(tv.getByRole('heading', { name: 'Wielki finał GAME25' })).toHaveCount(0)
    const final = tv.getByRole('region', { name: 'Finał turnieju' })
    await expect(final.getByRole('region', { name: 'Miejsce 1' }).getByRole('listitem')).toHaveCount(15)
    await expect(final.getByRole('region', { name: 'Miejsce 2' })).toHaveCount(0)
    await expect(final.locator('tbody tr')).toHaveCount(15)
    await fitTv('.show-podium li,.show-ranking tbody tr')
    for (const width of [1280, 1920]) {
      await tv.setViewportSize({ width, height: width===1280 ? 720 : 1080 })
      const clipped = await final.locator('.show-podium li span,.ranking-table th[scope=row]').evaluateAll((names) =>
        names.filter((name) => {
          const text = document.createRange()
          text.selectNodeContents(name)
          return text.getBoundingClientRect().right > name.getBoundingClientRect().right + 1
        }).length)
      expect(clipped).toBe(0)
    }
  } finally { await Promise.all([tvContext.close(), phoneContext.close()]); await db.close() }
})

test('etap 7 · pięć rund Buntu na Statku na telefonie i TV z 15 osobami',async({browser,baseURL})=>{
  test.setTimeout(85_000)
  if(!baseURL) throw new Error('Brak lokalnego adresu.')
  const db=await openLocalDb()
  const tvContext=await browser.newContext({baseURL,viewport:{width:1160,height:650}})
  const captainContext=await browser.newContext({baseURL,viewport:{width:360,height:800}})
  const sailorContext=await browser.newContext({baseURL,viewport:{width:360,height:800}})
  try {
    const room=await localTournament(db,15)
    const lobby=await room.lobby()
    const ids=room.players.map((_,i)=>lobby.participants.find(({name})=>name===`Gracz ${i+1}`)!.id)
    const actors=new Map(ids.map((id,i)=>[id,room.players[i]]))
    for(const [i,id] of ids.entries()) await db.query('update game25_private.participants set name=$2 where id=$1',
      [id,`${['Aleksandra Katarzyna Kowalska','Bartłomiej Krzysztof Nowak','Katarzyna Magdalena Zielińska'][i%3]} ${i+1}`])
    const tick=()=>db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare',{module:'mutiny',mode:'automatic'}))
    accepted(await room.command('begin_game'))
    const game=(await room.engine()).game!
    async function expire() {
      await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
      await tick()
      return (await room.engine()).game
    }
    const act=(id:string,round:string,kind:string,value:string)=>
      localRpc(db,actors.get(id)!,'game25_mutiny_decide',[room.id,game.id,round,randomUUID(),kind,value])
    await localSession(tvContext,db,baseURL,'display',room.tv)
    const tv=await tvContext.newPage()
    await tv.goto(`/display?tournament=${room.id}`)
    const stage=tv.getByRole('region',{name:'Bunt na Statku'})
    await expect(stage.getByRole('region',{name:'Zasady konkurencji'})).toBeVisible()
    const fit=async()=>{
      for(const [width,height] of [[1160,650],[1280,720],[1920,1080]]) {
        await tv.setViewportSize({width,height})
        const actual=await tv.evaluate(()=>({w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight}))
        expect(actual.w).toBeLessThanOrEqual(width)
        expect(actual.h).toBeLessThanOrEqual(height+1)
      }
    }
    await fit()
    let current=(await expire())!
    const first=current.mutiny!.ships[0].captain
    const ordinary=ids.find((id)=>!current.mutiny!.ships.some(({captain})=>id===captain))!
    await Promise.all([localSession(captainContext,db,baseURL,'player',actors.get(first)!),
      localSession(sailorContext,db,baseURL,'player',actors.get(ordinary)!)])
    const [captainPage,sailorPage]=await Promise.all([captainContext.newPage(),sailorContext.newPage()])
    const address=`/play?room=${room.roomCode}`
    await Promise.all([captainPage.goto(address),sailorPage.goto(address)])
    await captainPage.getByRole('button',{name:/Przeklęta Wyspa/}).click()
    await captainPage.getByRole('button',{name:'Zatwierdź decyzję'}).click()
    await expect(captainPage.getByRole('status').getByText('Przeklęta Wyspa')).toBeVisible()
    const ships=stage.getByLabel(/^Statek kapitana/)
    await expect(ships).toHaveCount(3)
    await expect(stage.getByText('Przeklęta Wyspa',{exact:true})).toHaveCount(0)

    for(let number=1;number<=5;number++) {
      const round=current.round!.id
      const masters=current.mutiny!.ships.map(({captain})=>captain)
      const recruits=ids.filter((id)=>!masters.includes(id))
      for(const id of masters) if(number!==1 || id!==first) accepted(await act(id,round,'expedition',number<=2?'cursed':'treasure'))
      if(number===1) {
        await expect(stage.getByText('Przeklęta Wyspa',{exact:true})).toHaveCount(3)
        await expect(stage.getByRole('list',{name:'Załoga'})).toHaveCount(0)
        await sailorPage.getByRole('button',{name:/^Statek 1/}).click()
        await sailorPage.getByRole('button',{name:'Zatwierdź decyzję'}).click()
        await expect(sailorPage.getByText(/Decyzja zapisana/)).toBeVisible()
      }
      for(const [index,id] of recruits.entries()) if(number!==1 || id!==ordinary) {
        accepted(await act(id,round,'recruit',masters[number===2?index%3:0]))
      }
      expect((await room.engine()).game?.phase).toBe('mutiny_crews')
      if(number===1) {
        await wake(tv)
        await expect(stage.getByRole('list',{name:'Załoga'}).locator('li')).toHaveCount(15)
        await fit()
      }
      current=(await expire())!
      if(number!==2) {
        expect(current.phase).toBe('mutiny_vote')
        if(number===1) {
          await expect(stage.getByText('Bunt',{exact:true})).toHaveCount(0)
          await expect(sailorPage.getByText('Wyniki dotychczasowych rund',{exact:true})).toHaveCount(0)
          await sailorPage.getByText('Skład załogi',{exact:true}).click()
          await expect(sailorPage.locator('.mutiny-personal-crew li')).toHaveCount(13)
          await expect(sailorPage.locator('.mutiny-personal-crew').getByText('Kapitan',{exact:true})).toHaveCount(1)
          await expect(sailorPage.locator('.mutiny-personal .mutiny-ship')).toHaveCount(0)
          await sailorPage.getByText('Skład załogi',{exact:true}).click()
          for(const width of [360,390,430]) {
            await sailorPage.setViewportSize({width,height:800})
            await expect(sailorPage.getByRole('button',{name:/^Bunt/})).toBeVisible()
            expect(await sailorPage.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
            await expect(sailorPage.getByRole('button',{name:'Zatwierdź decyzję'})).toBeInViewport()
          }
          await sailorPage.getByRole('button',{name:/^Bunt/}).click()
          await sailorPage.getByRole('button',{name:'Zatwierdź decyzję'}).click()
          await expect(sailorPage.getByText(/Decyzja zapisana/)).toBeVisible()
          await expect(captainPage.getByRole('button',{name:/^Bunt/})).toHaveCount(0)
        }
        let rebels=number===1?6:0
        for(const id of recruits) if(number!==1 || id!==ordinary) {
          if((await room.engine(actors.get(id)!)).game?.mutiny?.own?.canDecide) {
            accepted(await act(id,round,'vote',rebels-->0?'mutiny':'loyal'))
          }
        }
      }
      expect((await room.engine()).game?.phase).toBe('revealed')
      if(number===1) {
        await wake(tv)
        await expect(stage.getByText('Bunt udany',{exact:true})).toBeVisible()
        await expect(stage.getByText('Bunt',{exact:true})).toHaveCount(7)
        await fit()
      }
      current=(await expire())!
    }
    expect(current.phase).toBe('mutiny_summary')
    await expect(stage.getByRole('list',{name:'Klasyfikacja Buntu na Statku'}).locator('li')).toHaveCount(15)
    await expect(stage.getByRole('region',{name:'Ciekawostki finału'}).locator('article')).toHaveCount(3)
    await fit()
    await sailorPage.getByText('Historia rund',{exact:true}).click()
    await expect(sailorPage.getByText(/Wyprawy · runda [1-5]/)).toHaveCount(5)
    accepted(await room.command('finish_mutiny_summary'))
    await expect(stage.getByText(/do rankingu/)).toHaveCount(15)
    await fit()
    await expire()
    await expect(tv.getByRole('heading',{name:'Ranking generalny'})).toBeVisible()
  } finally { await Promise.all([tvContext.close(),captainContext.close(),sailorContext.close()]); await db.close() }
})

test('etap 7 · Środkowy Wyścig odróżnia środek toru od najwyższej punktacji przy remisie',async({browser,baseURL})=>{
  if(!baseURL) throw new Error('Brak lokalnego adresu.')
  const db=await openLocalDb()
  const tvContext=await browser.newContext({baseURL,viewport:{width:1160,height:650}})
  const phoneContext=await browser.newContext({baseURL,viewport:{width:360,height:800}})
  try {
    const room=await localTournament(db,14)
    await db.query('select game25_private.run_automation()')
    accepted(await room.command('prepare',{module:'race',mode:'automatic'}))
    accepted(await room.command('begin_game'))
    await Promise.all([localSession(tvContext,db,baseURL,'display',room.tv),localSession(phoneContext,db,baseURL,'player',room.players[0])])
    const [tv,phone]=await Promise.all([tvContext.newPage(),phoneContext.newPage()])
    await Promise.all([tv.goto(`/display?tournament=${room.id}`),phone.goto(`/play?room=${room.roomCode}`)])
    const ally=phone.locator('.race-ally--opening')
    await expect(ally.getByText(/Twój tajny sojusznik/)).toBeVisible()
    await expect(ally.locator('strong')).toHaveText(/^Gracz /)
    await expect(ally).toBeInViewport()
    const game=(await room.engine()).game!
    accepted(await room.command('skip_phase',{reason:'Koniec prezentacji'}))
    const ids=(await room.lobby()).participants.map(({id})=>id)
    for(const [i,id] of ids.entries()) await db.query('update game25_private.race_members set track_position=$3 where game_id=$1 and participant_id=$2',
      [game.id,id,i<8?12:i===8?4:8-i])
    await wake(tv)
    const board=tv.getByRole('region',{name:'Tor wyścigu'})
    await expect(board.getByText('Środek stawki · pole +12',{exact:true})).toBeVisible()
    await expect(board.getByText('Najlepszy wynik teraz · 7,0 pkt',{exact:true})).toBeVisible()
    await expect(board.locator('[data-position="4"][data-best="true"]')).toHaveCount(1)
    await expect(board.locator('.race-lane-position,.race-lane-points')).toHaveCount(0)
    await expect(board.getByText('Pkt za miejsce',{exact:true})).toHaveCount(0)
    expect(await tv.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(650)
    await db.query("update game25_private.game_instances set phase='race_positions' where id=$1",[game.id])
    await wake(tv)
    await expect(board.getByText('Pole',{exact:true})).toBeVisible()
    await expect(board.getByText('Pkt za miejsce',{exact:true})).toHaveCount(0)
  } finally { await Promise.all([tvContext.close(),phoneContext.close()]); await db.close() }
})

test('panel sprząta tylko zaznaczoną poczekalnię po podglądzie i potwierdzeniu', async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
  const db = await openLocalDb()
  const context = await browser.newContext({ baseURL })
  try {
    const owner = await createLocalActor(db, 'admin')
    const old = accepted(await localRpc<{ id: string }>(db, owner, 'game25_admin_create', [randomUUID()]))
    await db.query("update game25_private.tournaments set created_at = now() - interval '1 day' where id = $1", [old.id])
    const newest = accepted(await localRpc<{ id: string }>(db, owner, 'game25_admin_create', [randomUUID()]))
    const [oldRow] = (await db.query<{ room_code: string }>('select room_code from game25_private.tournaments where id = $1', [old.id])).rows
    await localSession(context, db, baseURL, 'admin', owner)
    const page = await context.newPage()
    await page.goto('/admin')
    await expect(page.getByRole('region', { name: 'Bieżący turniej właściwy' })).toBeVisible()
    await page.getByText('Archiwum i czyszczenie', { exact: true }).click()
    await page.getByRole('button', { name: 'Pobierz podgląd usuwania' }).click()
    const cleanup = page.getByRole('region', { name: 'Czyszczenie starych pokoi' })
    await expect(cleanup.getByRole('checkbox')).toHaveCount(1)
    await cleanup.getByRole('checkbox', { name: new RegExp(oldRow.room_code) }).check()
    page.once('dialog', (dialog) => dialog.dismiss())
    await cleanup.getByRole('button', { name: 'Usuń zaznaczone pokoje' }).click()
    expect(await localRpc(db, owner, 'game25_admin_snapshot', [old.id])).toHaveProperty('id', old.id)
    page.once('dialog', (dialog) => dialog.accept())
    await cleanup.getByRole('button', { name: 'Usuń zaznaczone pokoje' }).click()
    await expect(cleanup.getByRole('status')).toHaveText('Usunięte pokoje: 1.')
    expect(await localRpc(db, owner, 'game25_admin_snapshot', [old.id])).toEqual({ error: 'forbidden' })
    expect(await localRpc(db, owner, 'game25_admin_snapshot', [newest.id])).toHaveProperty('id', newest.id)
  } finally { await context.close(); await db.close() }
})

test('powrót po awarii pobiera właściwą rundę i zachowuje tylko potwierdzone decyzje', async ({ browser, baseURL }) => {
  test.setTimeout(75_000)
  if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
  const db = await openLocalDb()
  const phoneContext = await browser.newContext({ baseURL, viewport: { width: 360, height: 640 } })
  const adminContext = await browser.newContext({ baseURL })
  const tvContext = await browser.newContext({ baseURL })
  const reconnect = 'Utracono połączenie. Trwa ponowne łączenie.'
  const releaseWrite = latch()
  const releaseOldRead = latch()
  let reopened: BrowserContext | undefined

  try {
    const room = await localTournament(db, 14)
    await localSession(phoneContext, db, baseURL, 'player', room.players[0])
    await localSession(adminContext, db, baseURL, 'admin', room.admin)
    await localSession(tvContext, db, baseURL, 'display', room.tv)
    const phone = await phoneContext.newPage()
    const admin = await adminContext.newPage()
    const tv = await tvContext.newPage()
    const playURL = `/play?room=${room.roomCode}`
    await Promise.all([phone.goto(playURL), admin.goto('/admin'), tv.goto(`/display?tournament=${room.id}`)])
    await expect(phone.getByRole('heading', { name: 'Rozegrane konkurencje: 0' })).toBeVisible()
    await expect(phone.locator('tr.ranking-self').getByText('Gracz 1', { exact:true })).toHaveCount(1)
    await expect(phone.getByText('Kod pokoju', { exact: true })).toHaveCount(0)
    await phone.getByRole('button', { name: 'Ustawienia uczestnika' }).click()
    await phone.getByRole('button', { name: 'Pokaż kod odzyskiwania' }).click()
    await expect(phone.getByRole('dialog').locator('code')).toBeVisible()
    await phone.keyboard.press('Escape')
    await expect(phone.getByRole('dialog')).toHaveCount(0)

    await phoneContext.setOffline(true)
    await expect(phone.getByText(reconnect)).toBeVisible()
    await db.query('select game25_private.run_automation()')
    accepted(await room.command('prepare', { module: 'minority', mode: 'automatic' }))
    const config = (await room.engine()).game!.config
    accepted(await room.configure({ ...config, rounds: 2, votingSeconds: 30 }))
    accepted(await room.command('begin_game'))
    const game = (await room.engine()).game!.id
    async function advance() {
      await db.query("update game25_private.game_instances set timer_end = now() - interval '1 millisecond' where id = $1", [game])
      await db.query('select game25_private.run_automation()')
    }

    await phoneContext.setOffline(false)
    await expect(phone.getByText('Zasady', { exact: true })).toBeVisible()
    await phone.reload()
    await expect(phone.getByText('Zasady', { exact: true })).toBeVisible()
    await advance()
    await wake(phone)
    await expect(phone.getByText('Rozmowy i głosowanie', { exact: true })).toBeVisible()
    await phone.reload()
    await expect(phone.getByText('Rozmowy i głosowanie', { exact: true })).toBeVisible()
    await phone.getByRole('button', { name: 'Ustawienia uczestnika' }).click()
    const before = await phone.evaluate(() => document.querySelector('[role=timer]')?.textContent)
    await expect.poll(() => phone.evaluate(() => document.querySelector('[role=timer]')?.textContent)).not.toBe(before)
    await phone.getByRole('button', { name: 'Zamknij ustawienia' }).click()

    await Promise.all([phoneContext.setOffline(true), tvContext.setOffline(true), adminContext.setOffline(true)])
    await expect(phone.getByText(reconnect)).toBeVisible()
    await advance()
    await Promise.all([phoneContext.setOffline(false), tvContext.setOffline(false), adminContext.setOffline(false)])
    await expect(tv.getByText('Rozmowy i głosowanie', { exact: true })).toBeVisible()
    await expect(admin.getByText('Rozmowy i głosowanie', { exact: true })).toBeVisible()
    await admin.getByText('Opcje zaawansowane turnieju').click()
    await expect(admin.getByText('Ostatni poprawny przebieg')).toBeVisible()
    await expect(admin.getByText('Połączono', { exact: true })).toBeVisible()
    await tv.reload()
    await expect(tv.getByText('Rozmowy i głosowanie', { exact: true })).toBeVisible()
    await phone.reload()
    await expect(phone.getByRole('button', { name: 'Zielona' })).toBeEnabled()
    await phone.getByRole('button', { name: 'Zielona' }).click()
    await phoneContext.setOffline(true)
    await expect(phone.getByRole('button', { name: 'Potwierdź głos' })).toBeDisabled()
    await phoneContext.setOffline(false)

    const received = latch()
    const recorded = latch()
    let writes = 0
    const confirmation = phone.getByText(/Głos zapisany/)
    const sendVote = phone.getByRole('button', { name: 'Potwierdź głos' })
    await phone.route('**/rest/v1/rpc/game25_minority_vote', async (route) => {
      writes++
      if (writes === 1) {
        await route.abort('internetdisconnected')
        return
      }
      const { p_tournament, p_game, p_round, p_color } = route.request().postDataJSON()
      received.resolve()
      await releaseWrite.promise
      accepted(await localRpc(db, room.players[0], 'game25_minority_vote', [p_tournament, p_game, p_round, p_color]))
      recorded.resolve()
      await route.abort('internetdisconnected').catch(() => undefined)
    })
    await sendVote.click()
    await expect(phone.getByText('Nie udało się połączyć z Supabase. Spróbuj ponownie.')).toBeVisible()
    await expect(confirmation).toHaveCount(0)
    expect((await room.engine(room.players[0])).game?.yourVoted).toBe(false)

    await sendVote.click()
    await received.promise
    await expect(sendVote).toBeDisabled()
    await sendVote.dispatchEvent('click')
    expect(writes).toBe(2)
    await expect(confirmation).toHaveCount(0)
    await phoneContext.setOffline(true)
    releaseWrite.resolve()
    await recorded.promise
    await expect(phone.getByText(reconnect)).toBeVisible()
    await expect(confirmation).toHaveCount(0)
    await phoneContext.setOffline(false)
    await expect(confirmation).toBeVisible()
    const twin = await phoneContext.newPage()
    await twin.goto(playURL)
    await expect(twin.getByText(/Głos zapisany/)).toBeVisible()
    await twin.close()

    const oldRead = latch()
    let replay: Awaited<ReturnType<typeof room.engine>> | undefined
    let holdFirst = true
    await phone.route('**/rest/v1/rpc/game25_engine_snapshot', async (route) => {
      if (!holdFirst) {
        // Simulate a slow read of the current state on a new connection.
        await new Promise((resolve) => setTimeout(resolve, 750))
        await route.fallback().catch(() => undefined)
        return
      }
      holdFirst = false
      const old = await room.engine(room.players[0])
      replay = old
      oldRead.resolve()
      await releaseOldRead.promise
      await route.fulfill({ json: old }).catch(() => undefined)
    })
    await wake(phone)
    await oldRead.promise
    const first = (await room.engine()).game!
    await Promise.all(room.players.slice(1).map(async (player) => accepted(await room.vote(player, 'red', game, first.round!.id))))
    await db.query('select game25_private.run_automation()')
    await expect(tv.getByText('Wyniki rundy', { exact: true })).toBeVisible()
    await tv.reload()
    await expect(tv.getByText('Wyniki rundy', { exact: true })).toBeVisible()
    await advance()
    await phoneContext.setOffline(true)
    await phoneContext.setOffline(false)
    await expect(phone.getByText('Runda 2 z 2', { exact: true })).toBeVisible()
    releaseOldRead.resolve()
    await expect(phone.getByRole('button', { name: 'Zielona' })).toBeEnabled()
    await phone.route('**/rest/v1/rpc/game25_engine_snapshot', (route) => route.fulfill({ json: replay }), { times: 1 })
    await wake(phone)
    await expect(phone.getByRole('button', { name: 'Zielona' })).toBeEnabled()
    await expect(phone.getByText('Runda 2 z 2', { exact: true })).toBeVisible()
    await expect(phone.getByRole('button', { name: 'Potwierdź głos' })).toBeDisabled()
    await expect(confirmation).toHaveCount(0)
    const timer = await phone.getByRole('timer').innerText()
    expect(timer).toMatch(/^00:(2[0-9]|30)$/)
    expect(writes).toBe(2)

    const cdp = await phoneContext.newCDPSession(phone)
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
    accepted(await room.command('skip_phase', { reason: 'Awaryjne zamknięcie w teście uśpienia' }))
    await cdp.send('Page.setWebLifecycleState', { state: 'active' })
    await wake(phone)
    await expect(phone.getByText('Wyniki rundy', { exact: true })).toBeVisible()
    await expect(phone.getByText('Ranking generalny', { exact: true })).toHaveCount(0)
    await phone.reload()
    await expect(phone.getByText('Wyniki rundy', { exact: true })).toBeVisible()

    const storageState = await phoneContext.storageState()
    await Promise.all([phoneContext.close(), adminContext.setOffline(true), tvContext.setOffline(true)])
    await advance()
    await advance()
    await Promise.all([adminContext.setOffline(false), tvContext.setOffline(false)])
    await expect(tv.getByRole('heading', { name: 'Ranking generalny' })).toBeVisible()
    reopened = await browser.newContext({ baseURL, storageState })
    await localSession(reopened, db, baseURL, 'player', room.players[0])
    const restored = await reopened.newPage()
    await restored.goto('/play')
    await expect(restored.getByRole('heading', { name: 'Rozegrane konkurencje: 1' })).toBeVisible()
    await expect(restored.locator('tr.ranking-self').getByText('Gracz 1', { exact:true })).toHaveCount(1)
    expect((await room.engine()).completedModules).toEqual(['minority'])
  } finally {
    releaseWrite.resolve()
    releaseOldRead.resolve()
    await Promise.all([phoneContext.close(), adminContext.close(), tvContext.close(), reopened?.close()])
    await db.close()
  }
})

test('audyt · niedostępność API 503 i zatrzymany automat zachowują rundę po wznowieniu', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu.')
  const db=await openLocalDb()
  const contexts=await Promise.all(['admin','player','display'].map(()=>browser.newContext({baseURL})))
  try {
    const room=await localTournament(db,12)
    const [operator,handheld,screen]=contexts
    await Promise.all([
      localSession(operator,db,baseURL,'admin',room.admin),
      localSession(handheld,db,baseURL,'player',room.players[0]),
      localSession(screen,db,baseURL,'display',room.tv),
    ])
    const tick=()=>db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare',{module:'market',mode:'automatic'}))
    const game=(await room.engine()).game!
    accepted(await room.configure({ ...game.config, rounds:1 }))
    accepted(await room.command('begin_game'))
    async function expire(interval='1 second') {
      await db.query('update game25_private.game_instances set timer_end=now()-$2::interval where id=$1',[game.id,interval])
      await tick()
    }
    await expire()
    const opening=(await room.engine()).game!
    const [admin,phone,tv]=await Promise.all(contexts.map((context)=>context.newPage()))
    await Promise.all([admin.goto('/admin'),phone.goto(`/play?room=${room.roomCode}`),tv.goto(`/display?tournament=${room.id}`)])
    for (const page of [admin,phone,tv]) await expect(page.getByRole('timer').first()).toBeVisible()
    let responses=0
    const match=`${baseURL}/rest/v1/rpc/**`
    const outage=(route: Parameters<Parameters<BrowserContext['route']>[1]>[0])=>{
      responses++
      return route.fulfill({ status:503,json:{message:'Izolowana przerwa w dostępie do API'} })
    }
    await Promise.all(contexts.map((context)=>context.route(match,outage)))
    await Promise.all([admin,phone,tv].map(wake))
    await expect.poll(()=>responses).toBeGreaterThanOrEqual(3)
    // The test clock advances past the real worker's 30-second recovery boundary.
    // No browser routes or jobs are changed on the remote Supabase.
    await db.query("update game25_private.game_instances set timer_end=now()-interval '31 seconds' where id=$1",[game.id])
    expect((await room.engine()).game).toMatchObject({phase:'negotiation',paused:false,round:{id:opening.round!.id}})
    await tick()
    expect((await room.engine()).game).toMatchObject({phase:'negotiation',paused:true,round:{id:opening.round!.id}})
    await Promise.all(contexts.map((context)=>context.unroute(match,outage)))
    await Promise.all([admin,phone,tv].map(wake))
    for (const page of [admin,phone,tv]) await expect(page.getByRole('timer').first()).toBeVisible()
    accepted(await room.command('resume'))
    await expire()
    const voting=(await room.engine()).game!
    expect(voting).toMatchObject({phase:'voting',round:{id:opening.round!.id,submitted:0,eligible:12}})
    await Promise.all(room.players.map(async (actor)=>{
      const {fruits}=(await room.engine(actor)).game!.market!.own!
      accepted(await localRpc(db,actor,'game25_market_decide',[room.id,game.id,voting.round!.id,'prices',
        {prices:Object.fromEntries(fruits.map((fruit)=>[fruit,0]))}]))
    }))
    await tick()
    expect((await room.engine()).game?.phase).toBe('revealed')
    await expire()
    expect((await room.engine()).game?.phase).toBe('market_summary')
    await expire()
    await Promise.all([tick(),tick()])
    const result=await room.engine()
    expect(result.game?.phase).toBe('completed')
    expect(result.ranking.map(({units})=>units)).toEqual(Array<number>(12).fill(3_603_600))
    const {rows}=await db.query<{n:number}>('select count(*)::int as n from game25_private.score_ledger where game_id=$1',[game.id])
    expect(rows[0].n).toBe(12)
  } finally { await Promise.allSettled(contexts.map((context)=>context.close())); await db.close() }
})

test('TV miksuje zegar i podkład, zapamiętuje ustawienia i odtwarza tylko świeży finał', async ({ browser, baseURL }, info) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu.')
  const db = await openLocalDb()
  const context = await browser.newContext({ baseURL, viewport: { width:1280, height:720 } })
  try {
    const room = await localTournament(db, 12)
    await localSession(context, db, baseURL, 'display', room.tv)
    await installAudioProbe(context)
    // Missing audio remains local to the mixer and leaves server actions and other cues available.
    await context.route('**/audio/round.mp3', (route) => route.fulfill({ status:404, body:'' }))
    const tv = await context.newPage()
    await tv.goto(`/display?tournament=${room.id}`)
    const settings = () => tv.getByRole('button', { name:'Dźwięk TV' }).click()
    const enable = () => tv.getByRole('button', { name:'Włącz dźwięk' }).click()
    const playbacks = async (asset: string) => (await readAudio(tv)).playbacks.filter((event) => event.asset === asset)
    await settings()
    await enable()
    await expect.poll(async () => (await playbacks('music-lobby')).length).toBe(1)
    const music = tv.getByLabel('Muzyka w tle')
    const effects = tv.getByLabel('Efekty i fanfary')
    await music.uncheck()
    await expect(effects).toBeChecked()
    await tv.keyboard.press('Escape')
    const tick = () => db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare', { module:'minority', mode:'automatic' }))
    const game = (await room.engine()).game!
    const expire = async () => {
      await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
      await tick()
      await wake(tv)
    }
    accepted(await room.configure({ ...game.config, rounds:2, rulesSeconds:15, votingSeconds:8, resultSeconds:5, standingsSeconds:8 }))
    accepted(await room.command('begin_game'))
    await wake(tv)
    await expect(tv.getByText('Zasady', { exact:true })).toBeVisible()
    await expect.poll(async () => (await playbacks('music-minority')).length).toBe(1)
    await expire()
    await expect(tv.getByRole('progressbar')).toBeVisible()
    await expect.poll(async () => (await playbacks('zero')).length, { timeout:12_000 }).toBe(1)
    expect(await playbacks('tick')).toHaveLength(5)
    expect(await effectPeak(tv, 'tick')).toBeGreaterThan(.13)
    const cast = async () => {
      const { round } = (await room.engine()).game!
      for (const [index, player] of room.players.entries()) {
        accepted(await room.vote(player, index === 0 ? 'green' : 'red', game.id, round!.id))
      }
      await wake(tv)
    }
    await cast()
    await expect.poll(async () => (await playbacks('minorityWin')).length).toBe(1)
    await settings()
    await music.check()
    await effects.uncheck()
    await expect(music).toBeChecked()
    await tv.keyboard.press('Escape')
    const before = (await readAudio(tv)).samples.at(-1)?.at ?? 0
    await expect.poll(async () => (await readAudio(tv)).samples.some((sample) => sample.at > before + .3 && sample.rms > .002)).toBe(true)
    await settings()
    const mute = tv.getByRole('button', { name:'Wycisz wszystko' })
    const mutedAt = (await readAudio(tv)).samples.at(-1)?.at ?? 0
    await mute.click()
    await expect.poll(async () => (await readAudio(tv)).samples.some(({ at, peak }) => at > mutedAt + .25 && peak < .002)).toBe(true)
    await tv.getByRole('button', { name:'Wyłącz wyciszenie' }).click()
    await tv.keyboard.press('Escape')
    await expire()
    await cast()
    await expect(tv.getByText('Wyniki rundy', { exact:true })).toBeVisible()
    expect(await playbacks('minorityWin')).toHaveLength(1)
    expect(await playbacks('music-minority')).toHaveLength(1)
    await settings()
    await effects.check()
    await tv.getByLabel('Głośność fanfar').press('ArrowLeft')
    await tv.keyboard.press('Escape')
    await expire()
    await expect.poll(async () => (await room.engine()).game?.phase).toBe('completed')
    // Seed a varied final ranking, including two shared first places, to exercise all TV scenes.
    await db.query(`with entries as (
      select participant_id, row_number() over (order by participant_id)::integer as n from game25_private.score_ledger where game_id=$1
    ) update game25_private.score_ledger l set units=3603600 - greatest(0,entries.n-2)*100000
      from entries where l.game_id=$1 and l.participant_id=entries.participant_id`, [game.id])
    await expire()
    await expect.poll(async () => (await room.engine()).game).toBeNull()
    await expect(tv.getByRole('heading', { name:'Ranking generalny' })).toBeVisible()
    accepted(await room.lobbyChange('finish'))
    await wake(tv)
    await expect(tv.getByRole('heading', { name:'Wielki finał GAME25' })).toBeVisible()
    await expect(tv.getByRole('heading', { name:'Współzwycięzcy turnieju' })).toBeVisible({ timeout:15_000 })
    await expect.poll(() => effectPeak(tv, 'finaleVictory')).toBeGreaterThan(.10)
    const { playbacks: sequence, samples } = await readAudio(tv)
    const finale = sequence.filter(({ asset }) => asset.startsWith('finale'))
    expect([...new Set(finale.map(({ asset }) => asset))]).toEqual([
      'finaleOpening', 'finalePlaces', 'finalePodium', 'finaleSuspense', 'finaleVictory',
    ])
    const fanfare = finale.at(-1)!
    const silence = samples.filter(({ at }) => at > fanfare.at - .45 && at < fanfare.at - .09)
    expect(silence.length).toBeGreaterThan(5)
    expect(Math.max(...silence.map(({ peak }) => peak))).toBeLessThan(.002)
    const measurement = info.outputPath('pomiar-finalu.json')
    await writeFile(measurement, JSON.stringify({ finale, silencePeak: Math.max(...silence.map(({ peak }) => peak)),
      clockPeak: await effectPeak(tv, 'tick'), fanfarePeak: await effectPeak(tv, 'finaleVictory') }))
    await info.attach('pomiar-finalu', { path:measurement, contentType:'application/json' })
    await tv.reload()
    await settings()
    await expect(tv.getByLabel('Głośność fanfar')).toHaveValue('0.85')
    await expect(tv.getByLabel('Muzyka w tle')).toBeChecked()
    await expect(tv.getByLabel('Efekty i fanfary')).toBeChecked()
    await enable()
    await expect(tv.getByRole('region', { name:'Finał turnieju' })).toBeVisible({ timeout:8_000 })
    expect(await playbacks('finaleVictory')).toHaveLength(0)
    expect(await playbacks('round')).toHaveLength(0)
  } finally { await context.close(); await db.close() }
})

test('Targ · gesty na obu suwakach cen telefonu', async ({ browser, browserName, baseURL }) => {
  if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
  const profile = devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 5']
  const context = await browser.newContext({ ...profile, baseURL, viewport: { width: profile.viewport.width, height: 480 } })
  const db = await openLocalDb()
  try {
    const room = await localTournament(db, 14)
    await localSession(context, db, baseURL, 'player', room.players[0])
    await db.query('select game25_private.run_automation()')
    accepted(await room.command('prepare', { module: 'market', mode: 'automatic' }))
    accepted(await room.command('begin_game'))
    const game = (await room.engine()).game!
    for (let step = 0; step < 2; step++) {
      await db.query("update game25_private.game_instances set timer_end = now() - interval '1 second' where id = $1", [game.id])
      await db.query('select game25_private.run_automation()')
    }
    const page = await context.newPage()
    await page.goto(`/play?room=${room.roomCode}`)
    const prices = page.locator('.market-prices')
    const sliders = prices.getByRole('slider')
    await expect(sliders).toHaveCount(2)
    await prices.evaluate(element => element.scrollIntoView({ block: 'center' }))
    const cdp = browserName === 'chromium' ? await context.newCDPSession(page) : null
    async function drag(x: number, y: number, dx: number, dy: number) {
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{x, y}] })
        for (let i = 1; i <= 8; i++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx*i/8, y: y + dy*i/8 }] })
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      } else {
        // Playwright exposes touch taps but no continuous native touch drag on WebKit.
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + dx, y + dy, { steps: 8 })
        await page.mouse.up()
      }
    }
    for (const field of await prices.locator('fieldset').all()) {
      const slider = field.getByRole('slider')
      const value = field.getByRole('textbox')
      await expect(slider).toHaveCSS('touch-action', 'none')
      await field.getByRole('button', { name: /^Obniż/ }).tap()
      await expect(value).toHaveValue('0,00')
      await field.getByRole('button', { name: /^Podnieś/ }).tap()
      await expect(value).toHaveValue('0,10')
      const box = (await slider.boundingBox())!
      const before = await page.evaluate(() => scrollY)
      await drag(box.x + 10, box.y + box.height / 2, box.width - 11, 58)
      await expect(value).toHaveValue('5,00')
      expect(await page.evaluate(() => scrollY)).toBe(before)
    }
    if (cdp) {
      const before = await page.evaluate(() => scrollY)
      await drag(8, 320, 0, before > 0 ? 120 : -120)
      await expect.poll(() => page.evaluate(() => scrollY)).not.toBe(before)
    }
  } finally {
    await context.close()
    await db.close()
  }
})

test('Targ mieści sześć rynków na TV, a dźwięk reaguje dopiero na publiczne ujawnienie', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brakuje lokalnego adresu testowego.')
  const db = await openLocalDb()
  const tvContext = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 } })
  const phoneContext = await browser.newContext({ baseURL, viewport: { width: 360, height: 640 } })
  try {
    const room = await localTournament(db, 14)
    await localSession(tvContext, db, baseURL, 'display', room.tv)
    await localSession(phoneContext, db, baseURL, 'player', room.players[0])
    await installAudioProbe(tvContext)
    const tv = await tvContext.newPage()
    const phone = await phoneContext.newPage()
    const sounds = async () => (await readAudio(tv)).playbacks.filter(({ loop }) => !loop).map(({ asset }) => asset)
    const tick = () => db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare', { module: 'market', mode: 'automatic' }))
    const prepared = (await room.engine()).game!
    accepted(await room.configure({ ...prepared.config, rounds: 1 }))
    async function expire() {
      await db.query("update game25_private.game_instances set timer_end = now() - interval '1 millisecond' where id = $1", [prepared.id])
      await tick()
    }

    await Promise.all([tv.goto(`/display?tournament=${room.id}`), phone.goto(`/play?room=${room.roomCode}`)])
    await tv.getByRole('button', { name: 'Dźwięk TV' }).click()
    await tv.getByRole('button', { name: 'Włącz dźwięk' }).click()
    await expect(tv.getByLabel('Efekty i fanfary')).toBeChecked()
    expect(await sounds()).toEqual([])
    await tv.keyboard.press('Escape')
    await expect.poll(async () => (await readAudio(tv)).playbacks.some(({ asset }) => asset === 'music-lobby')).toBe(true)
    accepted(await room.command('begin_game'))
    await expect(tv.getByRole('timer')).toBeVisible()
    await expire()
    await expect(tv.locator('.market-card')).toHaveCount(6)
    expect(await tv.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(720)
    await expire()
    await expect(tv.getByText('Ustalanie cen', { exact: true })).toBeVisible()
    const ballot = phone.getByRole('region', { name: 'Decyzja w Targu' })
    const prices = ballot.getByRole('textbox', { name: /^Cena/ })
    await expect(prices).toHaveCount(2)
    await expect(ballot.getByRole('button', { name: 'Zatwierdź ceny' })).toBeDisabled()
    await ballot.getByRole('button', { name: /^Obniż cenę/ }).first().click()
    await expect(prices.first()).toHaveValue('0,00')
    await ballot.getByRole('button', { name: /^Podnieś cenę/ }).first().click()
    await expect(prices.first()).toHaveValue('0,10')
    await ballot.getByRole('slider').nth(1).press('End')
    await expect(prices.nth(1)).toHaveValue('5,00')
    for (const input of await prices.all()) await input.fill('4,90')
    await expect(ballot.getByRole('button', { name: 'Zatwierdź ceny' })).toBeInViewport()
    const own = (await room.engine(room.players[0])).game!.market!.own!
    const hidden = FRUITS.find((fruit) => !own.fruits.includes(fruit))!
    await ballot.getByLabel('SEKRET').selectOption(hidden)
    const before = await sounds()
    await ballot.getByRole('button', { name: 'Zatwierdź ceny' }).click()
    await expect(tv.getByLabel('Zatwierdzone decyzje 1 / 14')).toBeVisible()
    expect(await sounds()).toEqual(before)

    await tv.reload()
    await expect(tv.getByLabel('Zatwierdzone decyzje 1 / 14')).toBeVisible()
    await tv.getByRole('button', { name: 'Dźwięk TV' }).click()
    await tv.getByRole('button', { name: 'Włącz dźwięk' }).click()
    await expect(tv.getByLabel('Efekty i fanfary')).toBeChecked()
    await tv.keyboard.press('Escape')
    expect(await sounds()).toEqual([])

    const round = (await room.engine()).game!.round!.id
    await Promise.all(room.players.slice(1).map(async (player) => {
      const { fruits } = (await room.engine(player)).game!.market!.own!
      accepted(await localRpc(db, player, 'game25_market_decide', [
        room.id, prepared.id, round, 'prices', { prices: Object.fromEntries(fruits.map((fruit) => [fruit, 50])) },
      ]))
    }))
    await tick()
    await expect(tv.getByText(/SEKRET · wyniki utajnione/)).toBeVisible()
    await expect.poll(sounds).toContain('marketHidden')
    for (const [width, height] of [[1280, 720], [1920, 1080]]) {
      await tv.setViewportSize({ width, height })
      expect(await tv.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
    }
    const beforeDisconnect = await sounds()
    await tvContext.setOffline(true)
    await expire()
    await tvContext.setOffline(false)
    await expect(tv.getByText(/^Wygrywa /)).toBeVisible()
    expect(await sounds()).toEqual(beforeDisconnect)
  } finally { await Promise.all([tvContext.close(), phoneContext.close()]); await db.close() }
})

test('Targ TV pokazuje wszystkie oferty, a ZMIANA trafia do wyjścia audio', async ({ browser, baseURL }, info) => {
  test.setTimeout(75_000)
  if (!baseURL) throw new Error('Brakuje adresu testowego.')
  const db = await openLocalDb()
  const tvContext = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 } })
  const phoneContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } })
  try {
    const room = await localTournament(db, 15)
    await db.query(`with people as (
      select id, row_number() over (order by length(name), name) as n
      from game25_private.participants where tournament_id = $1
    )
    update game25_private.participants p set name = case people.n
      when 1 then 'Aleksandra Nowak-Wiśniewska'
      when 2 then 'Maksymilian Zieliński-Kowalski'
      when 3 then 'Katarzyna Dąbrowska-Jankowska'
      when 4 then 'Szymon Adamczyk-Majewski'
      when 5 then 'Małgorzata Helena Marciniak'
      when 6 then 'Michał Sokołowski-Wojciechowski'
      when 7 then 'Magdalena Sobczak-Kaczmarek'
      else 'Wojciech Aleksander Jurkowski ' || people.n::text end
    from people where p.id = people.id`, [room.id])
    await Promise.all([localSession(tvContext, db, baseURL, 'display', room.tv), localSession(phoneContext, db, baseURL, 'player', room.players[0])])
    await installAudioProbe(tvContext)
    const tv = await tvContext.newPage()
    const phone = await phoneContext.newPage()

    const layout = async (label: string, takeScreenshot = false) => {
      for (const [width, height] of [[1280, 720], [1920, 1080]]) {
        await tv.setViewportSize({ width, height })
        const problems = await tv.evaluate(() => {
          const issues: string[] = []
          const stage = document.querySelector<HTMLElement>('.market-stage--tv')!
          const viewport = document.documentElement
          if (viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight) issues.push('przewijanie ekranu')
          const clock = stage.querySelector('[role=timer]')?.getBoundingClientRect()
          if (clock && Math.abs(clock.x + clock.width / 2 - viewport.clientWidth / 2) > 2) issues.push('timer poza środkiem')
          for (const item of stage.querySelectorAll<HTMLElement>('.market-card, .market-card li, .market-card h3, .market-change, .market-pending, .market-positions :is(th, td)')) {
            const box = item.getBoundingClientRect()
            const card = item.closest('.market-card')?.getBoundingClientRect()
            if ((item.classList.contains('market-card') && item.scrollHeight > item.clientHeight + 2) ||
              (card && (box.bottom > card.bottom + 1 || box.right > card.right + 1)) ||
              box.bottom > viewport.clientHeight + 1 || box.right > viewport.clientWidth + 1) issues.push(
              `${item.tagName} ${item.textContent?.trim()} ${[box.top, box.bottom, item.scrollHeight, item.clientHeight, card?.bottom].map((n) => Math.round(n ?? 0)).join('/')}`)
            if (item.matches('li, h3, th, td')) {
              const text = document.createRange()
              text.selectNodeContents(item)
              const textBox = text.getBoundingClientRect()
              if (textBox.right > box.right + 1 || (card && textBox.bottom > card.bottom + 1)) issues.push(`tekst poza polem: ${item.textContent}`)
            }
          }
          const blocks = [...stage.querySelectorAll('.market-head, .market-changes--tv, .market-board, .market-pending')].map((item) => item.getBoundingClientRect())
          if (blocks.some((box, index) => index > 0 && box.top < blocks[index - 1].bottom - 1)) issues.push('nakładanie bloków')
          return issues
        })
        if (takeScreenshot || problems.length) await tv.screenshot({ path: info.outputPath(`${label}-${width}x${height}.png`), animations: 'disabled' })
        expect(problems, `${label} ${width} × ${height}`).toEqual([])
      }
    }

    await db.query('select game25_private.run_automation()')
    accepted(await room.command('prepare', { module: 'market', mode: 'automatic' }))
    const prepared = (await room.engine()).game!
    accepted(await room.configure({ ...prepared.config, rounds: 1, awardSeconds: 3 }))
    accepted(await room.command('begin_game'))
    const playerIds = (await Promise.all(room.players.slice(0, 2).map((player) =>
      localRpc<{ participant: { id: string } }>(db, player, 'game25_player_snapshot', [room.roomCode, false]).then(accepted)))).map(({ participant }) => participant.id)
    // Set up the skew that can arise after many legal market changes.
    await db.query(`with holdings as (
      select h.participant_id, (row_number() over (order by p.name) - 1)::int as n
      from game25_private.market_holdings h join game25_private.participants p on p.id = h.participant_id
      where h.game_id = $1
    )
    update game25_private.market_holdings h set
      fruit_a = case when h.participant_id in ($2, $3) then 'banana' else 'apple' end,
      fruit_b = (array['strawberry','grape','watermelon','pineapple'])[1 + holdings.n % 4]
    from holdings where h.game_id = $1 and h.participant_id = holdings.participant_id`, [prepared.id, ...playerIds])
    const tick = () => db.query('select game25_private.run_automation()')
    const expire = async () => {
      await db.query("update game25_private.game_instances set timer_end = now() - interval '100 milliseconds' where id = $1", [prepared.id])
      await tick()
    }
    await Promise.all([tv.goto(`/display?tournament=${room.id}`), phone.goto(`/play?room=${room.roomCode}`)])
    await expect(tv.getByText('Zasady', { exact: true })).toBeVisible()
    await layout('zasady')
    await tv.getByRole('button', { name: 'Dźwięk TV' }).click()
    await tv.getByRole('button', { name: 'Włącz dźwięk' }).click()
    await expect(tv.getByLabel('Muzyka w tle')).toBeChecked()
    await expect(tv.getByLabel('Efekty i fanfary')).toBeChecked()
    await tv.getByLabel('Muzyka w tle').uncheck()
    await tv.keyboard.press('Escape')

    await expire()
    await expect(tv.getByText('Negocjacje', { exact: true })).toBeVisible()
    await expect(tv.locator('.market-sellers li')).toHaveCount(30)
    await layout('negocjacje', true)
    const round = (await room.engine()).game!.round!.id
    const decide = (player: LocalActor, action: string, options: object, roundId: string | null = round) =>
      localRpc(db, player, 'game25_market_decide', [room.id, prepared.id, roundId, action, options])
    await db.query("update game25_private.game_instances set timer_end = now() + interval '900 milliseconds' where id = $1", [prepared.id])
    await Promise.all(room.players.slice(0, 2).map(async (player) => accepted(await decide(player, 'change', { from: 'banana', to: 'apple' }))))
    await new Promise((resolve) => setTimeout(resolve, 950))
    await tick()
    await expect(tv.locator('.market-change')).toHaveCount(2)
    await expect(tv.locator('.market-card[data-fruit=apple] .market-sellers li')).toHaveCount(15)
    await expect(tv.locator('.market-card[data-changed=true]')).toHaveCount(2)
    await expect(tv.locator('.market-sellers [data-entrant=true]')).toHaveCount(2)
    await expect.poll(() => effectPeak(tv, 'marketChange')).toBeGreaterThan(.12)
    const { samples, playbacks, ramps } = await readAudio(tv)
    expect(playbacks.filter(({ asset }) => asset === 'marketChange')).toHaveLength(1)
    expect(Math.max(...samples.map(({ peak }) => peak))).toBeLessThan(.95)
    expect(ramps.some(({ value }) => value === .22)).toBe(true)
    await info.attach('pomiar-dzwieku-zmiany', { body: JSON.stringify({ peak: await effectPeak(tv, 'marketChange') }), contentType: 'application/json' })
    await layout('zmiana-rynku', true)
    await expect(tv.getByText('Ustalanie cen', { exact: true })).toBeVisible()
    await expect(tv.locator('.market-change')).toHaveCount(0, { timeout: 7_000 })
    await expect(tv.getByLabel('Uczestnicy bez decyzji').locator('li')).toHaveCount(15)
    await expect(tv.getByRole('progressbar', { name: 'Postęp decyzji' })).toHaveAttribute('value', '0')
    await layout('ustalanie-cen-bez-decyzji')
    await expect(phone.getByRole('region', { name: 'Decyzja w Targu' })).toBeVisible()
    await expect(phone.getByRole('button', { name: 'Dźwięk TV' })).toHaveCount(0)
    for (const width of [360, 390, 430]) {
      await phone.setViewportSize({ width, height: 800 })
      expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await expect(phone.getByRole('region', { name: 'Decyzja w Targu' }).getByRole('textbox', { name: /^Cena —/ })).toHaveCount(2)
    }
    await phone.screenshot({ path: info.outputPath('telefon.png'), fullPage: true, animations: 'disabled' })

    async function submitPrices(player: LocalActor, winner = false) {
      const { fruits } = (await room.engine(player)).game!.market!.own!
      accepted(await decide(player, 'prices', { prices: Object.fromEntries(fruits.map((fruit) => [fruit, winner ? 49 : 50])) }))
    }
    await Promise.all(room.players.slice(1, 9).map((player) => submitPrices(player)))
    await expect(tv.getByRole('progressbar', { name: 'Postęp decyzji' })).toHaveAttribute('value', '8')
    await expect(tv.getByLabel('Uczestnicy bez decyzji').locator('li')).toHaveCount(7)
    await layout('ustalanie-cen', true)
    await Promise.all([submitPrices(room.players[0], true), ...room.players.slice(9).map((player) => submitPrices(player))])
    await tick()
    await expect(tv.locator('.market-offers li')).toHaveCount(30)
    await expect(tv.locator('.market-card[data-fruit=apple] .market-offers li')).toHaveCount(15)
    await expect(phone.getByText('Wyniki rundy', { exact: true })).toBeVisible()
    await layout('wyniki-rundy', true)

    await expire()
    await expect(tv.getByText(/^Wygrywa /)).toBeVisible()
    await layout('ujawnienie')
    await expire()
    await expect(tv.getByText('Trwa wybór nagrody zwycięzcy.')).toBeVisible()
    await layout('nagroda')
    accepted(await decide(room.players[0], 'reward', { recipient: null }, null))
    await tick()
    await expect(tv.getByRole('region', { name: 'Nagroda zwycięzcy' })).toContainText('Nagroda zwycięzcy nie została przyznana.')
    await expect(tv.locator('.tv-ranking-columns tbody tr')).toHaveCount(15, { timeout: 8_000 })
    await layout('klasyfikacja', true)
  } finally { await Promise.all([tvContext.close(), phoneContext.close()]); await db.close() }
})


test('Targ ujawnia 15 kart SEKRETU, pełne oferty oraz nagrodę jako łączne 10 punktów', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu.')
  const db = await openLocalDb()
  const tvContext = await browser.newContext({ baseURL, viewport: { width:1280, height:720 } })
  const phoneContext = await browser.newContext({ baseURL, viewport: { width:360, height:800 } })
  try {
    const room = await localTournament(db, 15)
    const lobby = await room.lobby()
    for (const [index, { id }] of lobby.participants.entries()) {
      await db.query('update game25_private.participants set name=$2 where id=$1', [id, `Aleksandra Katarzyna Kowalska ${index + 1}`])
    }
    const tick = () => db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare', { module: 'market', mode: 'automatic' }))
    const game = (await room.engine()).game!
    accepted(await room.configure({ ...game.config, rounds: 1, awardSeconds: 3 }))
    accepted(await room.command('begin_game'))
    await db.query(`with sellers as (
      select participant_id, (row_number() over (order by participant_id) - 1)::int as seat
      from game25_private.market_holdings where game_id=$1
    ) update game25_private.market_holdings h set fruit_a='apple',
      fruit_b=(array['banana','grape','strawberry','watermelon','pineapple'])[1 + sellers.seat % 5]
    from sellers where game_id=$1 and h.participant_id=sellers.participant_id`, [game.id])
    const phaseEnds = async () => {
      await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1", [game.id])
      await tick()
    }
    await localSession(tvContext, db, baseURL, 'display', room.tv)
    await localSession(phoneContext, db, baseURL, 'player', room.players[0])
    const [tv, phone] = await Promise.all([tvContext.newPage(), phoneContext.newPage()])
    await Promise.all([tv.goto(`/display?tournament=${room.id}`), phone.goto(`/play?room=${room.roomCode}`)])
    const stage = tv.getByRole('region', { name: 'Targ', exact: true })
    const cards = stage.getByRole('region', { name: 'Tajemnice Targu' })
    await phaseEnds()
    await phaseEnds()
    const round = (await room.engine()).game!.round!.id
    for (const [index, player] of room.players.entries()) {
      const { fruits } = (await room.engine(player)).game!.market!.own!
      accepted(await localRpc(db, player, 'game25_market_decide', [room.id, game.id, round, 'prices',
        { prices: Object.fromEntries(fruits.map((fruit) => [fruit, index === 0 ? 49 : 50])), secret: 'apple' }]))
    }
    await tick()
    await wake(tv)
    await expect(stage.getByText('SEKRET · wyniki utajnione', { exact: true })).toBeVisible()
    await expect(cards).toHaveCount(0)
    expect((await room.engine(room.tv)).game?.market?.rounds[0].markets.find(({ fruit }) => fruit === 'apple'))
      .toEqual({ fruit: 'apple', secret: true })
    await phaseEnds()
    await wake(tv)
    await expect(cards.getByRole('button')).toHaveCount(15)
    await expect(stage.getByRole('columnheader', { name: 'Podstawowe punkty rankingowe' })).toHaveCount(2)
    await expect(stage.getByRole('columnheader', { name: 'Standard' })).toHaveCount(0)
    for (const [width, height] of [[1280, 720], [1920, 1080]]) {
      await tv.setViewportSize({ width, height })
      const overflow = await cards.getByRole('button').evaluateAll((buttons) => buttons.flatMap((button) => {
        const bounds = button.getBoundingClientRect()
        return bounds.bottom > innerHeight || bounds.right > innerWidth || button.scrollHeight > button.clientHeight + 1
          ? [{ bottom: bounds.bottom, height: bounds.height, scroll: button.scrollHeight, client: button.clientHeight }]
          : []
      }))
      const blocks = await stage.evaluate((element) => [...element.children].map((node) =>
        [node.className, Math.round(node.getBoundingClientRect().height), Math.round(node.getBoundingClientRect().bottom)]))
      expect(overflow, `${width} × ${height} · ${JSON.stringify(blocks)}`).toEqual([])
      expect(await tv.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
    }
    await cards.getByRole('button').first().click()
    const detail = tv.getByRole('dialog', { name: 'Jabłka · Runda 1' })
    await expect(detail.locator('.market-offers li')).toHaveCount(15)
    await expect(detail.getByText(/Najniższa cena/)).toContainText('4,90')
    await tv.keyboard.press('Escape')
    await expect(phone.getByText('Ujawnione SEKRETY', { exact: true })).toBeVisible()
    for (const width of [360, 390, 430]) {
      await phone.setViewportSize({ width, height: 800 })
      expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await phaseEnds()
    const positions = (await room.engine()).game!.market!.positions!
    const recipient = positions.at(-1)!
    for (const player of room.players) {
      if ((await room.engine(player)).game?.market?.own?.canAward) {
        accepted(await localRpc(db, player, 'game25_market_decide', [room.id, game.id, null, 'reward', { recipient: recipient.id }]))
      }
    }
    await tick()
    await wake(tv)
    await expect(stage.getByRole('region', { name: 'Nagroda zwycięzcy' }).getByText(recipient.name, { exact: true })).toBeVisible()
    await expect(stage.getByText(/Łącznie 10 pkt rankingowych/)).toBeVisible()
    await expect(stage.locator('[data-awarded=true]')).toHaveCount(1, { timeout: 9_000 })
    await expect(stage.locator('[data-awarded=true]').getByRole('cell', { name: '10,0' })).toBeVisible()
    expect((await room.engine()).ranking.find(({ id }) => id === recipient.id)?.units).toBe(3_603_600)
    await phaseEnds()
    accepted(await room.lobbyChange('finish'))
    await wake(tv)
    await expect(tv.getByRole('heading', { name: 'Wielki finał GAME25' })).toBeVisible()
    accepted(await localRpc(db, room.admin, 'game25_finale_skip', [room.id]))
    await wake(tv)
    const finals = tv.getByRole('region', { name: 'Finał turnieju' })
    await expect(finals.getByRole('region', { name: 'Miejsce 1' })).toContainText(recipient.name)
    await expect(finals.locator('tbody tr')).toHaveCount(15)
  } finally { await Promise.all([tvContext.close(), phoneContext.close()]); await db.close() }
})

test('Dyktator pokazuje prywatną rolę, ustawę, skandal i pełny finał',async ({ browser,baseURL },info)=>{
  test.setTimeout(120_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu.')
  const db=await openLocalDb()
  const tvContext=await browser.newContext({baseURL,viewport:{width:1280,height:720}})
  const phoneContext=await browser.newContext({baseURL,viewport:{width:390,height:844}})
  const deputyContext=await browser.newContext({baseURL,viewport:{width:390,height:844}})
  const attackerContext=await browser.newContext({baseURL,viewport:{width:390,height:844}})
  try {
    const room=await localTournament(db,14)
    const tick=()=>db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
    const prepared=(await room.engine()).game!
    await db.query('update game25_private.game_instances set rules_version=2 where id=$1',[prepared.id])
    accepted(await room.command('begin_game'))
    const game=(await room.engine()).game!
    await db.query("update game25_private.dictator_state set deck=array_fill('fascist'::text,array[20]) || array_fill('democrat'::text,array[10]) where game_id=$1",[game.id])
    const members=(await db.query<{participant:string;role:string;user_id:string;seat:number}>(
      'select m.participant_id as participant,m.role,m.seat,s.user_id from game25_private.dictator_members m join game25_private.player_sessions s on s.participant_id=m.participant_id where m.game_id=$1 order by m.seat',[game.id])).rows
    const actor=(participant:string)=>room.players.find(({id})=>id===members.find((entry)=>entry.participant===participant)?.user_id)!
    const leader=actor(members[0].participant)
    const deputy=actor(members[1].participant)
    await Promise.all([localSession(tvContext,db,baseURL,'display',room.tv),localSession(phoneContext,db,baseURL,'player',leader),
      localSession(deputyContext,db,baseURL,'player',deputy)])
    await installAudioProbe(tvContext)
    const tv=await tvContext.newPage()
    const phone=await phoneContext.newPage()
    const deputyPage=await deputyContext.newPage()
    phone.setDefaultTimeout(10_000)
    const current=async ()=>(await room.engine()).game!
    async function expire() {
      await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
      await tick()
    }
    const decide=async (player:LocalActor,kind:string,value:string)=>{
      const state=await current()
      return localRpc(db,player,'game25_dictator_decide',[room.id,game.id,state.dictator!.turn,state.phase,randomUUID(),kind,value])
    }
    const screenshot=async (page:Page,name:string)=>{
      if (page===tv) {
        for (const [width,height] of [[1280,720],[1920,1080]]) {
          await page.setViewportSize({width,height})
          const fits=await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight && document.documentElement.scrollWidth<=innerWidth)
          expect(fits,name).toBe(true)
          if (width===1280) await page.screenshot({path:info.outputPath(`${name}.png`),animations:'disabled'})
        }
      } else {
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name).toBe(true)
        await page.screenshot({path:info.outputPath(`${name}.png`),fullPage:true,animations:'disabled'})
      }
    }
    await Promise.all([tv.goto(`/display?tournament=${room.id}`),phone.goto(`/play?room=${room.roomCode}`),deputyPage.goto(`/play?room=${room.roomCode}`)])
    await expire()
    await expect(phone.getByText('Twoja rola',{exact:true})).toBeVisible()
    await expect(phone.locator('.dict-role')).toBeVisible()
    await expect(tv.locator('.dict-role')).toHaveCount(0)
    await screenshot(phone,'01-prywatna-rola')
    await tv.getByRole('button',{name:'Dźwięk TV'}).click()
    await tv.getByRole('button',{name:'Włącz dźwięk'}).click()
    await expect(tv.getByLabel('Efekty i fanfary')).toBeChecked()
    await tv.keyboard.press('Escape')
    await expire()
    await expect(tv.getByText('Negocjacje',{exact:true})).toBeVisible()
    await expect(tv.getByLabel('Kolejność Liderów').locator('li')).toHaveCount(14)
    await screenshot(tv,'02-plansza-tv')

    const police=members.filter(({role})=>role==='politician')
    if (police[0].participant===members[0].participant) police.reverse()
    const attacker=actor(police[0].participant)
    await localSession(attackerContext,db,baseURL,'player',attacker)
    const attackerPage=await attackerContext.newPage()
    await attackerPage.goto(`/play?room=${room.roomCode}`)
    await attackerPage.getByText('Skaż za korupcję',{exact:true}).click()
    await attackerPage.getByLabel('Cel zdolności').selectOption(members[0].participant)
    await attackerPage.route('**/rest/v1/rpc/game25_dictator_decide',async (route)=>{
      const body=route.request().postDataJSON() as Record<string,unknown>
      accepted(await localRpc(db,attacker,'game25_dictator_decide',params.game25_dictator_decide.map((key)=>body[key])))
      await route.abort('connectionreset')
    },{times:1})
    attackerPage.once('dialog',dialog=>dialog.accept())
    await attackerPage.getByRole('button',{name:'Zatwierdź zdolność'}).click()
    await expect(attackerPage.getByRole('dialog',{name:'Zdolność zapisana'})).toBeVisible()
    await attackerPage.getByRole('button',{name:'Zamknij',exact:true}).click()
    expect((await room.engine(attacker)).game!.dictator!.own!.actions).toHaveLength(1)
    const scandalPeak = () => effectPeak(tv, 'dictScandal')
    expect(await scandalPeak()).toBe(0)
    await db.query("update game25_private.dictator_abilities set reveal_due=now()-interval '1 second' where game_id=$1",[game.id])
    await tick()
    await expect(tv.getByRole('region',{name:'Dyktator'}).getByText('Skandal polityczny',{exact:true})).toBeVisible()
    await expect.poll(scandalPeak).toBeGreaterThan(.10)
    await screenshot(tv,'07-skandal-polityczny')
    const invalid=members.find(({participant})=>![members[0].participant,members[1].participant,police[1].participant].includes(participant))!
    accepted(await decide(actor(police[1].participant),'ability',invalid.participant))
    expect(await decide(leader,'plan',invalid.participant)).toEqual({error:'nomination_rejected'})
    await expect(tv.getByText(/Nominacja odrzucona · \+60 sekund/)).toBeVisible()
    await screenshot(tv,'08-odrzucenie-nominacji')
    await expire()
    await expect(phone.getByRole('button',{name:'Zatwierdź nominację'})).toBeVisible()
    await screenshot(phone,'03-wybor-zastepcy')
    await phone.getByLabel('Wybierz Zastępcę').selectOption(members[1].participant)
    await phone.getByRole('button',{name:'Zatwierdź nominację'}).click()
    await expect.poll(async ()=>(await room.engine(leader)).game!.yourVoted).toBe(true)
    await tick()
    await expect(tv.getByRole('region',{name:'Dyktator'}).getByText('Głosowanie nad rządem',{exact:true})).toBeVisible()
    await screenshot(tv,'04-glosowanie-rzadu')

    for (let number=1;number<=5;number++) {
      if (number>1) {
        await expire()
        const nomination=await current()
        const operator=actor(nomination.dictator!.leader!)
        const own=(await room.engine(operator)).game!.dictator!.own!
        accepted(await decide(operator,'nominate',own.candidates[0]))
        await tick()
      }
      const voting=await current()
      const currentLeader=actor(voting.dictator!.leader!)
      const currentDeputy=actor(voting.dictator!.deputy!)
      await Promise.all(room.players.map(async (player)=>accepted(await decide(player,'vote','yes'))))
      await tick()
      await expire()
      if (number===1) {
        await expect(phone.getByLabel('Twoje karty ustaw').getByRole('button')).toHaveCount(3)
        await expect(deputyPage.getByLabel('Twoje karty ustaw')).toHaveCount(0)
        await screenshot(phone,'05-karty-lidera')
        await phoneContext.setOffline(true)
        await expire()
        expect((await current()).phase).toBe('dict_discard')
        await phoneContext.setOffline(false)
        await expect(phone.getByLabel('Twoje karty ustaw').getByRole('button').first()).toBeEnabled()
      }
      accepted(await decide(currentLeader,'discard','1'))
      await tick()
      if (number===1) {
        await expect(deputyPage.getByLabel('Twoje karty ustaw').getByRole('button')).toHaveCount(2)
        await screenshot(deputyPage,'06-karty-zastepcy')
        await deputyContext.setOffline(true)
        await expire()
        expect((await current()).phase).toBe('dict_enact')
        await deputyContext.setOffline(false)
        await expect(deputyPage.getByLabel('Twoje karty ustaw').getByRole('button').first()).toBeEnabled()
      }
      accepted(await decide(currentDeputy,'enact','2'))
      await tick()
      await expire()
    }
    await expire()
    await expect(phone.getByLabel('Wskaż Dyktatora')).toBeVisible()
    await screenshot(phone,'09-finalowe-wskazanie')
    const dictator=members.find(({role})=>role==='dictator')!
    await Promise.all(room.players.map(async (player)=>accepted(await decide(player,'identify',dictator.participant))))
    await tick()
    await expire()
    await expire()
    await expect(tv.getByText('Ujawnienie ról',{exact:true})).toBeVisible()
    await screenshot(tv,'10-ujawnienie-rol')
    await expire()
    await expect(tv.getByRole('heading',{name:/Runda 1 ·/})).toBeVisible()
    await screenshot(tv,'11-historia-rundy')
    for(let i=0;i<5;i++) await expire()
    await expect(tv.getByText('Tajne zdolności',{exact:true})).toBeVisible()
    await screenshot(tv,'12-tajne-zdolnosci')
    await expire()
    await expect(tv.getByText(/Bonus za zwycięstwo Demokratów: 1 pkt/)).toBeVisible()
    await expire()
    await expect(tv.locator('.tv-ranking-columns tbody tr')).toHaveCount(14)
    await screenshot(tv,'13-klasyfikacja')
  } finally { await Promise.all([tvContext.close(),phoneContext.close(),deputyContext.close(),attackerContext.close()]); await db.close() }
})

test('Dyktator 5.3 pokazuje sterowanie na telefonie, publiczne zdarzenia TV i ręczny finał', async ({ browser, baseURL }, info) => {
  test.setTimeout(120_000)
  if (!baseURL) throw new Error('Brakuje lokalnego adresu.')
  const db = await openLocalDb()
  const tvContext = await browser.newContext({ baseURL, viewport:{ width:1280, height:720 },
    recordVideo:{ dir:info.outputPath('nagrania'), size:{ width:1280, height:720 } } })
  const adminContext = await browser.newContext({ baseURL })
  const leaderContext = await browser.newContext({ baseURL, viewport:{ width:360, height:780 } })
  const voterContext = await browser.newContext({ baseURL, viewport:{ width:390, height:844 } })
  const deputyContext = await browser.newContext({ baseURL, viewport:{ width:430, height:900 } })
  try {
    const room = await localTournament(db,15)
    const tick = () => db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
    accepted(await room.command('begin_game'))
    const game = (await room.engine()).game!
    const expire = async () => {
      await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
      await tick()
    }
    const members = (await db.query<{participant:string;role:string;user_id:string;seat:number}>(
      'select m.participant_id as participant,m.role,m.seat,s.user_id from game25_private.dictator_members m join game25_private.player_sessions s on s.participant_id=m.participant_id where m.game_id=$1 order by m.seat',
      [game.id])).rows
    const [leaderMember,deputyMember,detectiveMember,convict] = members
    const detective = members.find(({role})=>role==='detective')!
    if (detective !== detectiveMember) {
      await db.query("update game25_private.dictator_members set role=case when participant_id=$2 then 'detective' else $4 end where game_id=$1 and participant_id in ($2,$3)",
        [game.id,detectiveMember.participant,detective.participant,detectiveMember.role])
    }
    const longNames = ['Aleksandra Katarzyna Kowalska','Bartłomiej Krzysztof Nowak','Katarzyna Magdalena Zielińska']
    for (const [index,member] of members.entries()) {
      await db.query('update game25_private.participants set name=$2 where id=$1',
        [member.participant, `${longNames[index%3].slice(0,29)} ${index+1}`])
    }
    const actor = (user: string) => room.players.find(({id})=>id===user)!
    const leader = actor(leaderMember.user_id)
    const deputy = actor(deputyMember.user_id)
    const voter = actor(detectiveMember.user_id)
    const target = members.find((member)=>member !== detectiveMember && member.role==='doctor') ?? convict
    const phaseOf = async ()=>(await room.engine()).game!
    const decide = async (player:LocalActor,kind:string,value:string)=>{
      const state=await phaseOf()
      return localRpc(db,player,'game25_dictator_decide',[room.id,game.id,state.dictator!.turn,state.phase,randomUUID(),kind,value])
    }
    await Promise.all([
      localSession(tvContext,db,baseURL,'display',room.tv),localSession(adminContext,db,baseURL,'admin',room.admin),
      localSession(leaderContext,db,baseURL,'player',leader),localSession(voterContext,db,baseURL,'player',voter),
      localSession(deputyContext,db,baseURL,'player',deputy),
    ])
    await installAudioProbe(tvContext)
    const [tv,admin,lead,phone,second] = await Promise.all([tvContext,adminContext,leaderContext,voterContext,deputyContext].map((ctx)=>ctx.newPage()))
    const board = tv.getByRole('region',{name:'Dyktator'})
    const tvEvent = board.locator('.dict-tv-event')
    const shot = (page:Page,name:string) => page.screenshot({path:info.outputPath('zrzuty',`${name}.png`),fullPage:page!==tv})
    const fitPhone = async (page:Page, button:string) => {
      for (const width of [360, 390, 430]) {
        await page.setViewportSize({ width, height: 800 })
        await expect(page.getByRole('button',{name:button,exact:true})).toBeInViewport()
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      }
      await page.setViewportSize({ width: 360, height: 800 })
    }
    const fitTv = async (id:string) => {
      for (const [width,height] of [[1280,720],[1920,1080],[1160,650]]) {
        await tv.setViewportSize({width,height})
        const fit = await tv.evaluate(() => {
          const inside = (r: DOMRect) => r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight+1 && r.right <= innerWidth+1
          const tiles = Array.from(document.querySelectorAll('.dict-round-tile,.dict-queue li,.dict-roles-list li,.dict-ability-board section,.dict-abilities-list li,.dict-head-meta,.dict-law-track section,.dict-tv-event'),(el)=>el.getBoundingClientRect())
          return {
            width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,
            overflow:tiles.filter((tile)=>!inside(tile)).map(({x,y,width,height})=>({x,y,width,height})),
          }
        })
        await shot(tv,`${id}-${width}`)
        expect(fit.height,`${id} ${width} × ${height}`).toBeLessThanOrEqual(height+1)
        expect(fit.width).toBeLessThanOrEqual(width)
        expect(fit.overflow).toEqual([])
      }
      await tv.setViewportSize({width:1280,height:720})
    }

    await Promise.all([tv.goto(`/display?tournament=${room.id}`),admin.goto('/admin'),
      ...[lead,phone,second].map((page)=>page.goto(`/play?room=${room.roomCode}`))])
    await expect(board).toBeVisible()
    await expire()
    await expect(phone.getByText('Twoja rola: Detektyw')).toBeVisible()
    await phone.getByText('Twoja rola: Detektyw').click()
    const roleToggle = phone.locator('.action-disclosure').filter({ hasText:'Twoja rola: Detektyw' })
    await expect(roleToggle).toHaveAttribute('open','')
    await expect(roleToggle.locator('.action-disclosure-arrow')).toHaveCSS('width','24px')
    await expect(roleToggle.locator('.action-disclosure-arrow')).toHaveCSS('transform','matrix(-1, 0, 0, -1, 0, 0)')
    await expect(phone.getByText(/raz na rundę możesz sprawdzić nową osobę/i)).toBeVisible()
    await shot(phone,'02-prywatna-rola')
    await phone.getByText('Twoja rola: Detektyw').click()
    await expect(roleToggle).not.toHaveAttribute('open')
    await tv.getByRole('button',{name:'Dźwięk TV'}).click()
    await tv.getByRole('button',{name:'Włącz dźwięk'}).click()
    await tv.keyboard.press('Escape')

    await expire()
    await wake(tv)
    await expect(tvEvent).toContainText('Nowy Lider')
    await shot(tv,'13-nowy-lider')
    await expect(phone.locator('.show-header').getByText('Runda 1',{exact:true})).toBeVisible()
    await expect(phone.locator('.show-header').getByText('Negocjacje',{exact:true})).toBeVisible()
    await expect(phone.locator('.dict-law-track,.dict-queue')).toHaveCount(0)
    await shot(phone,'01-negocjacje')
    await phone.getByText('Sprawdź uczestnika',{exact:true}).click()
    await phone.getByLabel('Cel zdolności').selectOption(target.participant)
    await phone.route('**/rest/v1/rpc/game25_dictator_decide',async (route)=>{
      const body=route.request().postDataJSON() as Record<string,unknown>
      accepted(await localRpc(db,voter,'game25_dictator_decide',params.game25_dictator_decide.map((key)=>body[key])))
      await route.abort('connectionreset')
    },{times:1})
    phone.once('dialog',dialog=>dialog.accept())
    await phone.getByRole('button',{name:'Zatwierdź zdolność'}).click()
    const result = phone.getByRole('dialog',{name:'Wynik śledztwa'})
    await expect(result.locator('.dict-proof-result')).not.toBeEmpty()
    await shot(phone,'03-wynik-sledztwa')
    await result.getByRole('button',{name:'Zamknij'}).click()
    await phone.reload()
    await phone.getByText('Moje śledztwa',{exact:true}).click()
    await expect(phone.locator('.action-disclosure-body').getByText(/Runda 1 · /)).toBeVisible()
    await shot(phone,'04-moje-sledztwa')

    await lead.getByLabel('Wybierz Zastępcę').selectOption(deputyMember.participant)
    await fitPhone(lead,'Nominuj i rozpocznij głosowanie')
    await shot(lead,'05-wczesna-nominacja')
    lead.once('dialog',dialog=>dialog.accept())
    await lead.getByRole('button',{name:'Nominuj i rozpocznij głosowanie'}).click()
    await expect.poll(async ()=>(await phaseOf()).phase).toBe('dict_vote')
    await wake(tv)
    await expect(tvEvent).toContainText('Wybrano Zastępcę')
    await shot(tv,'14-nominacja-zastepcy')
    await expect(lead.getByText(/Pozostali uczestnicy głosują/)).toBeVisible()
    await expect(second.getByText(/Pozostali uczestnicy głosują/)).toBeVisible()
    await expect(lead.getByRole('button',{name:'ZA',exact:true})).toHaveCount(0)
    await shot(lead,'07-lider-czeka')
    await fitPhone(phone,'Zatwierdź głos')
    await phone.getByRole('button',{name:'ZA',exact:true}).click()
    await shot(phone,'06-uczestnik-glosuje')
    await phone.getByRole('button',{name:'Zatwierdź głos'}).click()
    await expect(phone.getByText('Decyzja zapisana.')).toBeVisible()
    await expect(board.getByLabel('Postęp głosowania')).toContainText('/ 13')
    const police = (await db.query<{id:string}>("select participant_id as id from game25_private.dictator_members where game_id=$1 and role='politician'",[game.id])).rows
    const attacker = members.find(({participant})=>police.some(({id})=>id===participant) && participant!==convict.participant)!
    accepted(await decide(actor(attacker.user_id),'ability',convict.participant))
    await db.query("update game25_private.dictator_abilities set reveal_due=now()-interval '1 second' where game_id=$1 and reveal_due is not null",[game.id])
    await tick()
    await wake(tv)
    await expect(tvEvent).toContainText('Skandal polityczny')
    await shot(tv,'16-skandal')
    await tv.reload()
    await expect(board).toBeVisible()
    await expect(tvEvent).toHaveCount(0)
    await expect(board.getByLabel('Kolejność Liderów').locator('li')).toHaveCount(14)
    await expect(board.locator('.dict-excluded li')).toHaveCount(1)
    await shot(tv,'12-kolejka-ze-skazaniem')
    await tv.getByRole('button',{name:'Dźwięk TV'}).click()
    await tv.getByRole('button',{name:'Włącz dźwięk'}).click()
    await tv.keyboard.press('Escape')

    for (const member of members.slice(3)) accepted(await decide(actor(member.user_id),'vote','yes'))
    await tick()
    await wake(tv)
    await expect(tvEvent).toContainText('Rząd zatwierdzony')
    await shot(tv,'14b-rzad-zatwierdzony')
    await db.query("update game25_private.dictator_state set deck=array['fascist','fascist','democrat'] || deck[4:30] where game_id=$1",[game.id])
    await expire()
    await expect(lead.getByLabel('Twoje karty ustaw').getByRole('button')).toHaveCount(3)
    await expect(second.getByLabel('Twoje karty ustaw')).toHaveCount(0)
    await lead.getByLabel('Twoje karty ustaw').getByRole('button').first().click()
    await shot(lead,'08-odrzucenie-lider')
    lead.once('dialog',dialog=>dialog.accept())
    await lead.getByRole('button',{name:'Odrzuć wybraną ustawę'}).click()
    await expect(lead.getByText('Decyzja zapisana.')).toBeVisible()
    await tick()
    await expect(second.getByLabel('Twoje karty ustaw').getByRole('button')).toHaveCount(2)
    await second.getByRole('button',{name:'Faszystowska',exact:true}).click()
    await expect(second.getByText('Druga ustawa zostanie automatycznie uchwalona.')).toBeVisible()
    await shot(second,'09-odrzucenie-zastepca')
    second.once('dialog',dialog=>dialog.accept())
    await second.getByRole('button',{name:'Odrzuć wybraną ustawę'}).click()
    await expect(second.getByText('Decyzja zapisana.')).toBeVisible()
    await tick()
    expect((await phaseOf()).dictator?.laws.at(-1)?.law).toBe('democrat')
    await wake(tv)
    await expect(tvEvent).toContainText('Uchwalono ustawę demokratyczną')
    await shot(tv,'15-odwrocenie-ustawy')
    const rotator = tvEvent.locator('.dict-card-rotator')
    for (const ms of [140,410,580,820]) {
      const {faces,rounded} = await rotator.evaluate((element, time)=>{
        const rotation = element.getAnimations()[0]
        rotation.pause()
        rotation.currentTime = time
        const faces = Array.from(element.querySelectorAll('.dict-card-face'))
        return {faces:faces.length,rounded:faces.every((face)=>{
          const style = getComputedStyle(face)
          return Number.parseFloat(style.borderTopLeftRadius)>0 && style.backfaceVisibility==='hidden'
        })}
      },ms)
      expect({faces,rounded}).toEqual({faces:2,rounded:true})
      await shot(tv,`15-karta-klatka-${ms}`)
    }

    // Populate a maximum-size presentation fixture after exercising real decisions in the first round.
    for (let round=2;round<=9;round++) {
      const policy = round===9 || round%2===0 ? 'fascist' : 'democrat'
      const random = round===3
      const turn = round*2
      await db.query('insert into game25_private.game_rounds(game_id,number,revealed_at,result) values($1,$2,now(),$3::jsonb)',
        [game.id,round,JSON.stringify({law:policy,random,turn})])
      await db.query(`insert into game25_private.dictator_attempts(game_id,turn,round,leader,deputy,votes_for,votes_against,approved)
        values($1,$2,$3,$4,$5,4,9,false)`,[game.id,turn-1,round,members[round].participant,members[round+1].participant])
      await db.query(`insert into game25_private.dictator_attempts(game_id,turn,round,leader,deputy,approved,votes_for,votes_against,cards,discarded,deputy_discarded,enacted)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,case when $6 then 1 end,case when $6 then 2 end,case when $6 then 3 end)`,
        [game.id,turn,round,members[round+1].participant,members[round+2].participant,!random,random?4:8,random?9:5,
          random ? null : ['democrat','fascist',policy]])
    }
    await db.query("update game25_private.game_instances set phase='dict_law',round_no=9,timer_end=now()+interval '60 seconds' where id=$1",[game.id])
    await db.query('update game25_private.dictator_state set turn=18,leader=$2,deputy=$3 where game_id=$1',
      [game.id,members[10].participant,members[11].participant])
    await db.query('select game25_private.bump($1)',[room.id])
    await wake(tv)
    await expect(board.getByRole('region',{name:'Publiczna historia rund'}).locator('article')).toHaveCount(9)
    await expect(board.locator('.dict-mini-hands')).toHaveCount(0)
    await expect(tvEvent).toHaveCount(0)
    await fitTv('10-glowna-plansza')
    await shot(tv,'11-historia-publiczna')
    await db.query("select game25_private.dict_event($1,'fascist_law',null,now())",[game.id])
    await db.query('select game25_private.bump($1)',[room.id])
    await expect(tvEvent).toContainText('Uchwalono ustawę faszystowską')
    await expect.poll(() => effectPeak(tv, 'dictRed')).toBeGreaterThan(.08)
    await shot(tv,'15b-ustawa-faszystowska')
    await expect(tvEvent).toHaveCount(0)
    await db.query("update game25_private.game_rounds set result=result || '{\"random\":true}'::jsonb where game_id=$1 and number=9",[game.id])
    await db.query("select game25_private.dict_event($1,'random_law',null,now()), game25_private.dict_event($1,'fascist_law',null,now())",[game.id])
    await db.query('select game25_private.bump($1)',[room.id])
    await wake(tv)
    await expect(tvEvent).toContainText('Losowa ustawa po dwóch odrzuceniach')
    await shot(tv,'15c-losowa-ustawa')
    await db.query("update game25_private.game_rounds set result=result || '{\"random\":false}'::jsonb where game_id=$1 and number=9",[game.id])
    await expire()
    await wake(tv)
    const intro = board.getByRole('region',{name:'Wprowadzenie do finału'})
    await expect(intro.getByText('Faszyści uchwalili 5 ustaw')).toBeVisible()
    await expect(intro).toHaveCSS('opacity','1')
    await expect(tvEvent).toBeHidden()
    await shot(tv,'20-kto-jest-dyktatorem')
    await expect(intro).toHaveCount(0,{timeout:10_000})
    await expect(board.getByRole('region',{name:'Publiczna historia rund'}).getByRole('heading',{name:'Kto jest Dyktatorem?'})).toBeVisible()

    const byRole = (await db.query<{participant_id:string;role:string}>('select participant_id,role from game25_private.dictator_members where game_id=$1',[game.id])).rows
    const doctor = byRole.find(({role})=>role==='doctor')!
    const agent = byRole.find(({role})=>role==='agent')!
    const dictator = byRole.find(({role})=>role==='dictator')!
    let protectionId = 0
    for (let round=1;round<=7;round++) {
      const protectedId = members[5 + round%3].participant
      const protection = await db.query<{id:number}>(`insert into game25_private.dictator_abilities(game_id,round,actor,target,kind,occurred_at)
        values($1,$2,$3,$4,'doctor',now()) returning id::int`,[game.id,round,doctor.participant_id,protectedId])
      if (round===1) protectionId = protection.rows[0].id
    }
    const protectedId = members[6].participant
    const otherPolice = police.find(({id})=>id!==attacker.participant)!
    await db.query(`insert into game25_private.dictator_abilities(game_id,round,actor,target,kind,occurred_at,blocked_by)
      values($1,1,$2,$3,'politician',now(),$4)`,[game.id,otherPolice.id,protectedId,protectionId])
    const inspected = [dictator,...byRole.filter(({participant_id})=>participant_id!==dictator.participant_id)]
      .filter(({participant_id})=>![detectiveMember.participant,target.participant].includes(participant_id)).slice(0,8)
    for (const [index,member] of inspected.entries()) {
      await db.query(`insert into game25_private.dictator_abilities(game_id,round,actor,target,kind,occurred_at,observation)
        values($1,$2,$3,$4,'detective',now(),game25_private.dict_observe($5,'role'))`,
        [game.id,index+2,detectiveMember.participant,member.participant_id,member.role])
    }
    for (const [index,member] of byRole.filter(({participant_id})=>participant_id!==agent.participant_id).slice(0,13).entries()) {
      await db.query(`insert into game25_private.dictator_abilities(game_id,round,actor,target,kind,occurred_at,points,blocked_by)
        values($1,$2,$3,$4,'agent',now(),game25_private.dict_agent_hit(3,$5,$6::bigint is not null),$6)`,
        [game.id,member.participant_id===protectedId ? 1 : 2+index%7,agent.participant_id,member.participant_id,member.role,
          member.participant_id===protectedId ? protectionId : null])
    }
    await expire()
    await expect(phone.getByText('Wskaż osobę, która Twoim zdaniem jest Dyktatorem.')).toBeVisible()
    await expect(phone.getByText('Głosują wszyscy uczestnicy. Liczą się wyłącznie głosy Demokratów.')).toBeVisible()
    await expect(board.locator('.dict-ability-board')).toHaveCount(0)
    expect((await room.engine(room.tv)).game?.dictator).toMatchObject({abilities:null,roles:null,history:null,own:null})
    for (const member of members) accepted(await decide(actor(member.user_id),'identify',dictator.participant_id))
    await tick()
    await expire()
    await expire()
    await Promise.all([wake(tv),wake(phone),admin.reload()])
    await expect(board.getByRole('region',{name:'Pełna historia rund'}).locator('article')).toHaveCount(9)
    await expect(board.locator('.dict-roles-list li')).toHaveCount(15)
    const abilities = board.getByRole('region',{name:'Działania ról specjalnych'})
    await expect(abilities.locator('[data-ability="politician"] li')).toHaveCount(2)
    await expect(abilities.locator('[data-ability="agent"] li')).toHaveCount(13)
    await expect(abilities.locator('[data-ability="detective"] li')).toHaveCount(9)
    await expect(abilities.locator('[data-ability="doctor"]')).toContainText(/Ochrony 7 · Różne osoby 3/)
    await expect(abilities.locator('[data-ability="maverick"]')).toContainText(/pkt/)
    const firstRound = board.getByRole('article',{name:'Runda 1',exact:true})
    const leaderCards = firstRound.getByRole('group',{name:'Karty Lidera'})
    const deputyCards = firstRound.getByRole('group',{name:'Karty Zastępcy'})
    await expect(leaderCards.locator('span')).toHaveCount(3)
    await expect(deputyCards.locator('span')).toHaveCount(2)
    await expect(leaderCards.locator('[data-enacted="true"]')).toHaveCount(0)
    await expect(deputyCards.locator('[data-enacted="true"]')).toHaveCount(1)
    await expect(board.getByRole('timer')).toHaveCount(0)
    await fitTv('17-podsumowanie-rundy-i-role')
    await phone.getByText('Szczegóły zdolności',{exact:true}).click()
    await expect(phone.locator('.dict-ability-groups').getByText(/Łączny wynik:/)).toBeVisible()
    await shot(phone,'18-szczegoly-zdolnosci')
    const finish = admin.getByRole('button',{name:'Zakończ podsumowanie'})
    await expect(finish).toBeVisible()
    await shot(admin,'19-zakoncz-podsumowanie')
    admin.once('dialog',dialog=>dialog.accept())
    await finish.click()
    await expect.poll(async ()=>(await phaseOf()).phase).toBe('completed')
    await expect(board.getByRole('heading',{name:'Klasyfikacja Dyktatora'})).toBeVisible()
    await expire()
    await expect(tv.getByRole('heading',{name:'Ranking generalny'})).toBeVisible()
  } finally {
    await Promise.all([tvContext,adminContext,leaderContext,voterContext,deputyContext].map((ctx)=>ctx.close()))
    await db.close()
  }
})

test('Dyktator 5.3 wybiera testera, pomija czas i mieści piętnaście nazw w poczekalni', async ({ browser, baseURL }, info) => {
  test.setTimeout(60_000)
  if (!baseURL) throw new Error('Brakuje lokalnego adresu.')
  const db = await openLocalDb()
  const tvContext = await browser.newContext({ baseURL, viewport:{ width:1280, height:720 } })
  const adminContext = await browser.newContext({ baseURL, viewport:{ width:1440, height:900 } })
  try {
    const room = await localTournament(db,2,{test:true,start:false})
    const participants = (await room.lobby()).participants
    const humans = participants.filter(({isBot})=>!isBot).sort((a,b)=>a.name.localeCompare(b.name))
    await db.query('update game25_private.participants set name=$2 where id=$1',[humans[0].id,'JimmyNeutronix'])
    await db.query('update game25_private.participants set name=$2 where id=$1',[humans[1].id,'Katarzyna Magdalena Zielińska'])
    for (const [index,member] of participants.filter(({isBot})=>isBot).entries()) {
      const prefix = ['Aleksandra Katarzyna Kowalska','Bartłomiej Krzysztof Nowak','LongDisplayNameWithoutSpaces'][index%3]
      await db.query('update game25_private.participants set name=$2 where id=$1',[member.id,`${prefix} ${index+1}`])
    }
    await Promise.all([localSession(tvContext,db,baseURL,'display',room.tv),localSession(adminContext,db,baseURL,'admin',room.admin)])
    const [tv,admin] = await Promise.all([tvContext.newPage(),adminContext.newPage()])
    await Promise.all([tv.goto(`/display?tournament=${room.id}`),admin.goto('/admin')])
    await expect(tv.locator('.display-names > li')).toHaveCount(15)
    await expect(tv.getByText('JimmyNeutronix',{exact:true})).toBeVisible()
    for (const [width,height] of [[1280,720],[1920,1080],[1160,650]]) {
      await tv.setViewportSize({width,height})
      await expect.poll(()=>tv.evaluate(()=>{
        const tiles = Array.from(document.querySelectorAll('.display-names > li'))
        const heights = new Set(tiles.map((el)=>el.getBoundingClientRect().height))
        return heights.size===1 && document.documentElement.scrollWidth<=innerWidth && tiles.every((tile)=>{
          const frame = tile.querySelector('.display-name-frame')!.getBoundingClientRect()
          const name = tile.querySelector('.display-name-frame span')!
          const text = name.getBoundingClientRect()
          return getComputedStyle(name).whiteSpace==='nowrap' && text.left>=frame.left-1 && text.right<=frame.right+1
        })
      })).toBe(true)
      await tv.screenshot({path:info.outputPath('zrzuty',`02-poczekalnia-${width}.png`),fullPage:true})
    }

    accepted(await room.lobbyChange('start'))
    await db.query('select game25_private.run_automation()')
    await admin.reload()
    await admin.getByRole('button',{name:'Dyktator',exact:true}).click()
    const tester = admin.getByRole('group',{name:'Ustawienia testera'})
    await expect(tester.getByRole('option',{name:/^Bot/})).toHaveCount(0)
    const select = tester.getByLabel('Uczestnik testowy')
    await expect(select.getByRole('option')).toHaveCount(3)
    await select.selectOption(humans[1].id)
    await tester.getByLabel('Rola testera').selectOption('detective')
    await tester.getByLabel('Pozycja w kolejce Liderów').selectOption('1')
    await admin.getByRole('region',{name:'Sterowanie konkurencją'})
      .screenshot({path:info.outputPath('zrzuty','01-ustawienia-testera.png')})
    await admin.getByRole('button',{name:'Zapisz ustawienia'}).click()
    await expect.poll(async ()=>(await room.engine()).game?.config.testerId).toBe(humans[1].id)
    await admin.getByRole('button',{name:'Rozpocznij Dyktatora'}).click()
    await admin.getByRole('button',{name:'Pomiń fazę',exact:true}).click()
    await expect.poll(async ()=>(await room.engine()).game?.phase).toBe('dict_roles')
    await expect(tester).toHaveCount(0)
    await expect.poll(async ()=>(await room.engine(room.players[1])).game?.dictator?.own?.role).toBe('detective')
    await admin.getByRole('button',{name:'Pomiń fazę',exact:true}).click()
    await expect.poll(async ()=>(await room.engine()).game?.dictator?.leader).toBe(humans[1].id)
    await admin.getByRole('button',{name:'Pomiń fazę',exact:true}).click()
    await expect.poll(async ()=>(await room.engine()).game?.phase).toBe('dict_nominate')
    await expect(admin.getByRole('button',{name:'Pomiń fazę',exact:true})).toHaveCount(0)
  } finally {
    await Promise.all([tvContext,adminContext].map((ctx)=>ctx.close()))
    await db.close()
  }
})

test('Środkowy Wyścig pokazuje zasady, animowany tor i wspólny finał', async ({ browser, baseURL }) => {
  test.setTimeout(110_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu.')
  const db = await openLocalDb()
  const tvContext = await browser.newContext({ baseURL, viewport: { width:1280, height:720 } })
  const phoneContext = await browser.newContext({ baseURL, viewport: { width:360, height:800 } })
  try {
    const room=await localTournament(db,15)
    const lobby=await room.lobby()
    const ids=room.players.map((_,i)=>lobby.participants.find(({name})=>name===`Gracz ${i+1}`)!.id)
    for(const [index,id] of ids.entries()) await db.query('update game25_private.participants set name=$2 where id=$1',
      [id,`${['Aleksandra Katarzyna Kowalska','Bartłomiej Krzysztof Nowak','Katarzyna Magdalena Zielińska'][index%3].slice(0,29)} ${index+1}`])
    const tick=()=>db.query('select game25_private.run_automation()')
    await tick()
    accepted(await room.command('prepare',{module:'race',mode:'automatic'}))
    accepted(await room.command('begin_game'))
    const game=(await room.engine()).game!
    const expire=async()=>{
      await db.query("update game25_private.game_instances set timer_end=now()-interval '1 second' where id=$1",[game.id])
      await tick()
    }
    await Promise.all([localSession(tvContext,db,baseURL,'display',room.tv),localSession(phoneContext,db,baseURL,'player',room.players[0])])
    await installAudioProbe(tvContext)
    const [tv,phone]=await Promise.all([tvContext.newPage(),phoneContext.newPage()])
    const address=`/display?tournament=${room.id}`
    await Promise.all([tv.goto(address),phone.goto(`/play?room=${room.roomCode}`)])
    const stage=tv.getByRole('region',{name:'Środkowy Wyścig'})
    const track=stage.getByRole('region',{name:'Tor wyścigu'})
    const ownCards=phone.getByRole('group',{name:'Ruch własny'}).getByRole('button')
    const records=stage.getByRole('region',{name:'Co za wyścig!'})
    const results=stage.getByRole('region',{name:'Klasyfikacja wyścigu'})
    const sizes=[[1280,720],[1920,1080],[1160,650]]
    const fitTv=async(label:string)=>{
      for(const [width,height] of sizes) {
        await tv.setViewportSize({width,height})
        const fit=await stage.evaluate((element)=>{
          const rows=Array.from(element.querySelectorAll('.race-lanes li,.race-marker,.race-classification-list li,.race-record-grid article,.race-record-grid li'))
          return {width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,
            outside:rows.filter((row)=>{const rect=row.getBoundingClientRect();return rect.left<0 || rect.right>innerWidth+1 || rect.bottom>innerHeight+1}).length}
        })
        const description=`${label} · ${width} × ${height}`
        expect(fit.width,description).toBeLessThanOrEqual(width)
        expect(fit.height,description).toBeLessThanOrEqual(height+1)
        expect(fit.outside,description).toBe(0)
      }
    }
    await expect(stage.getByRole('region',{name:'Zasady wyścigu'})).toBeVisible()
    await expect(phone.getByText('Twój tajny sojusznik',{exact:false})).toBeVisible()
    await expect(stage.getByText('Twój tajny sojusznik',{exact:false})).toHaveCount(0)
    await expect(ownCards).toHaveCount(3)
    await expect(ownCards.first()).toBeDisabled()
    await tv.getByRole('button',{name:'Dźwięk TV'}).click()
    await tv.getByRole('button',{name:'Włącz dźwięk'}).click()
    await tv.keyboard.press('Escape')
    await fitTv('01-zasady')
    for(const width of [360,390,430]) {
      await phone.setViewportSize({width,height:800})
      expect(await phone.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await expire()
    await expect(track.locator('.race-lanes li')).toHaveCount(15)
    await expect(ownCards.first()).toBeEnabled()
    expect(new Set(await track.locator('.race-lanes li').evaluateAll((rows)=>rows.map((row)=>row.getAttribute('data-tier')))).size).toBe(1)
    async function arrangeTrack(positions:number[]) {
      for(const [index,position] of positions.entries()) {
        await db.query('update game25_private.race_members set track_position=$3 where game_id=$1 and participant_id=$2',[game.id,ids[index],position])
      }
      await wake(tv)
    }
    await arrangeTrack([-15,-13,-10,-8,-6,-5,-4,0,2,4,6,6,9,13,16])
    await expect(track.locator('.race-lanes li[data-position="-15"]')).toHaveCount(1)
    await fitTv('03-plansza-kolorowa')
    await arrangeTrack([1,1,2,3,3,4,5,6,6,8,9,10,12,13,78])
    await expect(track.locator('.race-lanes li[data-position="78"]')).toHaveCount(1)
    const tiers=await track.locator('.race-lanes li').evaluateAll((rows)=>rows.map((row)=>[row.getAttribute('data-position'),row.getAttribute('data-tier')]))
    expect(new Set(tiers.map(([,tier])=>tier)).size).toBeGreaterThanOrEqual(4)
    for (const [position,tier] of tiers) expect(tiers.filter(([p])=>p===position).every(([,t])=>t===tier)).toBe(true)
    await expect(track.locator('.race-axis-after').getByText('0',{exact:true})).toHaveCount(0)
    await fitTv('04-nierowny-tor')
    for(const width of [360,390,430]) {
      await phone.setViewportSize({width,height:800})
      await phone.getByRole('group',{name:'Ruch innego gracza'}).getByRole('button',{name:'±1',exact:true}).click()
      await phone.getByRole('button',{name:'Do tyłu'}).click()
      await phone.getByLabel('Przesuń uczestnika').selectOption(ids[1])
      const button=phone.getByRole('button',{name:'Zatwierdź ruch'})
      expect((await button.boundingBox())!.y+(await button.boundingBox())!.height).toBeLessThan(800)
    }
    await phone.getByRole('button',{name:'Zatwierdź ruch'}).click()
    await expect(phone.getByText(/Ruch zapisany/)).toBeVisible()
    await phone.reload()
    await expect(phone.getByRole('button',{name:'±1 Zużyta',exact:true})).toBeDisabled()
    const cards=[4,1,2,3,5,6]
    const sounds=async () => (await readAudio(tv)).playbacks.filter(({ asset }) => asset === 'raceMove').length
    for(let round=1;round<=6;round++) {
      if(round>1) await expire()
      const current=(await room.engine()).game!
      expect(current.phase).toBe('voting')
      const before=await sounds()
      for(const [index,player] of room.players.entries()) {
        if(round===1 && index===0) continue
        const card=cards[round-1]
        accepted(await localRpc(db,player,'game25_race_move',[room.id,game.id,current.round!.id,randomUUID(),
          card,index%2?-1:1,card<=3?ids[index]:ids[(index+1)%15]]))
      }
      expect((await room.engine()).game?.phase).toBe('revealed')
      if(round===1) {
        await expect(track.locator('.race-delta')).toHaveCount(15)
        await expect.poll(sounds).toBeGreaterThan(before)
        const moves=await track.locator('.race-marker').evaluateAll((markers)=>markers.map((marker)=>{
          const animation=marker.getAnimations()[0]
          if(!animation) return null
          animation.pause()
          const read=(time:number)=>{animation.currentTime=time;return parseFloat(getComputedStyle(marker).left)}
          const [start,mid,end]=[0,650,1350].map(read)
          animation.currentTime=650
          return {
            distance:Math.abs(start-end),
            interpolated:Math.min(start,end)<mid && mid<Math.max(start,end),
          }
        }))
        expect(moves.every(Boolean)).toBe(true)
        const displaced=moves.filter((move)=>move && move.distance>.1)
        expect(displaced.length).toBeGreaterThan(0)
        expect(displaced.every((move)=>move?.interpolated)).toBe(true)
        expect(await track.locator('.race-axis-before').textContent()).not.toBe(await track.locator('.race-axis-after').textContent())
        await tv.setViewportSize({width:1280,height:720})
      }
    }
    await expire()
    await wake(tv)
    await expect(stage).toHaveAttribute('data-phase','race_positions')
    await expect(stage.getByRole('region',{name:'Tor wyścigu'})).toBeVisible()
    await fitTv('06-maksymalny-sklad')
    await expire()
    await wake(tv)
    await expect(results.locator('li')).toHaveCount(15)
    await expect(results.getByText('Sojusznik:',{exact:false})).toHaveCount(15)
    await fitTv('07-klasyfikacja')
    await expire()
    await wake(tv)
    await expect(records.locator('article')).toHaveCount(3)
    await fitTv('08-ciekawostki')
    await expire()
    await wake(tv)
    await expect(stage.getByRole('timer')).toHaveCount(0)
    await expect(stage.getByRole('group',{name:'Widok podsumowania'})).toHaveCount(0)
    await expect(results.locator('li')).toHaveCount(15)
    await expect(results.getByText('Sojusznik:',{exact:false})).toHaveCount(15)
    await expect(records.locator('article')).toHaveCount(3)
    await fitTv('09-podsumowanie')
    const snapshot=await room.engine(room.tv)
    const summary=snapshot.game!
    const names=summary.race!.roster.map(({name})=>name)
    const endpoint='**/rest/v1/rpc/game25_engine_snapshot'
    await tv.route(endpoint,(route)=>route.fulfill({ json:{...snapshot,game:{...summary,race:{
      ...summary.race,highlights:{
        targeted:{value:3,people:names},
        steady:{value:9,people:names},
        twist:{kind:'last_move',value:3,people:names.map((name)=>({name,delta:3,round:6}))},
      },
    }}} }))
    await tv.reload()
    await expect(records.locator('article li')).toHaveCount(45)
    await fitTv('09b-pełne-listy-rekordów')
    await tv.unroute(endpoint)
    await tv.reload()
    accepted(await room.command('finish_race_summary'))
    await expect(results.getByText(/do rankingu/)).toHaveCount(15)
    await fitTv('10-punkty-rankingowe')
    await expire()
    await expect(tv.getByRole('heading',{name:'Ranking generalny'})).toBeVisible()
    await phone.getByText('Historia konkurencji · 1',{exact:true}).click()
    await phone.getByLabel('Rozegrana konkurencja').selectOption(game.id)
    await phone.getByText('Historia ruchów',{exact:true}).click()
    await expect(phone.locator('.race-move-history li')).toHaveCount(90)
  } finally { await Promise.all([tvContext.close(),phoneContext.close()]); await db.close() }
})

test('etap 6 po założeniu testowego pokoju przełącza kod, TV, operacje i sesję administratora',async({browser,baseURL})=>{
  test.setTimeout(60_000)
  if(!baseURL) throw new Error('Brak lokalnego adresu.')
  const db=await openLocalDb()
  const ctx=await browser.newContext({baseURL})
  try {
    const old=await localTournament(db,1,{test:true})
    await localSession(ctx,db,baseURL,'admin',old.admin)
    const page=await ctx.newPage()
    await page.goto('/admin')
    const top=page.getByRole('region',{name:'Bieżący turniej testowy'})
    const registration=page.getByRole('region',{name:'Rejestracja'})
    await expect(top.locator('.room-code')).toHaveText(old.roomCode)
    page.once('dialog',dialog=>dialog.accept())
    await top.getByRole('button',{name:'Nowy turniej testowy'}).click()
    await expect(registration.locator('.room-code')).not.toHaveText(old.roomCode)
    const current=await registration.locator('.room-code').innerText()
    expect(current).toMatch(/^\d{6}$/)
    await expect(top.locator('.room-code')).toHaveText(current)
    const link=await registration.getByRole('link',{name:'Otwórz ekran TV'}).getAttribute('href')
    const id=new URL(link!).searchParams.get('tournament')
    expect(id).not.toBe(old.id)
    const invitation=registration.locator('.registration-link')
    if(await invitation.count()) {
      expect(new URL((await invitation.getAttribute('href'))!).searchParams.get('room')).toBe(current)
      const screen=await browser.newContext({baseURL})
      try {
        await localSession(screen,db,baseURL,'display',old.tv)
        const tv=await screen.newPage()
        const displayLink=new URL(link!)
        await tv.goto(displayLink.pathname+displayLink.search+displayLink.hash)
        await tv.getByRole('button',{name:'Połącz ekran'}).click()
        const qr=tv.getByRole('img',{name:'Kod QR do rejestracji'})
        await expect(qr).toBeVisible()
        expect(new URL(await qrDestination(qr)).searchParams.get('room')).toBe(current)
      } finally { await screen.close() }
    }
    await registration.getByRole('button',{name:'Zamknij rejestrację'}).click()
    await expect(registration.getByRole('button',{name:'Otwórz rejestrację'})).toBeVisible()
    await page.reload()
    await expect(top.locator('.room-code')).toHaveText(current)
    await expect(registration.locator('.room-code')).toHaveText(current)
    expect((await old.lobby()).participants.some(({name})=>name==='Gracz 1')).toBe(true)
    await expect(page.getByRole('region',{name:'Uczestnicy'}).getByText('Gracz 1',{exact:true})).toHaveCount(0)
    expect((await db.query<{open:boolean}>('select registration_open as open from game25_private.tournaments where id=$1',[id])).rows[0].open).toBe(false)
    await page.getByText('Archiwum i czyszczenie',{exact:true}).click()
    const rooms=page.getByLabel('Pozostałe turnieje')
    await rooms.selectOption(old.id)
    await expect(top.locator('.room-code')).toHaveText(old.roomCode)
    await expect(registration.locator('.room-code')).toHaveText(old.roomCode)
    await rooms.selectOption(id!)
    await expect(top.locator('.room-code')).toHaveText(current)
    await expect(registration.getByRole('button',{name:'Otwórz rejestrację'})).toBeVisible()
  } finally { await ctx.close(); await db.close() }
})

test('etap 6 wyjaśnia na TV remis i pozostałe rozstrzygnięcia finałowego głosowania Dyktatora',async({browser,baseURL})=>{
  test.setTimeout(60_000)
  if(!baseURL) throw new Error('Brak lokalnego adresu.')
  const db=await openLocalDb()
  try {
    for (const [outcome,explanation] of [
      ['win','Dyktator samodzielnie otrzymał najwięcej ważnych głosów Demokratów.'],
      ['wrong','Demokraci wskazali niewłaściwego uczestnika.'],
      ['tie','Remis na pierwszym miejscu daje zwycięstwo Faszystom.'],
      ['empty','Nie oddano ważnych głosów Demokratów.'],
    ]) {
      const room=await localTournament(db,14)
      const context=await browser.newContext({baseURL,viewport:{width:1160,height:650}})
      try {
        await db.query('select game25_private.run_automation()')
        accepted(await room.command('prepare',{module:'dictator',mode:'automatic'}))
        accepted(await room.command('begin_game'))
        const game=(await room.engine()).game!
        const members=(await db.query<{participant_id:string;user_id:string;name:string;role:string}>(`
          select m.participant_id,s.user_id,p.name,m.role from game25_private.dictator_members m
          join game25_private.player_sessions s on s.participant_id=m.participant_id
          join game25_private.participants p on p.id=m.participant_id where m.game_id=$1 order by m.seat`,[game.id])).rows
        const dictator=members.find(({role})=>role==='dictator')!
        const democrats=members.filter(({role})=>role==='democrat')
        await db.query("update game25_private.game_instances set phase='dict_final_vote' where id=$1",[game.id])
        const turn=(await room.engine()).game!.dictator!.turn
        const identify=async(index:number,target:string)=>accepted(await localRpc(db,
          room.players.find(({id})=>id===democrats[index].user_id)!,'game25_dictator_decide',
          [room.id,game.id,turn,'dict_final_vote',randomUUID(),'identify',target]))
        if(outcome!=='empty') await identify(0,outcome==='wrong'?democrats[2].participant_id:dictator.participant_id)
        if(outcome==='tie') await identify(1,democrats[2].participant_id)
        await localSession(context,db,baseURL,'display',room.tv)
        const tv=await context.newPage()
        await tv.goto(`/display?tournament=${room.id}`)
        await expect(tv.getByText('Wskaż Dyktatora',{exact:true})).toBeVisible()
        const tally=tv.getByRole('region',{name:'Wynik finałowego głosowania'})
        await expect(tally).toHaveCount(0)
        accepted(await room.command('skip_phase',{reason:'Próba finałowego głosowania'}))
        await expect(tally.getByText(explanation,{exact:true})).toBeVisible()
        await expect(tally.getByText(`Prawdziwy Dyktator ${dictator.name}`,{exact:true})).toBeVisible()
        await expect(tally.locator('li')).toHaveCount(outcome==='tie'?2:outcome==='empty'?0:1)
        await expect(tally.getByText(outcome==='win'?'Wygrywają Demokraci':'Wygrywają Faszyści',{exact:true})).toBeVisible()
        expect(await tv.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(650)
      } finally { await context.close() }
    }
  } finally { await db.close() }
})
