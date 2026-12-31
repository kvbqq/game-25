import { expect, it, vi } from 'vitest'
import { watchRoom } from './room-updates'
import type { LobbyClient } from './lobby-api'

it('obsługuje wspólnym kanałem kilka odczytów i scala serie rewizji bez starzenia stanu', () => {
  vi.useFakeTimers()
  try {
    let updated = () => {}
    let status: (state: string) => void = () => {}
    const channel = {
      on: vi.fn((_event, _filter, onUpdate: () => void) => {
        updated = onUpdate
        return channel
      }),
      subscribe: vi.fn((onStatus: (state: string) => void) => {
        status = onStatus
        return channel
      }),
    }
    const client = {
      channel: vi.fn(() => channel),
      removeChannel: vi.fn(async () => 'ok'),
    } as unknown as LobbyClient
    const lobby = vi.fn()
    const engine = vi.fn()
    const closeLobby = watchRoom(client, 'room', lobby)
    const closeEngine = watchRoom(client, 'room', engine)
    expect(client.channel).toHaveBeenCalledTimes(1)
    expect(channel.on).toHaveBeenCalledWith('postgres_changes', expect.objectContaining({ filter:'tournament_id=eq.room' }), expect.any(Function))
    for (let count=0;count<25;count++) updated()
    vi.advanceTimersByTime(180)
    expect(lobby).toHaveBeenCalledTimes(1)
    expect(engine).toHaveBeenCalledTimes(1)
    closeLobby()
    updated()
    status('SUBSCRIBED')
    vi.advanceTimersByTime(180)
    expect(lobby).toHaveBeenCalledTimes(1)
    expect(engine).toHaveBeenCalledTimes(2)
    updated()
    closeEngine()
    vi.advanceTimersByTime(180)
    expect(engine).toHaveBeenCalledTimes(2)
    expect(client.removeChannel).toHaveBeenCalledTimes(1)
    watchRoom(client,'other-room',lobby)()
    expect(client.channel).toHaveBeenCalledTimes(2)
    expect(client.removeChannel).toHaveBeenCalledTimes(2)
  } finally { vi.useRealTimers() }
})
