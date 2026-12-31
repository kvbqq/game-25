import { expect, it } from 'vitest'
import { publicAppOrigin, registrationOrigin } from './environment'

it('używa publicznego aliasu na Vercel i zachowuje lokalną konfigurację', () => {
  expect(registrationOrigin('https://game25-preview.vercel.app', publicAppOrigin)).toBe(publicAppOrigin)
  expect(registrationOrigin(undefined, 'https://game25-preview.vercel.app')).toBe(publicAppOrigin)
  expect(registrationOrigin('http://192.168.0.10:5173', 'http://localhost:5173')).toBe('http://192.168.0.10:5173')
  expect(registrationOrigin(undefined, 'http://localhost:5173')).toBeNull()
})
