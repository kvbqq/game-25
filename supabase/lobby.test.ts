import { randomUUID } from 'node:crypto'
import { migrateLocalDb } from './local-db'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AdminLobbySnapshot, PlayerLobbySnapshot, PublicLobbySnapshot } from '../src/domain/tournament'

type Actor = { id: string; anonymous: boolean }
type ErrorResult = { error: string }
type Mutation = { ok: true; recoveryCode: string | null }

let db: PGlite
let owner: Actor
let outsider: Actor

async function actor(anonymous = true): Promise<Actor> {
  const id = randomUUID()
  await db.query('insert into auth.users (id) values ($1)', [id])
  return { id, anonymous }
}

async function asUser<T>(user: Actor, sql: string, args: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.query('select set_config($1, $2, true)', ['request.jwt.claims', JSON.stringify({ sub: user.id, is_anonymous: user.anonymous })])
    await tx.exec('set local role authenticated')
    return (await tx.query<T>(sql, args)).rows
  })
}

async function rpc<T>(user: Actor, expression: string, args: unknown[] = []): Promise<T | ErrorResult> {
  const [row] = await asUser<{ result: T | ErrorResult }>(user, `select ${expression} as result`, args)
  return row.result
}

function value<T extends object>(result: T | ErrorResult): T {
  if ('error' in result) throw new Error(result.error)
  return result
}

function adminSnapshot(id: string) {
  return rpc<AdminLobbySnapshot>(owner, 'public.game25_admin_snapshot($1)', [id])
}

function publicSnapshot(user: Actor, id: string) {
  return rpc<PublicLobbySnapshot>(user, 'public.game25_display_snapshot($1)', [id])
}

function playerSnapshot(user: Actor, roomCode: string, touch = false) {
  return rpc<PlayerLobbySnapshot>(user, 'public.game25_player_snapshot($1, $2)', [roomCode, touch])
}

function submit(user: Actor, roomCode: string, action: string, input: string | null, request = randomUUID()) {
  return rpc<Mutation>(user, 'public.game25_player_submit($1, $2, $3, $4)', [roomCode, request, action, input])
}

function change(room: AdminLobbySnapshot, action: string, participant?: string, input?: string, request = randomUUID()) {
  return rpc<Mutation>(owner, 'public.game25_admin_change($1, $2, $3, $4, $5, $6)', [
    room.id, request, action, room.version, participant ?? null, input ?? null,
  ])
}

async function create(open = true) {
  const request = randomUUID()
  const created = value(await rpc<{ id: string }>(owner, 'public.game25_admin_create($1)', [request]))
  expect(await rpc(owner, 'public.game25_admin_create($1)', [request])).toEqual(created)
  const room = value(await adminSnapshot(created.id))
  expect(room.roomCode).toMatch(/^[0-9]{6}$/)
  if (!open) return room
  expect(value(await change(room, 'open_registration')).ok).toBe(true)
  return value(await adminSnapshot(room.id))
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } })
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid;
    $$;
  `)
  await migrateLocalDb(db)
  owner = await actor(false)
  outsider = await actor(false)
  await db.query('insert into game25_private.admins (user_id) values ($1)', [owner.id])
}, 20_000)

afterAll(async () => { await db?.close() })

describe('migracje poczekalni', () => {
  it.each([10, 11, 12, 13, 14, 15])('rejestruje %i odrębnych uczestników', async (count) => {
    const room = await create()
    const users = await Promise.all(Array.from({ length: count }, () => actor()))
    for (const [index, user] of users.entries()) value(await submit(user, room.roomCode, 'join', `Gracz ${index + 1}`))
    const current = value(await adminSnapshot(room.id))
    expect(current.participants).toHaveLength(count)
    expect(current.participants.every((player) => player.presence === 'active' && player.connection === 'connected')).toBe(true)
  })

  it('limituje pojemność i nie przywraca wycofanego gracza, gdy miejsce jest zajęte', async () => {
    const room = await create()
    const users = await Promise.all(Array.from({ length: 17 }, () => actor()))
    const results = await Promise.all(users.map((user, index) => submit(user, room.roomCode, 'join', `Gracz ${index}`)))
    expect(results.filter((result) => 'ok' in result)).toHaveLength(15)
    expect(results.filter((result) => 'error' in result && result.error === 'capacity')).toHaveLength(2)
    const [first] = value(await adminSnapshot(room.id)).participants
    value(await change(room, 'withdraw', first.id))
    const withdrawn = value(await adminSnapshot(room.id)).participants.find(({ id }) => id === first.id)
    expect(withdrawn?.presence).toBe('withdrawn')
    value(await submit(await actor(), room.roomCode, 'join', 'Po wycofaniu'))
    expect(await change(room, 'restore', first.id)).toEqual({ error: 'capacity' })
    expect(value(await adminSnapshot(room.id)).participants).toHaveLength(16)
  })

  it('powtarza logiczną rejestrację, normalizuje nazwy i zamyka rejestrację po starcie', async () => {
    const room = await create(false)
    const player = await actor()
    expect(await submit(player, room.roomCode, 'join', 'Ola')).toEqual({ error: 'registration_closed' })
    value(await change(room, 'open_registration'))
    const request = randomUUID()
    const registered = value(await submit(player, room.roomCode, 'join', 'Ola Żółć', request))
    expect(registered.recoveryCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/)
    expect(await submit(player, room.roomCode, 'join', 'Ola Żółć', request)).toEqual(registered)
    expect(await submit(player, room.roomCode, 'join', 'Inna nazwa', request)).toEqual({ error: 'invalid_request' })
    expect(await submit(await actor(), room.roomCode, 'join', '  ola  żo\u0301łc\u0301  ')).toEqual({ error: 'name_taken' })

    const opened = value(await adminSnapshot(room.id))
    value(await change(opened, 'start'))
    expect(await change(opened, 'open_registration')).toEqual({ error: 'state_changed' })
    expect(await submit(await actor(), room.roomCode, 'join', 'Brak rejestracji')).toEqual({ error: 'registration_closed' })
    const started = value(await adminSnapshot(room.id))
    expect(started.status).toBe('in_progress')
    expect(started.registrationOpen).toBe(false)
    value(await change(started, 'open_registration'))
    value(await submit(await actor(), room.roomCode, 'join', 'Przerwa'))
    value(await change(value(await adminSnapshot(room.id)), 'finish'))
    expect(await change(value(await adminSnapshot(room.id)), 'open_registration')).toEqual({ error: 'finished' })
    expect(value(await adminSnapshot(room.id)).participants).toHaveLength(2)
  })

  it('przenosi istniejącego uczestnika, unieważnia stary kod i odbiera dostęp starej sesji', async () => {
    const room = await create()
    const first = await actor()
    const replacement = await actor()
    const other = await actor()
    const { recoveryCode } = value(await submit(first, room.roomCode, 'join', 'Ala'))
    const before = value(await playerSnapshot(first, room.roomCode))
    const revision = 'select tournament_id from public.game25_updates where tournament_id = $1'
    expect(await asUser(first, revision, [room.id])).toHaveLength(1)

    const request = randomUUID()
    const recovered = value(await submit(replacement, room.roomCode, 'recover', recoveryCode, request))
    expect(await submit(replacement, room.roomCode, 'recover', recoveryCode, request)).toEqual(recovered)
    expect(recovered.recoveryCode).not.toBe(recoveryCode)
    expect(value(await playerSnapshot(replacement, room.roomCode)).participant.id).toBe(before.participant.id)
    expect(await playerSnapshot(first, room.roomCode, true)).toEqual({ error: 'session_revoked' })
    expect(await submit(first, room.roomCode, 'rotate', null)).toEqual({ error: 'session_revoked' })
    expect(await asUser(first, revision, [room.id])).toHaveLength(0)
    expect(await submit(other, room.roomCode, 'recover', recoveryCode)).toEqual({ error: 'invalid_recovery' })
    expect(value(await adminSnapshot(room.id)).participants).toHaveLength(1)
  })

  it('obsługuje ręczne dodanie, zmianę imienia, wycofanie, przywrócenie i reset dostępu', async () => {
    const room = await create(false)
    const request = randomUUID()
    const added = value(await change(room, 'add', undefined, 'Ada', request))
    expect(await change(room, 'add', undefined, 'Ada', request)).toEqual(added)
    const first = await actor()
    const replacement = await actor()
    const recovered = value(await submit(first, room.roomCode, 'recover', added.recoveryCode))
    const { participant } = value(await playerSnapshot(first, room.roomCode))

    value(await change(room, 'rename', participant.id, 'Ada Nowak'))
    value(await change(room, 'withdraw', participant.id))
    expect(value(await playerSnapshot(first, room.roomCode)).participant).toMatchObject({ name: 'Ada Nowak', presence: 'withdrawn' })
    value(await change(room, 'restore', participant.id))
    const resetRequest = randomUUID()
    const reset = value(await change(room, 'reset', participant.id, undefined, resetRequest))
    expect(await playerSnapshot(first, room.roomCode, true)).toEqual({ error: 'session_revoked' })
    expect(await submit(replacement, room.roomCode, 'recover', recovered.recoveryCode)).toEqual({ error: 'invalid_recovery' })
    value(await submit(replacement, room.roomCode, 'recover', reset.recoveryCode))
    expect(value(await change(room, 'reset', participant.id, undefined, resetRequest)).recoveryCode).toBeNull()
    expect(value(await playerSnapshot(replacement, room.roomCode)).participant).toEqual({ id: participant.id, name: 'Ada Nowak', presence: 'active' })
  })

  it('ogranicza kolejne nieudane próby odzyskania', async () => {
    const room = await create()
    const user = await actor()
    for (let attempt = 0; attempt < 8; attempt++) {
      expect(await submit(user, room.roomCode, 'recover', '0'.repeat(32))).toEqual({ error: 'invalid_recovery' })
    }
    expect(await submit(user, room.roomCode, 'recover', '0'.repeat(32))).toEqual({ error: 'rate_limited' })
  })

  it('wygasza połączenie bez wycofania uczestnika i odświeża je po powrocie', async () => {
    const room = await create()
    const player = await actor()
    value(await submit(player, room.roomCode, 'join', 'Kaja'))
    const { participant } = value(await playerSnapshot(player, room.roomCode))
    await db.query("update game25_private.participants set last_seen_at = now() - interval '70 seconds' where id = $1", [participant.id])
    value(await playerSnapshot(player, room.roomCode, false))
    expect(value(await adminSnapshot(room.id)).participants[0]).toMatchObject({ presence: 'active', connection: 'disconnected' })
    value(await playerSnapshot(player, room.roomCode, true))
    expect(value(await adminSnapshot(room.id)).participants[0]).toMatchObject({ presence: 'active', connection: 'connected' })
  })

  it('odrzuca nieuprawnione RPC i egzekwuje RLS kanału Realtime oraz zakres danych TV', async () => {
    const room = await create()
    const player = await actor()
    const tv = await actor()
    const query = 'select tournament_id, revision from public.game25_updates where tournament_id = $1'
    expect(await asUser(tv, query, [room.id])).toEqual([])
    expect(await publicSnapshot(tv, room.id)).toEqual({ error: 'forbidden' })
    expect(await rpc(outsider, 'public.game25_admin_create($1)', [randomUUID()])).toEqual({ error: 'forbidden' })
    expect(await rpc(player, 'public.game25_admin_snapshot($1)', [room.id])).toEqual({ error: 'forbidden' })
    expect(await submit(owner, room.roomCode, 'join', 'Admin')).toEqual({ error: 'forbidden' })
    await expect(asUser(player, 'select recovery_hash from game25_private.participants')).rejects.toThrow(/permission denied/)
    await expect(asUser(player, 'update public.game25_updates set revision = 0')).rejects.toThrow(/permission denied/)

    value(await submit(player, room.roomCode, 'join', 'Celina'))
    expect(await rpc(tv, 'public.game25_display_authorize($1, $2)', [room.id, 'nieprawidłowy'])).toEqual({ error: 'forbidden' })
    expect(await rpc(player, 'public.game25_display_authorize($1, $2)', [room.id, room.displayToken])).toEqual({ error: 'forbidden' })
    value(await rpc<{ ok: boolean }>(tv, 'public.game25_display_authorize($1, $2)', [room.id, room.displayToken]))
    expect(await asUser(tv, query, [room.id])).toHaveLength(1)
    expect(await asUser(outsider, query, [room.id])).toHaveLength(0)
    expect(await submit(tv, room.roomCode, 'join', 'Telewizor')).toEqual({ error: 'forbidden' })
    const publicData = value(await publicSnapshot(tv, room.id))
    expect(publicData).toEqual({ id: room.id, roomCode: room.roomCode, status: 'lobby', registrationOpen: true,
      participants: [{ id: expect.any(String), name: 'Celina' }], registeredCount: 1, connectedCount: 1 })
    value(await change(room, 'withdraw', publicData.participants[0].id))
    expect(value(await publicSnapshot(tv, room.id))).toMatchObject({ participants: [], registeredCount: 1, connectedCount: 0 })
  })
})
