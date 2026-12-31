import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

export type LocalActor = { id: string; anonymous: boolean }
export type RpcFailure = { error: string }

export async function migrateLocalDb(db: PGlite, from?: string, through?: string) {
  const directory = new URL('./migrations/', import.meta.url)
  for (const migration of (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()) {
    // PGlite runs the same worker SQL directly. Only the hosted scheduler registration is excluded.
    if (migration.endsWith('_supabase_cron.sql')) continue
    if (from && migration.slice(0, 14) < from) continue
    if (through && migration.slice(0, 14) > through) continue
    await db.exec(await readFile(new URL(migration, directory), 'utf8'))
  }
}

export async function openLocalDb(through?: string) {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  try {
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
    await migrateLocalDb(db, undefined, through)
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}

export async function createLocalActor(db: PGlite, role: 'admin' | 'anonymous' | 'outsider' = 'anonymous'): Promise<LocalActor> {
  const id = randomUUID()
  await db.query('insert into auth.users (id) values ($1)', [id])
  if (role === 'admin') await db.query('insert into game25_private.admins (user_id) values ($1)', [id])
  return { id, anonymous: role === 'anonymous' }
}

export async function asLocalActor<T>(db: PGlite, actor: LocalActor, sql: string, args: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.query('select set_config($1, $2, true)', ['request.jwt.claims', JSON.stringify({ sub: actor.id, is_anonymous: actor.anonymous })])
    await tx.exec('set local role authenticated')
    return (await tx.query<T>(sql, args)).rows
  })
}

export async function localRpc<T extends object>(db: PGlite, actor: LocalActor, name: string, args: unknown[] = []): Promise<T | RpcFailure> {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(', ')
  const [row] = await asLocalActor<{ result: T | RpcFailure }>(db, actor, `select public.${name}(${placeholders}) as result`, args)
  return row.result
}

export function accepted<T extends object>(result: T | RpcFailure): T {
  if ('error' in result) throw new Error(result.error)
  return result
}
