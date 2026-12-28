import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { VUTA_DB_ID: database_id, VUTA_DB_NAME: database_name, CLOUDFLARE_ACCOUNT_ID: account_id } = process.env
if (!database_id || !database_name || !account_id || !process.env.CLOUDFLARE_API_TOKEN) {
  throw new Error('Use the SST deployment process to supply the D1 target.')
}
const temp = mkdtempSync(join(tmpdir(), 'vutadex-d1-'))
try {
  const config = join(temp, 'wrangler.json')
  writeFileSync(config, JSON.stringify({
    name: 'vutadex-migrations',
    account_id,
    compatibility_date: '2026-08-01',
    d1_databases: [{
      binding: 'DB',
      database_id,
      database_name,
      migrations_dir: relative(temp, join(root, 'migrations')),
    }],
  }), { mode: 0o600 })
  execFileSync(process.execPath, [
    join(root, 'node_modules/wrangler/bin/wrangler.js'),
    'd1', 'migrations', 'apply', 'DB', '--config', config, '--remote',
  ], { cwd: root, env: { ...process.env, CI: 'true' }, stdio: ['ignore', 'inherit', 'inherit'] })
} finally {
  rmSync(temp, { force: true, recursive: true })
}
