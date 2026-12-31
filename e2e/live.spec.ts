import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, test } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'
import type { AutomationDiagnostics, EngineSnapshot } from '../src/domain/engine'
import { FRUITS } from '../src/domain/market'
import type { Fruit, MarketOptions } from '../src/domain/market'
import type { PlayerLobbySnapshot } from '../src/domain/tournament'
import { browserRealtime, clockSeconds, liveAdmin, liveClient, liveGuests, liveRoom, observeUpdates, phase, rpc, seedBrowser } from './live-support'
import type { LiveClient, LiveRoom } from './live-support'
import { effectPeak, installAudioProbe, readAudio } from './audio-probe'

test.describe.configure({ mode: 'serial', retries: 0 })

let admin: LiveClient
let players: LiveClient[]
let display: LiveClient
let replacement: LiveClient
let humans: LiveRoom
let bots: LiveRoom
const marketRooms: LiveRoom[] = []

test.beforeAll(async () => {
  test.setTimeout(60_000)
  admin = await liveAdmin()
  // One allocation per run. Both games and the permission checks reuse these identities.
  const guests = await liveGuests(16)
  players = guests.slice(0, 14)
  display = guests[14]
  replacement = guests[15]
})

test.afterAll(async () => {
  try {
    const cleanup = await Promise.allSettled([humans?.finish(), bots?.finish(), ...marketRooms.map((room) => room.finish())])
    if (cleanup.some(({ status }) => status === 'rejected')) throw new Error('Nie udało się zamknąć jednego z pokojów utworzonych przez test.')
  } finally {
    await Promise.allSettled([...(players ?? []), admin, display, replacement].filter(Boolean).map((client) => client.removeAllChannels()))
  }
})

function ballot(room: LiveRoom, snapshot: EngineSnapshot) {
  if (!snapshot.game?.round) throw new Error('Brakuje rundy.')
  return { ...room.target, p_game: snapshot.game.id, p_round: snapshot.game.round.id }
}

async function visibleUpdateRow(client: LiveClient, room: LiveRoom) {
  const { data } = await client.from('game25_updates').select('tournament_id,revision').eq('tournament_id', room.id)
  return (data ?? []).length
}

async function assertPrivateTableDenied(client: LiveClient) {
  const results = await Promise.all(['minority_votes', 'game_decisions', 'score_ledger', 'player_sessions']
    .map((table) => client.schema('game25_private').from(table).select('*').limit(1)))
  expect(results.map(({ error }) => Boolean(error))).toEqual([true, true, true, true])
}

async function timerAgreement(pages: Page[], state: EngineSnapshot) {
  const deadline = state.game?.timerEnd
  if (!deadline) throw new Error('Brakuje terminu fazy do porównania zegarów.')
  const measuredAt = Date.now()
  const readings = await Promise.all(pages.map(async (page) => clockSeconds(await page.getByRole('timer').innerText())))
  const expected = Math.max(0, Math.ceil((Date.parse(deadline) - Date.parse(state.serverNow) - (Date.now() - measuredAt)) / 1000))
  const spread = Math.max(...readings) - Math.min(...readings)
  expect(spread).toBeLessThanOrEqual(2)
  expect(Math.max(...readings.map((reading) => Math.abs(reading - expected)))).toBeLessThanOrEqual(3)
  return { spreadSeconds: spread, readingsSeconds: readings, expectedSeconds: expected }
}

async function measurements(info: TestInfo, name: string, data: unknown) {
  const path = info.outputPath(`${name}.json`)
  await writeFile(path, JSON.stringify(data, null, 2), 'utf8')
  await info.attach(name, { path, contentType: 'application/json' })
}

test('etap 10.1 · synchronizacja 14 aktywnych kontrolerów na Vercel', async ({ browser, baseURL }, info) => {
  test.skip(process.env.GAME25_HOSTED_E2E !== '1', 'Scenariusz wymaga publicznego wdrożenia.')
  test.setTimeout(240_000)
  if (!baseURL) throw new Error('Brak adresu wdrożenia.')
  const room = humans = await liveRoom(admin)
  for (const bot of room.lobby.participants.filter(({ isBot }) => isBot)) await room.adjust('remove', { participant: bot.id })
  for (let index = 0; index < players.length; index += 4) {
    await Promise.all(players.slice(index, index + 4).map((player, offset) => room.join(player, `Kontroler ${index + offset + 1}`)))
  }
  expect((await room.snapshot()).participants.filter(({ presence, isBot }) => presence === 'active' && !isBot)).toHaveLength(14)
  await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
  await room.change('start')
  const metrics = { origin: baseURL, rpc: 0, failed: 0, http5xx: 0, http429: 0, revisions: 0, sockets: 0, closed: 0,
    subscriptions: 0, restoredMs: 0, delayedReadMs: 0, rounds: [] as { number: number; spread: number; lastVoteToTvMs: number }[] }
  const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = []
  async function device(client: LiveClient, role: 'player' | 'display' | 'admin', path: string) {
    const context = await browser.newContext({ baseURL, viewport: role === 'player' ? { width: 390, height: 844 } : { width: 1280, height: 720 } })
    contexts.push(context)
    await seedBrowser(context, baseURL!, client, role, room.id)
    const page = await context.newPage()
    page.on('request', (request) => { if (request.url().includes('piuiewafydqazztrvtgt.supabase.co/rest/v1/rpc/')) metrics.rpc++ })
    page.on('requestfailed', (request) => { if (request.url().includes('piuiewafydqazztrvtgt.supabase.co/rest/v1/rpc/')) metrics.failed++ })
    page.on('response', (response) => {
      if (!response.url().includes('piuiewafydqazztrvtgt.supabase.co/rest/v1/rpc/')) return
      if (response.status() === 429) metrics.http429++
      if (response.status() >= 500) metrics.http5xx++
    })
    page.on('websocket', (socket) => {
      if (!socket.url().includes('/realtime/v1/websocket')) return
      metrics.sockets++
      socket.on('close', () => metrics.closed++)
      socket.on('framesent', ({ payload }) => { if (String(payload).includes('"phx_join"')) metrics.subscriptions++ })
      socket.on('framereceived', ({ payload }) => { if (/"postgres_changes"\s*[,}]/.test(String(payload))) metrics.revisions++ })
    })
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    return { context, page }
  }

  try {
    const phones = []
    for (let index = 0; index < players.length; index += 4) {
      phones.push(...await Promise.all(players.slice(index, index + 4).map((player) => device(player, 'player', `/play?room=${room.lobby.roomCode}`))))
    }
    const [tv, operator] = await Promise.all([device(display, 'display', `/display?tournament=${room.id}`), device(admin, 'admin', '/admin')])
    await expect.poll(() => metrics.subscriptions, { timeout: 15_000 }).toBeGreaterThanOrEqual(16)
    await room.command('prepare', { module: 'minority' })
    await room.command('configure', { rounds: 5, rulesSeconds: 4, negotiationSeconds: 5, votingSeconds: 25, resultSeconds: 15,
      standingsSeconds: 8, closeWhenReady: true, reveal: 'after_game' })
    await room.command('begin_game')

    for (let number = 1; number <= 5; number++) {
      await phase(room, players[0], 'voting', number)
      await Promise.all(phones.map(({ page }) => expect(page.getByRole('button', { name: 'Zielona' })).toBeEnabled({ timeout: 15_000 })))
      await expect(tv.page.getByText('Rozmowy i głosowanie', { exact: true })).toBeVisible({ timeout: 15_000 })
      if (number === 1) {
        await expect(operator.page.getByText('Rozmowy i głosowanie', { exact: true })).toBeVisible({ timeout: 15_000 })
      }
      if (number === 2) {
        await phones[0].context.setOffline(true)
        await expect(phones[0].page.getByText('Utracono połączenie. Trwa ponowne łączenie.')).toBeVisible()
        await expect(phones[0].page.getByRole('button', { name: 'Zielona' })).toBeDisabled()
        const restoredAt = performance.now()
        await phones[0].context.setOffline(false)
        await expect(phones[0].page.getByRole('button', { name: 'Zielona' })).toBeEnabled({ timeout: 15_000 })
        metrics.restoredMs = Math.round(performance.now() - restoredAt)

        const slow = new Promise<number>((resolve, reject) => {
          void tv.page.route('**/rest/v1/rpc/game25_engine_snapshot', async (route) => {
            try {
              const start = performance.now()
              const response = await route.fetch({ maxRetries: 0 })
              await delay(3_200)
              await route.fulfill({ response })
              resolve(Math.round(performance.now() - start))
            } catch (error) { reject(error) }
          }, { times: 1 }).then(() => tv.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))).catch(reject)
        })
        metrics.delayedReadMs = await slow
        await expect(tv.page.getByText('Trwa synchronizacja przebiegu gry.')).toHaveCount(0, { timeout: 10_000 })
      }
      const pages = [...phones.map(({ page }) => page), tv.page, ...(number === 1 ? [operator.page] : [])]
      const readings = await Promise.all(pages.map(async (page) => clockSeconds(await page.getByRole('timer').innerText())))
      const spread = Math.max(...readings) - Math.min(...readings)
      expect(spread).toBeLessThanOrEqual(1)
      if (number === 1) await operator.page.close()

      await Promise.all(phones.map(({ page }, index) => page.getByRole('button', { name: index === 0 ? 'Zielona' : 'Czerwona' }).click()))
      const confirmations = await Promise.all(phones.map(async ({ page }) => {
        const vote = page.waitForResponse((response) => response.url().endsWith('/rpc/game25_minority_vote'))
        await page.getByRole('button', { name: 'Potwierdź głos' }).click()
        const response = await vote
        expect(await response.json()).toMatchObject({ ok: true })
        return performance.now()
      }))
      await expect(tv.page.getByText('Wyniki rundy', { exact: true })).toBeVisible({ timeout: 15_000 })
      const lastVoteToTvMs = Math.max(0, Math.round(performance.now() - Math.max(...confirmations)))
      metrics.rounds.push({ number, spread, lastVoteToTvMs })
      const revealed = await phase(room, players[0], 'revealed', number)
      expect(revealed.game.rounds.at(-1)).toMatchObject({ ballots: null, result: { validVotes: 14, winner: 'green', pointsPerWinner: 4 } })
    }

    const result = await phase(room, players[0], 'completed')
    expect(result.game.standings).toHaveLength(14)
    expect(result.game.standings?.[0]).toMatchObject({ name: 'Kontroler 1', score: 20 })
    await expect(tv.page.getByRole('heading', { name: 'Ranking generalny' })).toBeVisible({ timeout: 20_000 })
    await expect(phones[0].page.getByRole('heading', { name: 'Rozegrane konkurencje: 1' })).toBeVisible({ timeout: 20_000 })
    expect(metrics.revisions).toBeGreaterThan(0)
    expect(metrics.http429).toBe(0)
  } finally {
    await measurements(info, 'synchronizacja-14', metrics)
    await Promise.allSettled(contexts.map((context) => context.close()))
  }
})

test('game25-dev: 14 sesji, ochrona dostępu, zegary, utrata sieci i pięć rund Cron', async ({ browser, baseURL }, info) => {
  test.setTimeout(230_000)
  if (!baseURL) throw new Error('Brak adresu Playwright.')
  humans = await liveRoom(admin)
  bots = await liveRoom(admin)
  await bots.join(replacement, 'Gość z drugiego pokoju')
  const room = humans
  const anonymous = liveClient()
  for (const bot of room.lobby.participants.filter(({ isBot }) => isBot)) await room.adjust('remove', { participant: bot.id })
  await Promise.all(players.map((player, index) => room.join(player, `Gracz live ${index + 1}`)))
  expect((await room.snapshot()).participants.filter(({ presence, isBot }) => presence === 'active' && !isBot)).toHaveLength(14)
  await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
  const old = players[13]
  const copy = await rpc<{ recoveryCode: string }>(old, 'game25_player_recovery_code', room.target)
  expect(Boolean(copy.recoveryCode)).toBe(true)

  const [outside, oldUpdates] = await Promise.all([
    observeUpdates(replacement, room), observeUpdates(old, room),
  ])
  const operator = await browser.newContext({ baseURL })
  const phone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } })
  const tv = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 } })
  const phaseLagMs: { transition: string; milliseconds: number }[] = []
  const lossScenarios: { round: number; absentPlayers: number; validVotes: number }[] = []
  try {
    await Promise.all([seedBrowser(operator, baseURL, admin, 'admin', room.id), seedBrowser(phone, baseURL, players[0], 'player'),
      seedBrowser(tv, baseURL, display, 'display')])
    const adminPage = await operator.newPage()
    const playerPage = await phone.newPage()
    const tvPage = await tv.newPage()
    const signals = [adminPage, playerPage, tvPage].map(browserRealtime)
    await seedBrowser(operator, baseURL, players[0], 'player')
    const roomUrl = `/play?room=${room.lobby.roomCode}`
    const tvUrl = `/display?tournament=${room.id}`
    await operator.newPage().then(async (operatorPlayer) => {
      // One browser uses distinct stores for the operator and player roles.
      await operatorPlayer.goto(roomUrl)
      await expect(operatorPlayer.locator('tr.ranking-self').getByText('Gracz live 1', { exact:true })).toBeVisible()
      await operatorPlayer.close()
    })
    await Promise.all([adminPage.goto('/admin'), playerPage.goto(roomUrl), tvPage.goto(tvUrl)])
    const menu = adminPage.getByRole('region', { name: 'Menu konkurencji' })
    await expect(menu).toBeVisible()
    expect(await Promise.all([anonymous, replacement].map((client) => visibleUpdateRow(client, room)))).toEqual([0, 0])
    expect(await Promise.all([admin, players[0], players[1], display].map((client) => visibleUpdateRow(client, room)))).toEqual([1, 1, 1, 1])
    await Promise.all([anonymous, players[0], players[1], replacement, admin, display].map(assertPrivateTableDenied))
    for (const client of [players[0], players[1], replacement, display]) {
      const { data } = await client.rpc('game25_admin_diagnostics', room.target)
      expect(data?.error).toBe('forbidden')
    }
    expect((await replacement.rpc('game25_engine_snapshot', room.target)).data?.error).toBe('forbidden')
    expect((await anonymous.rpc('game25_engine_snapshot', room.target)).error?.code).toBe('42501')

    await room.change('start')
    await room.command('prepare', { module: 'minority' })
    await room.command('configure', { rounds: 5, reveal: 'after_game', rulesSeconds: 6, negotiationSeconds: 7,
      votingSeconds: 13, resultSeconds: 5, standingsSeconds: 9, closeWhenReady: false })
    await room.command('begin_game')
    await expect.poll(() => signals.every((count) => count() > 0), { timeout: 12_000 }).toBe(true)
    await phase(room, players[0], 'voting', 1)
    await Promise.all([adminPage.reload(), playerPage.reload(), tvPage.reload()])
    await Promise.all([adminPage, playerPage, tvPage].map((page) => expect(page.getByRole('timer')).toBeVisible()))
    const fresh = await room.engine(players[0])
    expect(fresh.game?.phase).toBe('voting')
    const clock = await timerAgreement([adminPage, playerPage, tvPage], fresh)
    await adminPage.close()

    const participants = [...players]
    let lastSecond: number | undefined
    for (let number = 1; number <= 5; number++) {
      const voting = await phase(room, participants[0], 'voting', number)
      const args = ballot(room, voting.state)
      const deadline = Date.parse(voting.game.timerEnd ?? '')
      const count = [14, 13, 11, 5, 0][number - 1]
      expect(voting.game.rounds).toHaveLength(number - 1)
      expect(voting.game.rounds.every(({ ballots }) => ballots === null)).toBe(true)
      expect(voting.state.ranking.every(({ units }) => units === 0)).toBe(true)

      if (number === 5) {
        await Promise.all([phone.setOffline(true), tv.setOffline(true), operator.setOffline(true)])
        await expect(playerPage.getByText('Utracono połączenie. Trwa ponowne łączenie.')).toBeVisible()
        // All 14 actors stop requests. TV is offline, and the admin tab is closed.
        await delay(Math.max(0, deadline - Date.parse(voting.state.serverNow)) + 1_000)
        await Promise.all([phone.setOffline(false), tv.setOffline(false), operator.setOffline(false)])
      } else {
        const votingClients = participants.slice(0, number === 4 ? count - 1 : count)
        if (number === 2) {
          let stored = false
          await playerPage.route('**/rest/v1/rpc/game25_minority_vote', async (route) => {
            const response = await route.fetch({ maxRetries: 0 })
            stored = response.ok() && (await response.json()).ok === true
            await route.abort('connectionreset')
          }, { times: 1 })
          await playerPage.getByRole('button', { name: 'Zielona' }).click()
          await playerPage.getByRole('button', { name: 'Potwierdź głos' }).click()
          await expect(playerPage.getByText(/Głos zapisany/)).toBeVisible()
          expect(stored).toBe(true)
        }
        await Promise.all(votingClients.map((client, index) =>
          number === 2 && index === 0 ? undefined : rpc(client, 'game25_minority_vote', { ...args, p_color: index === 0 ? 'green' : 'red' })))

        if (number === 1) {
          const revisions = await admin.from('game25_updates').select('revision').eq('tournament_id', room.id).single()
          expect(revisions.error).toBeNull()
          await expect.poll(() => oldUpdates.revisions.includes(Number(revisions.data?.revision))).toBe(true)
          expect([...oldUpdates.payloadKeys].sort()).toEqual(['revision', 'tournament_id'])
          expect(outside.revisions).toEqual([])
          expect((await room.engine(players[1])).game?.yourVoted).toBe(true)
          expect((await room.engine(admin)).game?.yourVoted).toBe(false)
          expect((await room.engine(display)).game?.yourVoted).toBe(false)
          expect((await display.rpc('game25_minority_vote', { ...args, p_color: 'green' })).data?.error).toBe('forbidden')
        }
        if (number === 2) await Promise.all(Array.from({ length: 3 }, () =>
          rpc(players[0], 'game25_minority_vote', { ...args, p_color: 'green' })))
        if (number === 4) {
          const sample = await room.engine(participants[0])
          const estimate = Date.parse(sample.serverNow)
          const sentAt = performance.now()
          await delay(Math.max(0, deadline - estimate - 650))
          lastSecond = deadline - estimate - (performance.now() - sentAt)
          expect(lastSecond).toBeGreaterThan(0)
          expect(lastSecond).toBeLessThan(1_000)
          await rpc(participants[count - 1], 'game25_minority_vote', { ...args, p_color: 'red' })
        }
      }

      if (count < 14) {
        const sample = await room.engine(participants[0])
        await delay(Math.max(0, deadline - Date.parse(sample.serverNow)) + 600)
        const waiting = await room.engine(participants[0])
        expect(waiting.game).toMatchObject({ phase: 'voting', paused: false, round: { submitted: count } })
        await Promise.all(participants.slice(count).map((client, offset) =>
          rpc(client, 'game25_minority_vote', { ...args, p_color: count + offset === 0 ? 'green' : 'red' })))
      }
      const published = await phase(room, participants[0], 'revealed', number)
      const result = published.game.rounds.at(-1)
      expect(result?.result).toMatchObject({ validVotes: 14, winner: 'green',
        counts: { green: 1, red: 13, blue: 0 }, pointsPerWinner: 4 })
      expect(result?.ballots).toBeNull()
      phaseLagMs.push({ transition: `r${number}: głosowanie → wyniki`,
        milliseconds: Date.parse(published.game.timerEnd ?? '') - 5_000 - deadline })
      lossScenarios.push({ round: number, absentPlayers: 14 - count, validVotes: 14 })

      if (number === 1) {
        await outside.close()
        await rpc(replacement, 'game25_player_submit', { p_room: room.lobby.roomCode, p_request: randomUUID(),
          p_action: 'recover', p_value: copy.recoveryCode })
        participants[13] = replacement
        expect((await old.rpc('game25_engine_snapshot', room.target)).data?.error).toBe('forbidden')
        expect((await old.rpc('game25_player_recovery_code', room.target)).data?.error).toBe('session_revoked')
        expect((await old.rpc('game25_minority_vote', { ...args, p_color: 'red' })).data?.error).toBe('forbidden')
        expect(await visibleUpdateRow(old, room)).toBe(0)
        expect(await visibleUpdateRow(replacement, room)).toBe(1)
      }
      if (count < 14) {
        const late = await participants[13].rpc('game25_minority_vote', { ...args, p_color: 'blue' })
        expect(late.data?.ok).toBe(true)
      }
    }

    const completed = await phase(room, players[0], 'completed')
    expect(completed.game.standings).toHaveLength(14)
    expect(completed.game.standings?.[0]).toMatchObject({ name: 'Gracz live 1', score: 20, units: 3603600 })
    expect(completed.game.standings?.slice(1).every(({ place, units, score }) => place === 2 && units === 1663200 && score === 0)).toBe(true)
    expect(completed.game.rounds.every(({ ballots }) => ballots === null)).toBe(true)
    expect(completed.state.completedModules).toEqual(['minority'])
    await expect.poll(async () => (await room.engine(players[0])).game, { timeout: 19_000 }).toBeNull()
    expect((await room.engine(players[0])).ranking).toEqual(completed.state.ranking)
    const finalRevision = await admin.from('game25_updates').select('revision').eq('tournament_id', room.id).single()
    expect(oldUpdates.revisions).not.toContain(Number(finalRevision.data?.revision))
    await expect(playerPage.getByRole('heading', { name: 'Rozegrane konkurencje: 1' })).toBeVisible()
    await expect(tvPage.getByRole('heading', { name: 'Ranking generalny' })).toBeVisible()
    await measurements(info, 'pomiary-faz', { phaseLagMs, clock, lastSecond, lossScenarios })
  } finally {
    await Promise.allSettled([operator.close(), phone.close(), tv.close(), outside.close(), oldUpdates.close()])
  }
})

test('game25-dev: pięć automatycznych rund 1 + 13, ranking i powrót do lobby', async ({ browser, baseURL }) => {
  test.setTimeout(135_000)
  if (!baseURL) throw new Error('Brak adresu Playwright.')
  if (!bots) {
    bots = await liveRoom(admin)
    await bots.join(replacement, 'Gość z drugiego pokoju')
  }
  const room = bots
  await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
  const playerContext = await browser.newContext({ baseURL })
  const displayContext = await browser.newContext({ baseURL })
  try {
    await Promise.all([seedBrowser(playerContext, baseURL, replacement, 'player'), seedBrowser(displayContext, baseURL, display, 'display')])
    await room.adjust('scenario', { mode: 'counts', red: 13, blue: 0, green: 0 })
    await room.change('start')
    await room.command('prepare', { module: 'minority' })
    await room.command('configure', { rounds: 5, rulesSeconds: 2, negotiationSeconds: 3, votingSeconds: 15,
      resultSeconds: 4, standingsSeconds: 8, closeWhenReady: true, reveal: 'after_game' })
    const playerPage = await playerContext.newPage()
    const tvPage = await displayContext.newPage()
    await Promise.all([playerPage.goto(`/play?room=${room.lobby.roomCode}`), tvPage.goto(`/display?tournament=${room.id}`)])
    await room.command('begin_game')
    for (let round = 1; round <= 5; round++) {
      const voting = await phase(room, replacement, 'voting', round)
      await playerPage.getByRole('button', { name: 'Zielona' }).click()
      await playerPage.getByRole('button', { name: 'Potwierdź głos' }).click()
      const revealed = await phase(room, replacement, 'revealed', round)
      expect(revealed.game.round?.id).toBe(voting.game.round?.id)
      expect(revealed.game.rounds.at(-1)).toMatchObject({
        ballots: null, result: { validVotes: 14, counts: { red: 13, green: 1, blue: 0 }, winner: 'green', pointsPerWinner: 4 },
      })
    }
    const completed = await phase(room, replacement, 'completed')
    expect(completed.game.standings?.[0]).toMatchObject({ name: 'Gość z drugiego pokoju', score: 20, units: 3603600 })
    expect(completed.game.standings).toHaveLength(14)
    expect(completed.game.standings?.slice(1).every(({ place, units, score }) => place === 2 && units === 1663200 && score === 0)).toBe(true)
    await expect(tvPage.getByRole('heading', { name: 'Ranking generalny' })).toBeVisible({ timeout: 18_000 })
    await expect(playerPage.getByRole('heading', { name: 'Rozegrane konkurencje: 1' })).toBeVisible()
    expect((await room.engine(replacement)).ranking).toEqual(completed.state.ranking)
  } finally {
    await Promise.all([playerContext.close(), displayContext.close()])
  }
})

test('game25-dev: etap 9 · domyślne czasy i prezentacja nagrody Targu na TV', async ({ browser, baseURL }, info) => {
  test.setTimeout(110_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu testowego.')
  const room = await liveRoom(admin)
  const tvContext = await browser.newContext({ baseURL, viewport: { width:1280, height:720 } })
  const player = players[0]
  try {
    await room.join(player, 'Tester dźwięku')
    await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
    await seedBrowser(tvContext, baseURL, display, 'display')
    await installAudioProbe(tvContext)
    const tv = await tvContext.newPage()
    await tv.goto(`/display?tournament=${room.id}`)
    await room.change('start')
    const expected = {
      minority: { rulesSeconds:20, votingSeconds:180, resultSeconds:15, standingsSeconds:30 },
      dictator: { rulesSeconds:30, roleSeconds:30, negotiationSeconds:240, votingSeconds:60, discardSeconds:45,
        enactSeconds:45, resultSeconds:10, lawSeconds:15, finalTalkSeconds:240, finalVoteSeconds:60 },
      race: { rounds:6, rulesSeconds:30, votingSeconds:180, resultSeconds:8 },
      mutiny: { rulesSeconds:30, expeditionSeconds:30, recruitSeconds:180, crewsSeconds:10, mutinySeconds:120, resultSeconds:20 },
    }
    for (const [module, config] of Object.entries(expected)) {
      await room.command('prepare', { module })
      expect((await room.engine()).game?.config).toMatchObject(config)
      await room.command('cancel', { reason:'Zweryfikowano katalog czasów etapu 9' })
    }
    await room.command('prepare', { module:'market' })
    const config = (await room.engine()).game!.config
    expect(config).toMatchObject({ rulesSeconds:20, negotiationSeconds:300, votingSeconds:60, resultSeconds:25,
      summarySeconds:60, standingsSeconds:60, rewardSeconds:60, awardSeconds:15 })
    await room.command('configure', { ...config, rounds:1, rulesSeconds:3, negotiationSeconds:4, votingSeconds:10,
      resultSeconds:4, summarySeconds:4, rewardSeconds:12, standingsSeconds:5, botMode:'high' })
    await tv.getByRole('button', { name:'Dźwięk TV' }).click()
    await tv.getByRole('button', { name:'Włącz dźwięk' }).click()
    await tv.keyboard.press('Escape')
    await room.command('begin_game')
    const voting = await phase(room, player, 'voting', 1)
    const { fruits } = voting.game.market!.own!
    const decide = (round: string | null, kind: string, options: MarketOptions) =>
      rpc(player, 'game25_market_decide', { ...room.target, p_game:voting.game.id, p_round:round, p_action:kind, p_options:options })
    await decide(voting.game.round!.id, 'prices', { prices:Object.fromEntries(fruits.map((fruit) => [fruit,49])), secret:null })
    await phase(room, player, 'revealed')
    const reward = await phase(room, player, 'reward')
    const recipient = reward.game.market!.positions!.at(-1)!
    await decide(null, 'reward', { recipient:recipient.id })
    const done = await phase(room, display, 'completed')
    expect(done.game.timerRemainingMs).toBe(20_000)
    const award = tv.getByRole('region', { name:'Nagroda zwycięzcy' })
    await expect(award.getByText(recipient.name, { exact:true })).toBeVisible()
    const awardClock = clockSeconds(await tv.getByRole('timer').innerText())
    expect(awardClock).toBeGreaterThanOrEqual(11)
    expect(awardClock).toBeLessThanOrEqual(15)
    await expect.poll(() => effectPeak(tv, 'marketAward')).toBeGreaterThan(.10)
    const audio = (await readAudio(tv)).playbacks
    expect(audio.filter(({ asset }) => asset === 'marketAward')).toHaveLength(1)
    expect(audio.filter(({ asset }) => asset === 'music-market')).toHaveLength(1)
    await expect(tv.locator('[data-awarded=true]')).toBeVisible({ timeout:18_000 })
    await expect.poll(async () => (await room.engine()).game, { timeout:12_000 }).toBeNull()
    expect((await room.engine()).ranking.find(({ id }) => id === recipient.id)?.units).toBe(3_603_600)
    await measurements(info, 'etap-9', { config, awardSeconds:15, secondsAtFirstRead:awardClock,
      awardPeak:await effectPeak(tv, 'marketAward'), awardPlaybacks:1 })
  } finally {
    await tvContext.close()
    await room.finish()
  }
})

test('game25-dev: etap 8.1 · wspólna faza Mniejszości i trwały finał', async ({ browser, baseURL }, info) => {
  test.setTimeout(85_000)
  if (!baseURL) throw new Error('Brak lokalnego adresu testowego.')
  const room = await liveRoom(admin)
  const player = players[0]
  const tvContext = await browser.newContext({ baseURL, viewport: { width:1280, height:720 } })
  const observations: { round: number; beforeDeadlineMs: number; responseMs: number; revealedAfterRequestMs: number }[] = []
  try {
    await room.join(player, 'Tester oprawy')
    await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
    await seedBrowser(tvContext, baseURL, display, 'display')
    const tv = await tvContext.newPage()
    await tv.goto(`/display?tournament=${room.id}`)
    await room.change('start')
    await room.command('prepare', { module: 'market' })
    expect((await room.engine()).game?.config).toMatchObject({ negotiationSeconds: 300, resultSeconds: 25 })
    await room.command('cancel', { reason: 'Sprawdzono czasy domyślne Targu' })
    await room.adjust('scenario', { mode: 'counts', red: 13, blue: 0, green: 0 })
    await room.command('prepare', { module: 'minority' })
    expect((await room.engine()).game).toMatchObject({ rulesVersion: 2, config: { rounds: 5, votingSeconds: 180 } })
    await room.command('configure', { ...(await room.engine()).game!.config,
      rounds: 2, rulesSeconds: 3, votingSeconds: 14, resultSeconds: 4, standingsSeconds: 5 })
    await room.command('begin_game')
    for (const round of [1, 2]) {
      const { state, game } = await phase(room, player, 'voting', round)
      const deadline = Date.parse(game.timerEnd!)
      expect(deadline - Date.parse(state.serverNow)).toBeGreaterThan(10_000)
      await expect.poll(async () => (await room.engine(player)).game?.round?.submitted, { timeout:10_000 }).toBe(13)
      if (round === 2) {
        await expect(tv.getByRole('timer')).toHaveText('00:00', { timeout:18_000 })
        expect((await room.engine(player)).game).toMatchObject({ phase: 'voting', paused: false, round: { submitted: 13 } })
      }
      const before = await room.engine(player)
      const args = { ...ballot(room, before), p_color: 'green' }
      const started = performance.now()
      await rpc(player, 'game25_minority_vote', args)
      const responseMs = Math.round(performance.now() - started)
      const revealed = await room.engine(player)
      expect(revealed.game).toMatchObject({ phase: 'revealed', round: { number: round }, rounds: expect.any(Array) })
      expect(revealed.game?.rounds.at(-1)).toMatchObject({ ballots: null, result: { validVotes: 14, winner: 'green', pointsPerWinner: 4 } })
      const beforeDeadlineMs = deadline - Date.parse(before.serverNow)
      expect(round === 1 ? beforeDeadlineMs : -beforeDeadlineMs).toBeGreaterThan(0)
      observations.push({ round, beforeDeadlineMs, responseMs, revealedAfterRequestMs: Math.round(performance.now() - started) })
      await rpc(player, 'game25_minority_vote', args)
      expect((await player.rpc('game25_minority_vote', { ...args, p_color: 'red' })).data?.ok).toBe(true)
    }
    await phase(room, player, 'completed')
    await expect.poll(async () => (await room.engine()).game, { timeout:12_000 }).toBeNull()
    await room.change('finish')
    await expect(tv.getByRole('heading', { name: 'Wielki finał GAME25' })).toBeVisible()
    expect((await display.rpc('game25_finale_skip', room.target)).data?.error).toBe('forbidden')
    await rpc(admin, 'game25_finale_skip', room.target)
    await tv.reload()
    await expect(tv.getByRole('region', { name:'Miejsce 1' })).toContainText('Tester oprawy')
    expect((await room.engine()).ranking[0].units).toBe(3_603_600)
    await measurements(info, 'etap-8-1', observations)
  } finally {
    await tvContext.close()
    await room.finish()
  }
})

test('game25-dev: upływ heartbeat dla części i całej grupy, potem odzyskanie obecności', async ({ browserName }, info) => {
  test.setTimeout(135_000)
  expect(browserName).toBe('chromium')
  const room = humans
  const current = [...players.slice(0, 13), replacement]
  const diagnostics = () => rpc<AutomationDiagnostics>(admin, 'game25_admin_diagnostics', room.target)
  const samples = []
  await Promise.all(current.map((client) => room.touch(client)))
  expect(await diagnostics()).toMatchObject({ connected: 14, disconnected: 0 })
  const started = performance.now()
  // Stagger the last successful heartbeat to expose 1, several, majority and all.
  for (const activeCount of [13, 11, 5]) {
    await delay(13_000)
    await Promise.all(current.slice(0, activeCount).map((client) => room.touch(client)))
  }
  for (const expected of [1, 3, 9, 14]) {
    await expect.poll(async () => (await diagnostics()).disconnected, { timeout: 77_000, intervals: [1_000] }).toBe(expected)
    samples.push({ disconnected: expected, elapsedSeconds: Math.round((performance.now() - started) / 1000) })
  }
  const participant = await rpc<PlayerLobbySnapshot>(replacement, 'game25_player_snapshot', { p_room: room.lobby.roomCode, p_touch: false })
  expect(participant.participant.name).toBe('Gracz live 14')
  await Promise.all(current.map((client) => room.touch(client)))
  expect(await diagnostics()).toMatchObject({ connected: 14, disconnected: 0 })
  await measurements(info, 'heartbeat', samples)
})

test('game25-dev: Realtime wysyła rewizję uprawnionemu ekranowi i pomija gościa bez logowania', async () => {
  const room = await liveRoom(admin)
  const anonymous = liveClient()
  await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
  const [untrusted, screen] = await Promise.all([observeUpdates(anonymous, room, true), observeUpdates(display, room)])
  try {
    await room.change('start')
    await expect.poll(() => screen.revisions.length).toBeGreaterThan(0)
    expect([...screen.payloadKeys].sort()).toEqual(['revision', 'tournament_id'])
    expect(untrusted.revisions).toEqual([])
    expect(await visibleUpdateRow(anonymous, room)).toBe(0)
  } finally {
    await Promise.allSettled([untrusted.close(), screen.close()])
    await room.finish()
  }
})

test('game25-dev: 14 równoległych kanałów Realtime i tajność po rundzie', async ({ browserName }, info) => {
  test.setTimeout(95_000)
  expect(browserName).toBe('chromium')
  const room = await liveRoom(admin)
  type Observer = Awaited<ReturnType<typeof observeUpdates>>
  const observers: { client: LiveClient; observer: Observer; connected: boolean }[] = []
  let tvControl: Observer | undefined
  const samples = []

  async function publishRevision() {
    // Use one isolated room update so this measures channel delivery rather than a rate limit.
    await room.adjust('scenario', { mode: 'random' })
    const { data, error } = await admin.from('game25_updates').select('revision').eq('tournament_id', room.id).single()
    if (error || !Number.isSafeInteger(Number(data?.revision))) throw new Error('Brakuje opublikowanej rewizji.')
    return Number(data?.revision)
  }

  try {
    for (const bot of room.lobby.participants.filter(({ isBot }) => isBot)) await room.adjust('remove', { participant: bot.id })
    await Promise.all(players.map((client, index) => room.join(client, `Kontrola Realtime ${index + 1}`)))
    await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
    const control = await observeUpdates(display, room)
    tvControl = control
    await Promise.all(players.map(async (client) => {
      observers.push({ client, observer: await observeUpdates(client, room), connected: true })
    }))

    for (const disconnected of [0, 1, 3, 9, 14]) {
      await Promise.all(observers.slice(0, disconnected).filter(({ connected }) => connected).map(async (entry) => {
        await entry.observer.close()
        await entry.client.realtime.disconnect()
        entry.connected = false
      }))
      const revision = await publishRevision()
      await expect.poll(() => control.revisions.includes(revision)).toBe(true)
      const recipients = () => observers.filter(({ observer }) => observer.revisions.includes(revision)).length
      await expect.poll(recipients).toBe(14 - disconnected)
      expect(observers.filter(({ connected, observer }) => !connected && observer.revisions.includes(revision))).toHaveLength(0)
      samples.push({ disconnected, recipients: recipients() })
    }

    await Promise.all(observers.map(async (entry) => {
      entry.observer = await observeUpdates(entry.client, room)
      entry.connected = true
    }))
    const recovered = await Promise.all(players.map((client) =>
      client.from('game25_updates').select('revision').eq('tournament_id', room.id).single()))
    expect(recovered.every(({ data, error }) => !error && data?.revision === recovered[0].data?.revision)).toBe(true)
    const revision = await publishRevision()
    await expect.poll(() => observers.filter(({ observer }) => observer.revisions.includes(revision)).length).toBe(14)

    await room.change('start')
    await room.command('prepare', { module: 'minority' })
    await room.command('configure', { rounds: 1, reveal: 'each_round', rulesSeconds: 2, negotiationSeconds: 3,
      votingSeconds: 12, resultSeconds: 6, standingsSeconds: 5, closeWhenReady: false })
    await room.command('begin_game')
    const voting = await phase(room, players[0], 'voting', 1)
    await rpc(players[0], 'game25_minority_vote', { ...ballot(room, voting.state), p_color: 'green' })
    const recipients = [players[1], display, admin]
    const before = await Promise.all(recipients.map((client) => room.engine(client)))
    expect(before.every(({ game }) => game?.phase === 'voting' && game.rounds.length === 0)).toBe(true)
    await Promise.all(players.slice(1).map((client) => rpc(client, 'game25_minority_vote', { ...ballot(room, voting.state), p_color: 'red' })))
    const revealed = await Promise.all(recipients.map((client) => phase(room, client, 'revealed', 1)))
    expect(revealed.every(({ game }) => game.rounds[0]?.ballots === null)).toBe(true)
    expect(revealed.every(({ state }) => state.ranking.every(({ units }) => units === 0))).toBe(true)
    await measurements(info, 'realtime-grupa', { samples, recipientsAfterReconnect: 14 })
  } finally {
    await Promise.allSettled([tvControl?.close(), ...observers.map(({ observer }) => observer.close())])
    await room.finish()
  }
})

async function minorityBeforeOrAfterMarket(room: LiveRoom, clients: LiveClient[], useBots: boolean) {
  if (useBots) await room.adjust('scenario', { mode: 'counts', red: 13, blue: 0, green: 0 })
  await room.command('prepare', { module: 'minority' })
  await room.command('configure', { rounds: 1, rulesSeconds: 2, negotiationSeconds: 3, votingSeconds: 10,
    resultSeconds: 3, standingsSeconds: 4, reveal: 'after_game' })
  await room.command('begin_game')
  const { state } = await phase(room, clients[0], 'voting', 1)
  await Promise.all(clients.map((client, index) => rpc(client, 'game25_minority_vote', {
    ...ballot(room, state), p_color: index === 0 ? 'green' : 'red',
  })))
  const settled = await phase(room, clients[0], 'completed')
  expect(settled.game.standings).toHaveLength(14)
  expect(settled.game.rounds[0].result).toMatchObject({ validVotes: 14, winner: 'green', pointsPerWinner: 4 })
  await expect.poll(async () => (await room.engine(clients[0])).game, { timeout: 15_000 }).toBeNull()
  return settled.game.standings!
}

for (const useBots of [false, true]) {
  test(`game25-dev: Targ 5 rund, ${useBots ? '1 + 13 botów, potem Mniejszość' : '14 sesji po Mniejszości'}`, async ({ browser, baseURL }, info) => {
    test.setTimeout(useBots ? 235_000 : 410_000)
    if (!baseURL) throw new Error('Brak lokalnego adresu Playwright.')
    const room = await liveRoom(admin)
    marketRooms.push(room)
    const clients = useBots ? [players[0]] : players
    const label = 'Gracz Targu 1'
    const snapshots = []
    const phone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } })
    const tv = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 } })
    const operator = await browser.newContext({ baseURL })
    let restoredPhone: typeof phone | undefined

    try {
      if (!useBots) {
        for (const bot of room.lobby.participants.filter(({ isBot }) => isBot)) await room.adjust('remove', { participant: bot.id })
      }
      await Promise.all(clients.map((client, index) => room.join(client, `Gracz Targu ${index + 1}`)))
      await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
      await room.change('start')
      let minority = useBots ? undefined : await minorityBeforeOrAfterMarket(room, clients, useBots)
      const beforeMarket = (await room.engine()).ranking
      await room.command('prepare', { module: 'market' })
      await room.command('configure', {
        rounds: 5, rulesSeconds: 3, negotiationSeconds: 11, votingSeconds: 9, resultSeconds: 5,
        summarySeconds: 6, rewardSeconds: 4, standingsSeconds: 12, awardSeconds: 3, botMode: useBots ? 'high' : 'mixed',
      })
      await Promise.all([seedBrowser(phone, baseURL, clients[0], 'player'), seedBrowser(tv, baseURL, display, 'display'),
        seedBrowser(operator, baseURL, admin, 'admin', room.id)])
      const playerPage = await phone.newPage()
      const tvPage = await tv.newPage()
      const adminPage = await operator.newPage()
      playerPage.setDefaultTimeout(12_000)
      await Promise.all([playerPage.goto(`/play?room=${room.lobby.roomCode}`), tvPage.goto(`/display?tournament=${room.id}`), adminPage.goto('/admin')])
      await expect(adminPage.getByRole('button', { name: 'Rozpocznij Targ' })).toBeVisible()
      await adminPage.getByRole('button', { name: 'Rozpocznij Targ' }).click()
      await expect(adminPage.locator('.market-stage').getByRole('timer')).toBeVisible()
      await adminPage.close()

      const decide = (client: LiveClient, game: string, round: string | null, kind: string, options: MarketOptions) =>
        rpc(client, 'game25_market_decide', { ...room.target, p_game: game, p_round: round, p_action: kind, p_options: options })
      const checkScreen = async (width: number, height: number) => {
        await tvPage.setViewportSize({ width, height })
        expect(await tvPage.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
        expect(await tvPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      }

      for (let round = 1; round <= 5; round++) {
        const negotiating = await phase(room, clients[0], 'negotiation', round)
        expect(negotiating.game.market?.roster).toHaveLength(14)
        if (round === 1) {
          expect((await room.engine(display)).game?.market?.own).toBeNull()
          await expect(tvPage.locator('.market-grid .market-card')).toHaveCount(6)
          await checkScreen(1280, 720)
          await checkScreen(1920, 1080)
          const current = negotiating.game.market!.own!.fruits
          const to = FRUITS.find((fruit) => !current.includes(fruit))!
          let stored = false
          await playerPage.route('**/rest/v1/rpc/game25_market_decide', async (route) => {
            const response = await route.fetch({ maxRetries: 0 })
            stored = response.ok() && (await response.json()).ok === true
            await route.abort('connectionreset')
          }, { times: 1 })
          await playerPage.getByText('Użyj ZMIANY', { exact: true }).click()
          await playerPage.getByLabel('Opuszczasz rynek').selectOption(current[0])
          await playerPage.getByLabel('Wchodzisz na rynek').selectOption(to)
          playerPage.once('dialog', (dialog) => dialog.accept())
          await playerPage.getByRole('button', { name: 'Zatwierdź ZMIANĘ' }).click()
          await expect.poll(async () => (await room.engine(display)).game?.market?.changes.length).toBe(1)
          expect(stored).toBe(true)
          await expect(tvPage.getByText(/ZMIANA! Gracz Targu 1/)).toBeVisible()
          expect((await room.engine(clients[0])).game?.market?.own).toMatchObject({ ability: 'change', canChange: false })
        }

        const voting = await phase(room, clients[0], 'voting', round)
        const roundId = voting.game.round!.id
        const inputs = playerPage.getByRole('textbox', { name: /^Cena/ })
        const submitPrices = playerPage.getByRole('button', { name: 'Zatwierdź ceny' })
        await expect(inputs).toHaveCount(2)
        for (const input of await inputs.all()) await input.fill('4,90')
        if (round === 2 && !useBots) {
          await playerPage.route('**/rest/v1/rpc/game25_market_decide', (route) => route.abort('internetdisconnected'), { times: 1 })
          await submitPrices.click()
          await expect(submitPrices).toBeEnabled()
          expect((await room.engine(clients[0])).game?.yourVoted).toBe(false)
        }
        let acceptedWithoutResponse = false
        if (round === 2) await playerPage.route('**/rest/v1/rpc/game25_market_decide', async (route) => {
          const response = await route.fetch({ maxRetries: 0 })
          acceptedWithoutResponse = response.ok() && (await response.json()).ok === true
          await route.abort('connectionreset')
        }, { times: 1 })
        await submitPrices.click()
        await expect.poll(async () => (await room.engine(clients[0])).game?.yourVoted).toBe(true)
        if (round === 2) expect(acceptedWithoutResponse).toBe(true)

        if (!useBots) {
          const missing = round === 2 ? 1 : 0
          const otherClients = clients.slice(1)
          const own = (await room.engine(otherClients[0])).game?.market?.own
          if (!own) throw new Error('Brakuje prywatnego przydziału sprzedawcy.')
          const secret = FRUITS.find((fruit) => !own.fruits.includes(fruit))!
          const submit = async (client: LiveClient, index: number) => {
            const fruits = (await room.engine(client)).game?.market?.own?.fruits ?? []
            await decide(client, voting.game.id, roundId, 'prices', {
              prices: Object.fromEntries(fruits.map((fruit: Fruit) => [fruit, 50])),
              secret: round === 1 && index < 2 ? secret : null,
            })
          }
          await Promise.all(otherClients.slice(0, otherClients.length - missing).map(submit))
          if (missing) {
            const sample = await room.engine(clients[0])
            await delay(Math.max(0, Date.parse(voting.game.timerEnd!) - Date.parse(sample.serverNow)) + 600)
            expect((await room.engine(display)).game).toMatchObject({ phase: 'voting', paused: false, round: { submitted: 13 } })
            await expect(tvPage.getByRole('timer')).toHaveText('00:00')
            await delay(125_000)
            expect((await room.engine(display)).game).toMatchObject({ phase: 'voting', paused: false, round: { submitted: 13 } })
            await submit(otherClients.at(-1)!, otherClients.length - 1)
          }
        }

        const revealed = await phase(room, clients[0], 'revealed', round)
        const results = revealed.game.market?.rounds.at(-1)?.markets
        expect(results).toHaveLength(6)
        if (round === 1 && !useBots) {
          expect(results?.filter(({ secret }) => secret)).toHaveLength(1)
          expect(Object.keys(results!.find(({ secret }) => secret)!).sort()).toEqual(['fruit', 'secret'])
          expect(revealed.game.market?.positions).toBeNull()
          const privateRead = await clients[0].schema('game25_private').from('market_offers').select('price').limit(1)
          expect(privateRead.error).toBeTruthy()
        }
        if (round === 1) {
          if (useBots) {
            expect(results?.flatMap(({ offers }) => offers ?? [])).toHaveLength(28)
          }
          await expect(tvPage.locator('.market-offers').first()).toBeVisible()
          await checkScreen(1920, 1080)
          await checkScreen(1280, 720)
        }
        snapshots.push({ round, hiddenMarkets: results?.filter(({ secret }) => secret).length ?? 0 })
      }
      const reward = await phase(room, clients[0], 'reward')
      expect(reward.game.market?.positions?.[0]).toMatchObject({ name: label, place: 1, units: null })
      expect(reward.state.ranking).toEqual(beforeMarket)
      const last = reward.game.market!.positions!.at(-1)!
      const sample = await room.engine(clients[0])
      if (!useBots) await phone.setOffline(true)
      await delay(Math.max(0, Date.parse(reward.game.timerEnd!) - Date.parse(sample.serverNow)) + 600)
      expect((await room.engine(display)).game).toMatchObject({ phase: 'reward', paused: false })
      let winnerPage = playerPage
      let winnerClient = clients[0]
      if (!useBots) {
        const { recoveryCode } = await rpc<{ recoveryCode: string }>(winnerClient, 'game25_player_recovery_code', room.target)
        await rpc(replacement, 'game25_player_submit', { p_room: room.lobby.roomCode, p_request: randomUUID(),
          p_action: 'recover', p_value: recoveryCode })
        expect((await winnerClient.rpc('game25_engine_snapshot', room.target)).data?.error).toBe('forbidden')
        winnerClient = replacement
        restoredPhone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } })
        await seedBrowser(restoredPhone, baseURL, winnerClient, 'player')
        winnerPage = await restoredPhone.newPage()
        winnerPage.setDefaultTimeout(12_000)
        await winnerPage.goto(`/play?room=${room.lobby.roomCode}`)
      }
      const choice = winnerPage.getByRole('combobox', { name: 'Nagroda zwycięzcy', exact: true })
      await choice.selectOption(last.id)
      await winnerPage.getByRole('button', { name: 'Zatwierdź nagrodę' }).click()
      const done = await phase(room, winnerClient, 'completed')
      expect(done.game.market?.rewardRecipient).toBe(last.id)
      expect(done.game.market?.positions?.at(-1)).toMatchObject({ place: last.place, score: last.score, units: 3603600 })
      const market = done.game.market!.positions!
      await expect(tvPage.getByText(/Nagroda zwycięzcy ·/)).toBeVisible()
      await expect(tvPage.locator('.tv-ranking-columns table')).toHaveCount(2, { timeout: 10_000 })
      await checkScreen(1280, 720)
      await checkScreen(1920, 1080)
      await expect.poll(async () => (await room.engine(winnerClient)).game, { timeout: 20_000 }).toBeNull()
      if (useBots) minority = await minorityBeforeOrAfterMarket(room, clients, useBots)
      const sum = new Map(minority!.map(({ id, units }) => [id, units]))
      const final = await room.engine(winnerClient)
      expect(final.completedModules.slice().sort()).toEqual(['market', 'minority'])
      expect(final.ranking).toHaveLength(14)
      expect(final.ranking.every(({ id, units }) => units === (sum.get(id) ?? 0) + (market.find((entry) => entry.id === id)?.units ?? 0))).toBe(true)
      await measurements(info, 'targ', { useBots, rounds: snapshots, winnerScore: market[0].score, awardPlace: last.place,
        awardStandard: last.standardUnits, awardFinal: market.at(-1)?.units, competitionCount: final.completedModules.length })
    } finally {
      await Promise.allSettled([phone.close(), tv.close(), operator.close(), restoredPhone?.close()])
      await room.finish()
    }
  })
}

test('game25-dev: Targ 4.1 ogranicza historię telefonu i ujawnia tylko SEKRETY', async () => {
  test.setTimeout(110_000)
  const room = await liveRoom(admin)
  marketRooms.push(room)
  const player = players[0]
  await room.join(player, 'Gracz TV')
  await rpc(display, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
  await room.change('start')
  await room.command('prepare', { module: 'market' })
  await room.command('configure', {
    rounds: 2, rulesSeconds: 2, negotiationSeconds: 5, votingSeconds: 8, resultSeconds: 6,
    summarySeconds: 5, rewardSeconds: 5, standingsSeconds: 5, awardSeconds: 3, botMode: 'high',
  })
  await room.command('begin_game')
  const decide = (game: string, round: string | null, kind: string, options: MarketOptions) =>
    rpc(player, 'game25_market_decide', { ...room.target, p_game: game, p_round: round, p_action: kind, p_options: options })

  for (const number of [1, 2]) {
    const negotiation = await phase(room, player, 'negotiation', number)
    expect(negotiation.game.market?.rounds).toEqual([])
    expect((await room.engine(display)).game?.market?.rounds).toHaveLength(number - 1)
    const voting = await phase(room, player, 'voting', number)
    expect(voting.game.market?.rounds).toEqual([])
    const { fruits } = voting.game.market!.own!
    const secret = number === 1 ? FRUITS.find((fruit) => !fruits.includes(fruit))! : null
    await decide(voting.game.id, voting.game.round!.id, 'prices', {
      prices: Object.fromEntries(fruits.map((fruit) => [fruit, 49])), secret,
    })
    const revealed = await phase(room, player, 'revealed', number)
    expect(revealed.game.market?.rounds.map((round) => round.number)).toEqual([number])
    const markets = revealed.game.market!.rounds[0].markets
    expect(markets).toHaveLength(6)
    if (secret) expect(markets.find(({ fruit }) => fruit === secret)).toEqual({ fruit: secret, secret: true })
  }

  const reward = await phase(room, player, 'reward')
  const markets = reward.game.market?.rounds.flatMap((round) => round.markets)
  expect(markets).toHaveLength(1)
  expect(markets?.[0]).toMatchObject({ secret: true, authors: [expect.any(String)], offers: expect.any(Array) })
  expect(reward.game.market?.changes).toEqual([])
  expect((await room.engine(display)).game?.market?.rounds).toHaveLength(2)
  await decide(reward.game.id, null, 'reward', { recipient: null })
  const completed = await phase(room, player, 'completed')
  expect(completed.game.market?.positions).toHaveLength(14)
  expect(completed.state.completedModules).toEqual(['market'])
  await room.finish()
})


for (const useBots of [false,true]) {
  test(`game25-dev: Dyktator 5.2 · ${useBots ? '1 gracz i 13 botów' : '14 sesji oraz trzy konkurencje'}`, async ({ browser, baseURL },info) => {
    test.setTimeout(510_000)
    if (!baseURL) throw new Error('Brak lokalnego adresu.')
    const room = await liveRoom(admin)
    marketRooms.push(room)
    const clients = useBots ? [players[0]] : [...players]
    if (!useBots) for (const bot of room.lobby.participants.filter(({isBot})=>isBot)) await room.adjust('remove',{participant:bot.id})
    await Promise.all(clients.map((client,index)=>room.join(client,`Gracz Dyktatora ${index+1}`)))
    await rpc(display,'game25_display_authorize',{...room.target,p_token:room.lobby.displayToken})
    await room.change('start')

    const ledger: {id:string; units:number}[][] = []
    if (!useBots) {
      ledger.push([...await minorityBeforeOrAfterMarket(room,clients,false)])
      await room.command('prepare',{module:'market'})
      await room.command('configure',{rounds:1,rulesSeconds:2,negotiationSeconds:3,votingSeconds:12,resultSeconds:3,
        summarySeconds:3,rewardSeconds:5,standingsSeconds:5,awardSeconds:3,botMode:'high'})
      await room.command('begin_game')
      const market = await phase(room,clients[0],'voting',1)
      await Promise.all(clients.map(async (client,index) => {
        const { fruits } = (await room.engine(client)).game!.market!.own!
        return rpc(client,'game25_market_decide',{...room.target,p_game:market.game.id,p_round:market.game.round!.id,
          p_action:'prices',p_options:{prices:Object.fromEntries(fruits.map(fruit=>[fruit,index===0 ? 49 : 50]))}})
      }))
      const reward = await phase(room,clients[0],'reward')
      await rpc(clients[0],'game25_market_decide',{...room.target,p_game:reward.game.id,p_round:null,p_action:'reward',p_options:{recipient:null}})
      const scored = await phase(room,clients[0],'completed')
      ledger.push(scored.game.market!.positions!.map(({id,units})=>({id,units:units!})))
      await expect.poll(async ()=>(await room.engine(clients[0])).game,{timeout:20_000}).toBeNull()
    }

    await room.command('prepare',{module:'dictator'})
    await room.command('configure',{detective:useBots ? 'role' : 'faction',dictScenario:'fascist',
      ...(useBots ? {forcedRole:'detective'} : {}),
      rulesSeconds:3,roleSeconds:4,negotiationSeconds:12,nominationSeconds:8,votingSeconds:10,discardSeconds:10,
      enactSeconds:10,resultSeconds:3,lawSeconds:3,finalTalkSeconds:4,finalVoteSeconds:10,winnerSeconds:3,
      identitySeconds:3,revealRolesSeconds:3,historySeconds:2,abilitiesSeconds:3,scoringSeconds:4,standingsSeconds:6})
    const operator = await browser.newContext({baseURL})
    try {
      await seedBrowser(operator,baseURL,admin,'admin',room.id)
      const page = await operator.newPage()
      await page.goto('/admin')
      await page.getByRole('button',{name:'Rozpocznij Dyktatora'}).click()
      await expect(page.getByRole('timer')).toBeVisible()
      await page.close()
    } finally { await operator.close() }

    const identifyMembers = new Map<string, LiveClient>()
    const identities = new Map<string, string>()
    const lobby = await room.snapshot()
    for (const [index,client] of clients.entries()) {
      identifyMembers.set(lobby.participants.find(({name})=>name===`Gracz Dyktatora ${index+1}`)!.id,client)
    }
    const roles = await phase(room,clients[0],'dict_roles')
    const gameId = roles.game.id
    expect(roles.game.rulesVersion).toBe(4)
    if (useBots) expect(roles.game.dictator?.own?.role).toBe('detective')
    await Promise.all([...identifyMembers].map(async ([participant,client]) => {
      const current = (await room.engine(client)).game!.dictator!
      identities.set(participant,current.own!.role)
      expect(current.roles).toBeNull()
    }))
    expect((await room.engine(display)).game?.dictator).toMatchObject({own:null,roles:null,history:null,abilities:null})
    const decide = (client:LiveClient, game:EngineSnapshot['game'],action:string,value:string,request=randomUUID()) =>
      rpc(client,'game25_dictator_decide',{...room.target,p_game:gameId,p_turn:game!.dictator!.turn,
        p_phase:game!.phase,p_action:action,p_value:value,p_request:request})
    const who = (id: string | null | undefined) => id ? identifyMembers.get(id) : undefined

    let privatelyTargeted: string | undefined
    if (!useBots) {
      const negotiation = await phase(room,clients[0],'negotiation',1)
      const policeId = [...identities].find(([id,role])=>role==='politician' && id!==negotiation.game.dictator!.leader)![0]
      const target = [...identities].find(([id,role])=>role==='maverick' && id!==policeId)![0]
      privatelyTargeted = target
      const publicBefore = await admin.from('game25_updates').select('revision').eq('tournament_id',room.id).single()
      const request = randomUUID()
      await decide(who(policeId)!,negotiation.game,'ability',target,request)
      await decide(who(policeId)!,negotiation.game,'ability',target,request)
      const publicAfter = await admin.from('game25_updates').select('revision').eq('tournament_id',room.id).single()
      expect(publicAfter.data?.revision).toBe(publicBefore.data?.revision)
      expect((await room.engine(display)).game!.dictator!.roster.find(({id})=>id===target)?.convicted).toBe(false)
    }

    let laws: NonNullable<EngineSnapshot['game']>['dictator']
    let attemptedNominationRace = false
    for (let number=1;number<=9;number++) {
      await expect.poll(async () => {
        const state = (await room.engine(clients[0])).game
        if (state?.round?.number!==number || !state.dictator) return false
        if (state.phase==='dict_vote') return true
        const leader = who(state.dictator.leader)
        if (!leader || !['negotiation','dict_nominate'].includes(state.phase)) return false
        const {candidates} = (await room.engine(leader)).game!.dictator!.own!
        const candidate = candidates.find((id)=>id!==privatelyTargeted)!
        try {
          if (!useBots && !attemptedNominationRace) {
            const request = randomUUID()
            const replies = await Promise.all([decide(leader,state,'nominate',candidate,request),decide(leader,state,'nominate',candidate,request)])
            expect(replies).toEqual([{ok:true},{ok:true}])
            attemptedNominationRace = true
            expect(state.phase).toBe('negotiation')
          } else await decide(leader,state,'nominate',candidate)
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes('nomination_rejected')) throw error
        }
        return false
      },{timeout:45_000,intervals:[300,500]}).toBe(true)
      const voting = await phase(room,clients[0],'dict_vote',number)
      expect(voting.game.round?.eligible).toBe(12)
      const {leader:leaderId,deputy:deputyId} = voting.game.dictator!
      let leader = who(leaderId)
      const eligible = [...identifyMembers].filter(([id])=>id!==leaderId && id!==deputyId)
      if (!useBots && number===1) {
        await Promise.all([who(leaderId),who(deputyId)].map((candidate)=>
          expect(decide(candidate!,voting.game,'vote','yes')).rejects.toThrow('not_eligible')))
      }
      await Promise.all(eligible.map(([,client],index)=>{
        const value = !useBots && number===1 && index>=6 ? 'no' : 'yes'
        const request = randomUUID()
        return !useBots && number===1 && index===0
          ? Promise.all([decide(client,voting.game,'vote',value,request),decide(client,voting.game,'vote',value,request)])
          : decide(client,voting.game,'vote',value,request)
      }))
      if (!useBots && number===1) {
        const result = await phase(room,clients[0],'dict_result',number)
        expect(result.game.dictator?.government).toEqual({yes:6,no:6,approved:true})
        expect(result.game.dictator?.publicHistory?.[0].attempts[0]).not.toHaveProperty('cards')
      }
      const discard = await phase(room,clients[0],'dict_discard',number)
      if (leader) {
        if (!useBots && number===1) {
          const {recoveryCode} = await rpc<{recoveryCode:string}>(leader,'game25_player_recovery_code',room.target)
          await rpc(replacement,'game25_player_submit',{p_room:room.lobby.roomCode,p_request:randomUUID(),p_action:'recover',p_value:recoveryCode})
          const old = await leader.rpc('game25_dictator_decide',{...room.target,p_game:gameId,p_turn:discard.game.dictator!.turn,
            p_phase:discard.game.phase,p_request:randomUUID(),p_action:'discard',p_value:'1'})
          expect(old.data?.error).toBe('forbidden')
          clients[clients.indexOf(leader)] = replacement
          identifyMembers.set(leaderId!,replacement)
          leader = replacement
        }
        const {hand} = (await room.engine(leader)).game!.dictator!.own!
        expect(hand).toHaveLength(3)
        await decide(leader,discard.game,'discard',String(hand[0].index))
      }
      const enact = await phase(room,clients[0],'dict_enact',number)
      const deputy = who(enact.game.dictator!.deputy)
      let expected: string | undefined
      if (deputy) {
        const {hand} = (await room.engine(deputy)).game!.dictator!.own!
        expect(hand).toHaveLength(2)
        const discarded = hand.find(({law})=>law==='democrat') ?? hand[0]
        expected = hand.find(({index})=>index!==discarded.index)!.law
        await expect(decide(deputy,enact.game,'enact',String(discarded.index))).rejects.toThrow('invalid_phase')
        await decide(deputy,enact.game,'discard_deputy',String(discarded.index))
      }
      const published = await phase(room,clients[0],'dict_law',number)
      laws = published.game.dictator
      expect(laws?.laws.at(-1)).toMatchObject({number,...(expected ? {law:expected} : {})})
      if (['democrat','fascist'].some((law)=>laws?.laws.filter((entry)=>entry.law===law).length===5)) break
    }
    if (laws?.laws.filter(({law})=>law==='fascist').length === 5) {
      const finalVote = await phase(room,clients[0],'dict_final_vote')
      expect(finalVote.game.round?.eligible).toBe(14)
      const dictatorId = [...identities].find(([,role])=>role==='dictator')?.[0]
      await Promise.all(clients.map((client)=>decide(client,finalVote.game,'identify',dictatorId ?? finalVote.game.dictator!.roster[0].id)))
    }
    const summary = await phase(room,clients[0],'dict_summary')
    expect(summary.game.timerEnd).toBeNull()
    expect(summary.game.dictator?.history).toHaveLength(laws!.laws.length)
    expect(summary.game.dictator?.roles).toHaveLength(14)
    const started = Date.now()
    if (useBots) {
      await expect.poll(async()=>{
        const state = (await room.engine(display)).game
        expect(state?.phase).toBe('dict_summary')
        expect(state?.timerEnd).toBeNull()
        expect(state?.dictator?.scores).toEqual(summary.game.dictator?.scores)
        return Date.now()-started
      },{timeout:140_000,intervals:[5_000]}).toBeGreaterThanOrEqual(125_000)
      const operator = await browser.newContext({baseURL})
      try {
        await seedBrowser(operator,baseURL,admin,'admin',room.id)
        const page = await operator.newPage()
        await page.goto('/admin')
        const finish = page.getByRole('button',{name:'Zakończ podsumowanie'})
        await expect(finish).toBeVisible()
        page.once('dialog',dialog=>dialog.accept())
        await finish.click()
        await expect.poll(async ()=>(await room.engine()).game?.phase).toBe('completed')
      } finally { await operator.close() }
    } else await room.command('finish_dictator_summary')
    const heldMs = Date.now()-started
    const last = await phase(room,clients[0],'completed',undefined,45_000)
    expect(last.game.dictator?.roles).toHaveLength(14)
    expect(last.game.dictator?.history).toHaveLength(laws!.laws.length)
    expect(last.game.dictator?.scores).toHaveLength(14)
    expect(last.game.dictator?.scores).toEqual(summary.game.dictator?.scores)
    if (!useBots) {
      expect(last.game.dictator?.winner).toBe('democrat')
      expect(last.game.dictator?.events.some(({kind})=>kind==='scandal')).toBe(true)
      expect(last.state.completedModules.slice().sort()).toEqual(['dictator','market','minority'])
    }
    ledger.push(last.game.dictator!.scores!)
    for (const entry of last.state.ranking) {
      expect(entry.units).toBe(ledger.reduce((sum,group)=>sum+(group.find(({id})=>id===entry.id)?.units??0),0))
    }
    await measurements(info,'dyktator',{useBots,heldMs,nominationRace:attemptedNominationRace,eligible:12,
      winner:last.game.dictator?.winner,rounds:last.game.dictator?.history?.length,
      events:last.game.dictator?.events.map(({kind})=>kind),completed:last.state.completedModules})
    await expect.poll(async ()=>(await room.engine(clients[0])).game,{timeout:20_000}).toBeNull()
  })
}


test('game25-dev: Dyktator rozlicza ataki i bonus Agenta przy domyślnym wariancie B',async ({ browserName },info)=>{
  test.setTimeout(245_000)
  const room = await liveRoom(admin)
  marketRooms.push(room)
  const player = players[0]
  await room.join(player,'Agent etapu 5.1')
  await rpc(display,'game25_display_authorize',{...room.target,p_token:room.lobby.displayToken})
  await room.change('start')
  await room.command('prepare',{module:'dictator'})
  expect((await room.engine()).game).toMatchObject({rulesVersion:4,config:{detective:'role'}})
  await room.command('configure',{
    dictScenario:'democrat',forcedRole:'agent',rulesSeconds:2,roleSeconds:3,negotiationSeconds:11,nominationSeconds:8,
    votingSeconds:8,discardSeconds:8,enactSeconds:8,resultSeconds:2,lawSeconds:2,winnerSeconds:2,identitySeconds:2,
    revealRolesSeconds:2,historySeconds:2,abilitiesSeconds:3,scoringSeconds:4,standingsSeconds:5,
  })
  expect((await room.engine()).game?.config.detective).toBe('role')
  await room.command('begin_game')
  const opened = await phase(room,player,'negotiation',1)
  expect(opened.game.dictator?.own).toMatchObject({role:'agent',faction:'neutral'})
  const gameId = opened.game.id
  const agentId = (await room.snapshot()).participants.find(({name})=>name==='Agent etapu 5.1')!.id
  const act = (current: NonNullable<EngineSnapshot['game']>,kind:string,value:string) =>
    rpc(player,'game25_dictator_decide',{...room.target,p_game:gameId,p_turn:current.dictator!.turn,
      p_phase:current.phase,p_request:randomUUID(),p_action:kind,p_value:value})
  const targets = opened.game.dictator!.roster.filter(({id})=>id!==agentId)
  const simultaneous = await Promise.allSettled(targets.slice(0,2).map(({id})=>act(opened.game,'ability',id)))
  expect(simultaneous.map(({status})=>status).sort()).toEqual(['fulfilled','rejected'])
  const denied = simultaneous.find((result)=>result.status==='rejected')
  expect(String(denied?.reason)).toContain('ability_used')
  const privateState = (await room.engine(player)).game!.dictator!
  expect(privateState.own?.actions).toHaveLength(1)
  expect(privateState.own?.actions.every(({result})=>result===null)).toBe(true)
  expect((await room.engine(display)).game?.dictator).toMatchObject({abilities:null,scores:null,own:null})

  let finished: EngineSnapshot | undefined
  await expect.poll(async ()=>{
    const state = await room.engine(player)
    const game = state.game
    if (!game?.dictator) return false
    const own = game.dictator.own
    if (game.phase === 'completed') {
      finished = state
      return true
    }
    if (game.phase === 'dict_summary') {
      await room.command('finish_dictator_summary')
      return false
    }
    if (game.phase === 'negotiation' && own?.abilityAvailable) {
      const target = targets.find(({id})=>!own.actions.some((move)=>move.target===id))
      if (target) { await act(game,'ability',target.id); return false }
    }
    if (!own?.canDecide) return false
    if (game.phase === 'negotiation' || game.phase === 'dict_nominate') {
      try { await act(game,'nominate',own.candidates[0]) }
      catch (error) {
        if (!(error instanceof Error) || !error.message.includes('nomination_rejected')) throw error
      }
    }
    if (game.phase === 'dict_vote') await act(game,'vote','yes')
    if (game.phase === 'dict_discard') await act(game,'discard',String((own.hand.find(({law})=>law==='fascist')??own.hand[0]).index))
    if (game.phase === 'dict_enact') await act(game,'discard_deputy',String((own.hand.find(({law})=>law==='fascist')??own.hand[0]).index))
    return false
  },{timeout:205_000,intervals:[350,500]}).toBe(true)

  const projected = finished!.game!.dictator!
  expect(projected.winner).toBe('democrat')
  const attacks = projected.abilities!.filter(({actor,kind})=>actor===agentId && kind==='agent')
  expect(attacks.length).toBeGreaterThan(1)
  expect(new Set(attacks.map(({round})=>round)).size).toBe(attacks.length)
  for (const attack of attacks) {
    const target = projected.roles!.find(({id})=>id===attack.target)!.role
    expect(attack.points).toBe(attack.blocked ? 0 : ['politician','fascist'].includes(target) ? 2 : -1)
  }
  const attacksTotal = attacks.reduce((total,row)=>total+row.points!,0)
  const standing = projected.scores!.find(({id})=>id===agentId)!
  expect(standing.score).toBe(attacksTotal+1)
  expect(finished!.ranking.find(({id})=>id===agentId)?.units).toBe(standing.units)
  expect(finished!.completedModules).toEqual(['dictator'])
  await measurements(info,'agent-5-1',{browserName,defaultDetective:'role',confirmedAttacks:attacks.length,attacksTotal,bonus:1,
    blocked:attacks.filter(({blocked})=>blocked).length,score:standing.score,place:standing.place,rankingUnits:standing.units})
  await room.finish()
})

test('game25-dev: etap 5.3 wybiera drugiego uczestnika jako pierwszego Lidera i skraca fazy testowe', async ({ browserName },info) => {
  const room = await liveRoom(admin)
  marketRooms.push(room)
  const [first, tester] = players
  await room.join(first,'Uczestnik próby 5.3')
  await room.join(tester,'Tester etapu 5.3')
  await rpc(display,'game25_display_authorize',{...room.target,p_token:room.lobby.displayToken})
  await room.change('start')
  const participant = (await room.snapshot()).participants.find(({name})=>name==='Tester etapu 5.3')!
  await room.command('prepare',{module:'dictator'})
  await expect(room.command('configure',{forcedRole:'detective'})).rejects.toThrow('dict_choose_tester')
  await room.command('configure',{testerId:participant.id,forcedRole:'detective',leaderPosition:1,negotiationSeconds:90})
  const publicConfig = (await room.engine(display)).game?.config
  expect(publicConfig).not.toHaveProperty('testerId')
  expect(publicConfig).not.toHaveProperty('leaderPosition')
  await room.command('begin_game')
  await room.command('skip_phase')
  expect((await phase(room,tester,'dict_roles')).game.dictator?.own?.role).toBe('detective')
  expect((await room.engine(first)).game?.dictator?.own?.role).not.toBe('detective')
  await room.command('skip_phase')
  expect((await phase(room,display,'negotiation')).game.dictator?.leader).toBe(participant.id)
  await room.command('skip_phase')
  expect((await phase(room,display,'dict_nominate')).game.dictator).toMatchObject({own:null,roles:null,abilities:null,deputy:null})
  await expect(room.command('skip_phase')).rejects.toThrow('invalid_phase')
  await expect(room.command('configure',{testerId:participant.id,forcedRole:'dictator'})).rejects.toThrow('config_locked')
  await measurements(info,'tester-5-3',{browserName,role:'detective',leaderPosition:1,humans:2,bots:13,timedSkips:3})
})

for (const bots of [false,true]) {
  test(`game25-dev: etap 6.1 · Środkowy Wyścig ${bots?'1 + 13 botów':'14 niezależnych sesji i dwa rozegrania Mniejszości'}`,async({browser,baseURL},info)=>{
    test.setTimeout(300_000)
    if (!baseURL) throw new Error('Brak lokalnego adresu.')
    const room=await liveRoom(admin)
    marketRooms.push(room)
    const clients=bots?[players[0]]:players
    if(!bots) for (const bot of room.lobby.participants.filter(({isBot})=>isBot)) await room.adjust('remove',{participant:bot.id})
    await Promise.all(clients.map((client,i)=>room.join(client,`Biegacz ${i+1}`)))
    await rpc(display,'game25_display_authorize',{...room.target,p_token:room.lobby.displayToken})
    await room.change('start')
    const previous=bots?[]:await minorityBeforeOrAfterMarket(room,clients,false)
    const [operator,phone,television]=await Promise.all([
      browser.newContext({baseURL}),browser.newContext({baseURL,viewport:{width:390,height:844}}),
      browser.newContext({baseURL,viewport:{width:1280,height:720}}),
    ])
    try {
      await room.command('prepare',{module:'race'})
      await room.command('configure',{rulesSeconds:8,votingSeconds:8,resultSeconds:3,positionsSeconds:3,
        victorySeconds:4,highlightsSeconds:4,standingsSeconds:5})
      await Promise.all([seedBrowser(operator,baseURL,admin,'admin',room.id),
        seedBrowser(phone,baseURL,clients[0],'player'),seedBrowser(television,baseURL,display,'display')])
      const [adminPage,playerPage,tv]=await Promise.all([operator.newPage(),phone.newPage(),television.newPage()])
      const readTvEvents=browserRealtime(tv)
      await Promise.all([adminPage.goto('/admin'),playerPage.goto(`/play?room=${room.lobby.roomCode}`),tv.goto(`/display?tournament=${room.id}`)])
      await adminPage.getByRole('button',{name:'Rozpocznij Środkowy Wyścig'}).click()
      await expect(adminPage.getByRole('region',{name:'Środkowy Wyścig'}).getByRole('timer')).toBeVisible()
      await adminPage.close()
      const opening=await phase(room,clients[0],'rules')
      expect(opening.game).toMatchObject({rulesVersion:2,configLocked:true,round:null,race:{history:null,highlights:null}})
      const id=opening.game.id
      const roster=opening.game.race!.roster
      const dictionary=new Map(roster.map(({name,id})=>[name,id]))
      const raceTargets=roster.map(({id})=>id)
      expect(roster).toHaveLength(14)
      expect(opening.game.race?.own?.ally).toBeTruthy()
      await expect(playerPage.getByText('Twój tajny sojusznik',{exact:false})).toBeVisible()
      await expect(playerPage.getByRole('group',{name:'Ruch własny'}).getByRole('button')).toHaveCount(3)
      expect((await room.engine(display)).game?.race?.roster.every(({ally})=>ally===null)).toBe(true)
      const move=(client:LiveClient,current:NonNullable<EngineSnapshot['game']>,card:number,direction:number,target:string,request=randomUUID())=>
        rpc(client,'game25_race_move',{...room.target,p_game:id,p_round:current.round!.id,p_request:request,p_card:card,p_direction:direction,p_target:target})
      const start=Date.now()
      for(let number=1;number<=6;number++) {
        const {game}=await phase(room,clients[0],'voting',number)
        if(number===1) {
          await Promise.all([playerPage.reload(),tv.reload()])
          await expect(playerPage.getByText('Twój tajny sojusznik',{exact:false})).toBeVisible()
          await expect(tv.getByRole('region',{name:'Tor wyścigu'})).toBeVisible()
          expect((await room.engine(display)).game?.race).toMatchObject({own:null,history:null,highlights:null})
          if (bots) {
            await expect(playerPage.getByRole('timer')).toHaveText('00:00',{timeout:13_000})
            expect((await room.engine(clients[0])).game).toMatchObject({phase:'voting',round:{eligible:14,submitted:13}})
          }
          await playerPage.getByRole('group',{name:'Ruch własny'}).getByRole('button',{name:'±1',exact:true}).click()
          await playerPage.getByRole('button',{name:'Do przodu'}).click()
          await playerPage.getByRole('button',{name:'Zatwierdź ruch'}).click()
          await expect(playerPage.getByText('Ruch zapisany',{exact:false})).toBeVisible()
        }
        await Promise.all(clients.map((client,index)=>{
          if(number===1 && index===0) return
          const actor=dictionary.get(`Biegacz ${index+1}`)!
          const target=number<=3?actor:raceTargets.find((id)=>id!==actor)!
          const request=randomUUID()
          const perform=()=>move(client,game,number,index%2?-1:1,target,request)
          return !index&&number===2?Promise.all([perform(),perform()]):perform()
        }))
        await phase(room,clients[0],'revealed',number)
      }
      const highlights=await phase(room,display,'race_highlights')
      expect(highlights.game.race?.highlights).toMatchObject({
        targeted:{value:expect.any(Number)}, steady:{value:expect.any(Number)}, twist:{value:expect.any(Number)},
      })
      const summary=await phase(room,display,'race_summary')
      expect(summary.game.timerEnd).toBeNull()
      expect(summary.game.race?.history).toHaveLength(84)
      expect(summary.game.race?.roster).toHaveLength(14)
      expect(new Set(summary.game.race?.roster.map(({ally})=>ally)).size).toBe(14)
      await playerPage.reload()
      await expect(playerPage.getByText('Historia ruchów',{exact:true})).toBeVisible()
      await expect(tv.getByRole('group',{name:'Widok podsumowania'})).toHaveCount(0)
      await expect(tv.getByRole('region',{name:'Co za wyścig!'}).locator('article')).toHaveCount(3)
      await expect(tv.getByRole('region',{name:'Klasyfikacja wyścigu'}).locator('li')).toHaveCount(14)
      expect(readTvEvents()).toBeGreaterThan(0)
      const resumed=await operator.newPage()
      await resumed.goto('/admin')
      resumed.once('dialog',dialog=>dialog.accept())
      await resumed.getByRole('button',{name:'Zakończ podsumowanie'}).click()
      const scored=await phase(room,display,'completed')
      const earned=scored.game.race!.roster
      for(const row of scored.state.ranking) expect(row.units)
        .toBe((previous.find(({id})=>id===row.id)?.units??0)+earned.find(({id})=>id===row.id)!.rankingUnits!)
      await expect.poll(async()=>(await room.engine()).game,{timeout:18_000}).toBeNull()
      const previousHistory=scored.state.history!
      if(!bots) {
        const replay=await minorityBeforeOrAfterMarket(room,clients,false)
        const settled=await room.engine()
        expect(settled.history?.map(({key,number})=>[key,number])).toEqual([['minority',1],['race',1],['minority',2]])
        expect(settled.history?.[0].id).toBe(previousHistory[0].id)
        for(const row of settled.ranking) expect(row.units).toBe((scored.state.ranking.find(({id})=>id===row.id)?.units??0)
          +(replay.find(({id})=>id===row.id)?.units??0))
      }
      await measurements(info,'srodkowy-wyscig',{bots,rounds:6,moves:summary.game.race?.history?.length,
        gameMilliseconds:Date.now()-start,tvRealtimeEvents:readTvEvents(),
        completed:(await room.engine()).history?.map(({key,number})=>({key,number}))})
    } finally { await Promise.all([operator,phone,television].map((context)=>context.close())) }
  })
}

for (const useBots of [true,false]) {
  test(`game25-dev: etap 7 · Bunt na Statku ${useBots?'1 + 13 botów':'14 niezależnych sesji'}`,async({browser,baseURL},info)=>{
    test.setTimeout(300_000)
    if(!baseURL) throw new Error('Brak lokalnego adresu.')
    const room=await liveRoom(admin)
    marketRooms.push(room)
    if(!useBots) for(const bot of room.lobby.participants.filter(({isBot})=>isBot)) await room.adjust('remove',{participant:bot.id})
    const clients=useBots?[players[0]]:players
    await Promise.all(clients.map((client,i)=>room.join(client,`Załogant ${i+1}`)))
    const lineup=(await room.snapshot()).participants
    const ids=clients.map((_,i)=>lineup.find(({name})=>name===`Załogant ${i+1}`)!.id)
    const byId=new Map(ids.map((id,index)=>[id,clients[index]]))
    await rpc(display,'game25_display_authorize',{...room.target,p_token:room.lobby.displayToken})
    await room.change('start')
    await room.command('prepare',{module:'mutiny'})
    await room.command('configure',{testerId:ids[0],captainRound:1,rulesSeconds:6,expeditionSeconds:9,recruitSeconds:9,crewsSeconds:3,
      mutinySeconds:9,resultSeconds:4,standingsSeconds:5})
    const contexts=await Promise.all([
      browser.newContext({baseURL}),browser.newContext({baseURL,viewport:{width:390,height:844}}),
      browser.newContext({baseURL,viewport:{width:1280,height:720}}),
    ])
    const [operator,phone,television]=contexts
    try {
      await Promise.all([seedBrowser(operator,baseURL,admin,'admin',room.id),
        seedBrowser(phone,baseURL,clients[0],'player'),seedBrowser(television,baseURL,display,'display')])
      const [adminPage,playerPage,tv]=await Promise.all(contexts.map((context)=>context.newPage()))
      const realtime=browserRealtime(tv)
      await Promise.all([adminPage.goto('/admin'),playerPage.goto(`/play?room=${room.lobby.roomCode}`),tv.goto(`/display?tournament=${room.id}`)])
      await adminPage.getByRole('button',{name:'Rozpocznij Bunt na Statku'}).click()
      await expect(adminPage.getByRole('region',{name:'Bunt na Statku'}).getByRole('timer')).toBeVisible()
      await expect(tv.getByRole('region',{name:'Zasady konkurencji'})).toBeVisible()
      await adminPage.close()
      const start=Date.now()
      const act=(client:LiveClient,current:NonNullable<EngineSnapshot['game']>,kind:string,value:string,request=randomUUID())=>
        rpc(client,'game25_mutiny_decide',{...room.target,p_game:current.id,p_round:current.round!.id,p_request:request,p_kind:kind,p_value:value})
      const outcomes:string[]=[]
      for(let number=1;number<=5;number++) {
        const {game:starting}=await phase(room,display,'mutiny_expedition',number)
        const captains=starting.mutiny!.ships.map(({captain})=>captain)
        expect(starting.mutiny?.ships.every(({expedition,crew})=>expedition===null&&crew===null)).toBe(true)
        if(number===1) {
          expect(captains[0]).toBe(ids[0])
          await playerPage.reload()
          const button=playerPage.getByRole('button',{name:/Bezpieczne Wody/})
          await expect(button).toBeEnabled()
          await button.click()
          await playerPage.getByRole('button',{name:'Zatwierdź decyzję'}).click()
          if(!useBots) {
            await expect.poll(async()=>(await room.engine(clients[0])).game?.mutiny?.own)
              .toMatchObject({choice:'safe',captain:true})
            expect((await room.engine(display)).game?.mutiny?.ships.every(({expedition})=>expedition===null)).toBe(true)
          }
        }
        await Promise.all(captains.flatMap((id)=>byId.has(id) && !(number===1 && id===ids[0])
          ? [act(byId.get(id)!,starting,'expedition',number===2 && !useBots?'cursed':'safe')] : []))

        const {game:recruit}=await phase(room,display,'mutiny_recruit',number)
        expect(recruit.mutiny?.ships.every(({expedition,crew})=>expedition!==null&&crew===null)).toBe(true)
        if(useBots && !captains.includes(ids[0])) {
          await expect(playerPage.getByRole('timer')).toHaveText('00:00',{timeout:15_000})
          const still=await room.engine(clients[0])
          expect(still.game).toMatchObject({phase:'mutiny_recruit',mutiny:{own:{canDecide:true}}})
        }
        const sailors=ids.filter((id)=>!captains.includes(id))
        await Promise.all(sailors.map((id,index)=>{
          const request=randomUUID()
          const send=()=>act(byId.get(id)!,recruit,'recruit',captains[number===2 && !useBots ? index%3 : 0],request)
          return !useBots && index===0 && number===1 ? Promise.all([send(),send()]) : send()
        }))
        const {game:crews}=await phase(room,display,'mutiny_crews',number)
        expect(crews.mutiny?.ships.flatMap(({crew})=>crew ?? [])).toHaveLength(14)
        if(number===2 && !useBots) expect(crews.mutiny?.ships.every(({sailed})=>!sailed)).toBe(true)
        if(crews.mutiny?.ships.some(({sailed})=>sailed)) {
          let current:EngineSnapshot|undefined
          await expect.poll(async()=>{
            current=await room.engine(display)
            return current.game?.phase
          },{timeout:15_000,intervals:[300,500]}).toMatch(/^(mutiny_vote|revealed)$/)
          if(current?.game?.phase==='mutiny_vote') {
            const voting=current.game
            expect(voting.mutiny?.ships.flatMap(({crew})=>crew ?? []).every(({decision,units})=>decision===null&&units===null)).toBe(true)
            await Promise.all(clients.map(async(client,index)=>{
              const state=await room.engine(client)
              if(state.game?.phase==='mutiny_vote' && state.game.mutiny?.own?.canDecide) {
                await act(client,voting,'vote',index%2 && number<=3?'mutiny':'loyal')
              }
            }))
          }
        }
        const {game:result}=await phase(room,display,'revealed',number)
        const books=result.mutiny!.ships
        expect(books.every(({outcome,crew})=>outcome!==null && crew?.every(({units})=>units!==null))).toBe(true)
        outcomes.push(...books.map(({outcome})=>outcome!))
      }
      const {game:summary}=await phase(room,display,'mutiny_summary')
      expect(summary.mutiny?.standings).toHaveLength(14)
      expect(summary.mutiny?.history).toHaveLength(5)
      expect(summary.mutiny?.records).not.toBeNull()
      await playerPage.reload()
      await expect(playerPage.getByText('Historia rund',{exact:true})).toBeVisible()
      await expect(tv.getByRole('region',{name:'Ciekawostki finału'}).locator('article')).toHaveCount(3)
      expect(realtime()).toBeGreaterThan(0)
      const resumed=await operator.newPage()
      await resumed.goto('/admin')
      resumed.once('dialog',dialog=>dialog.accept())
      await resumed.getByRole('button',{name:'Zakończ podsumowanie'}).click()
      const {state:scored}=await phase(room,display,'completed')
      expect(scored.ranking.some(({units})=>units>0)).toBe(true)
      for(const row of scored.game!.mutiny!.standings!) expect(scored.ranking.find(({id})=>id===row.id)?.units).toBe(row.rankingUnits)
      await expect.poll(async()=>(await room.engine()).game,{timeout:18_000}).toBeNull()
      await room.command('prepare',{module:'mutiny'})
      expect((await room.engine()).game?.id).not.toBe(summary.id)
      await room.command('cancel',{reason:'Koniec weryfikacji powtórki'})
      await measurements(info,'bunt-na-statku',{useBots,outcomes,rounds:5,tvRealtimeEvents:realtime(),durationMs:Date.now()-start})
    } finally { await Promise.all(contexts.map((context)=>context.close())) }
  })
}
