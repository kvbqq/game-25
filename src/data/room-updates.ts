import { requestId } from '../domain/access'
import type { LobbyClient } from './lobby-api'

type ChannelClient = Pick<LobbyClient, 'channel' | 'removeChannel'>
export type RoomSignal = 'revision' | 'connected' | 'disconnected'
type Room = {
  stop: () => void
  listeners: Set<(signal: RoomSignal) => void>
  connected: boolean
}

const activeRooms = new WeakMap<ChannelClient, Map<string, Room>>()
const updateInterval = 180

export function watchRoom(client: ChannelClient, tournament: string, refresh: (signal: RoomSignal) => void) {
  let rooms = activeRooms.get(client)
  if (!rooms) {
    rooms = new Map()
    activeRooms.set(client, rooms)
  }
  let room = rooms.get(tournament)
  if (!room) {
    const listeners = new Set([refresh])
    let timer: ReturnType<typeof setTimeout> | undefined
    const publish = (signal: RoomSignal) => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      for (const listener of listeners) listener(signal)
    }
    const schedule = () => {
      if (listeners.size && timer === undefined) timer = setTimeout(() => publish('revision'), updateInterval)
    }
    const watched: Room = { listeners, connected: false, stop: () => {
      if (timer !== undefined) clearTimeout(timer)
      void client.removeChannel(channel)
    } }
    const channel = client.channel(`game25-room-${requestId()}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'game25_updates', filter: `tournament_id=eq.${tournament}`,
      }, schedule)
      .subscribe((status) => {
        const connected = status === 'SUBSCRIBED'
        if (connected === watched.connected) return
        watched.connected = connected
        publish(connected ? 'connected' : 'disconnected')
      })
    room = watched
    rooms.set(tournament, room)
  } else {
    room.listeners.add(refresh)
    if (room.connected) refresh('connected')
  }

  const watched = room
  return () => {
    watched.listeners.delete(refresh)
    if (!watched.listeners.size && rooms.get(tournament) === watched) {
      rooms.delete(tournament)
      watched.stop()
    }
  }
}
