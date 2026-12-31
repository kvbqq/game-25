import { describe, expect, it } from 'vitest'
import { registrationOrigin } from '../config/environment'
import { formatRecoveryCode, normalizeRecoveryCode, requestId, roomCode, validRecoveryCode, validRoomCode } from './access'

describe('adres rejestracji', () => {
  it.each(['http://localhost:5173', 'http://127.1:5173', 'http://[::1]:5173', 'http://0.0.0.0:5173'])(
    'odrzuca adres niedostępny z telefonu %s', (origin) => expect(registrationOrigin(origin, origin)).toBeNull(),
  )

  it('preferuje skonfigurowany adres LAN i akceptuje bieżący adres LAN', () => {
    expect(registrationOrigin('http://192.168.10.8:5173/', 'http://localhost:5173')).toBe('http://192.168.10.8:5173')
    expect(registrationOrigin(undefined, 'http://192.168.10.8:5173')).toBe('http://192.168.10.8:5173')
  })

  it('odrzuca dane uwierzytelniające i ścieżkę w adresie bazowym', () => {
    expect(registrationOrigin('https://user:pass@example.invalid', '')).toBeNull()
    expect(registrationOrigin('https://example.invalid/inna/sciezka', '')).toBeNull()
  })
})

describe('kody i identyfikatory lobby', () => {
  it('normalizuje kod pokoju i kod odzyskiwania', () => {
    expect(validRoomCode(roomCode('  1ab2cd3e  '))).toBe(true)
    expect(validRoomCode('000018')).toBe(true)
    expect(validRoomCode(roomCode('abcdefghijkl'))).toBe(false)
    expect(formatRecoveryCode('ABCD2345')).toBe('ABCD-2345')
    expect(normalizeRecoveryCode('abcd-2345\n')).toBe('ABCD2345')
    expect(validRecoveryCode('ABCD2345')).toBe(true)
    expect(validRecoveryCode('ABCD0145')).toBe(false)
    expect(validRecoveryCode(normalizeRecoveryCode('ABCD '.repeat(8)))).toBe(true)
  })

  it('generuje różne UUID v4 także bez crypto.randomUUID na adresie HTTP', () => {
    const first = requestId()
    expect(first).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    expect(requestId()).not.toBe(first)
  })
})
