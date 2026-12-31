import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const action = process.argv[2]
const ref = process.env.GAME25_PROJECT_REF?.trim()
if (!ref || !/^[a-z]{20}$/.test(ref) || ref === 'piuiewafydqazztrvtgt') {
  throw Error('Ustaw GAME25_PROJECT_REF na identyfikator swojego nowego projektu Supabase.')
}
const args = {
  status: ['migration', 'list'],
  plan: ['db', 'push', '--dry-run', '--skip-vault'],
  push: ['db', 'push', '--skip-vault'],
}[action]
if (!Array.isArray(args)) throw Error('Wybierz status, plan lub push.')
const manifest = createRequire(import.meta.url).resolve('supabase/package.json')
const cli = resolve(dirname(manifest), JSON.parse(readFileSync(manifest, 'utf8')).bin.supabase)
console.log('Supabase →', ref, action)
const run = spawnSync(process.execPath, [cli, ...args, '--remote=' + ref], { stdio: 'inherit' })
if (run.error) throw run.error
process.exitCode = run.status ?? 1
