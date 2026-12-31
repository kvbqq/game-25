import { expect, it } from 'vitest'
import { registrationOrigin } from './environment'

it('zostawia linki graczy i TV na aktualnym wdrożeniu HTTPS', () => {
  for (const host of ['https://turniej.vercel.app', 'https://gry.example.org']) {
    expect(registrationOrigin('https://inny.example.org', host)).toBe(host)
    expect(registrationOrigin(undefined, host)).toBe(host)
  }
})

it('zachowuje lokalną konfigurację', () => {
  expect(registrationOrigin('http://192.168.0.10:5173', 'http://localhost:5173')).toBe('http://192.168.0.10:5173')
  expect(registrationOrigin(undefined, 'http://localhost:5173')).toBeNull()
})
