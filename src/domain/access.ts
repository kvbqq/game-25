export function roomCode(input: string): string {
  return input.trim().toUpperCase()
}

export function validRoomCode(input: string): boolean {
  return /^(?:[0-9]{6}|[0-9A-F]{8})$/.test(input)
}

export function normalizeRecoveryCode(input: string): string {
  const code = input.replace(/[\s-]/g, '')
  return code.length === 32 ? code.toLowerCase() : code.toUpperCase()
}

export function validRecoveryCode(input: string): boolean {
  return /^(?:[a-f0-9]{32}|[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8})$/.test(input)
}

export function formatRecoveryCode(input: string): string {
  return input.match(/.{1,4}/g)?.join(input.length === 8 ? '-' : ' ') ?? input
}

export function requestId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
