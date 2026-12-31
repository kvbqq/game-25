import { expect, test } from '@playwright/test'
import { qrDestination } from './qr'
import { liveAdmin, liveGuests, liveRoom, rpc, seedBrowser } from './live-support'

test('QR koduje adres LAN i otwiera dołączenie do izolowanego pokoju', async ({ browser, baseURL }) => {
  test.setTimeout(45_000)
  if (!baseURL) throw new Error('Brak adresu LAN.')
  const admin = await liveAdmin()
  const [screen] = await liveGuests(1)
  const room = await liveRoom(admin)
  const context = await browser.newContext({ baseURL })
  try {
    await rpc(screen, 'game25_display_authorize', { ...room.target, p_token: room.lobby.displayToken })
    await seedBrowser(context, baseURL, screen, 'display')
    const tv = await context.newPage()
    await tv.goto(`/display?tournament=${room.id}`)
    const qr = tv.getByRole('img', { name: 'Kod QR do rejestracji' })
    await expect(qr).toBeVisible()
    const url = new URL(await qrDestination(qr))
    expect(url.origin).toBe(baseURL)
    expect(url.pathname).toBe('/play')
    expect(url.searchParams.get('room')).toBe(room.lobby.roomCode)
    const phone = await context.newPage()
    await phone.goto(url.href)
    await expect(phone.getByLabel('Imię lub pseudonim')).toBeVisible()
  } finally {
    await context.close()
    await room.finish()
  }
})
