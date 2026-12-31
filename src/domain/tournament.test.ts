import { describe, expect, it } from 'vitest'
import { summarizeParticipants } from './tournament'
import type { AdminParticipant } from './tournament'

describe('summarizeParticipants', () => {
  it('zwraca zero dla pustej listy', () => {
    expect(summarizeParticipants([])).toEqual({ activeCount: 0, connectedCount: 0 })
  })

  it('liczy aktywnych niezależnie od połączenia i pomija wycofanych w obu licznikach', () => {
    const participants: AdminParticipant[] = [
      { id: '1', name: 'A', presence: 'active', connection: 'connected' },
      { id: '2', name: 'B', presence: 'active', connection: 'disconnected' },
      { id: '3', name: 'C', presence: 'withdrawn', connection: 'connected' },
    ]

    expect(summarizeParticipants(participants)).toEqual({ activeCount: 2, connectedCount: 1 })
  })
})
