import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

function requireValue(env, key) {
  const value = env[key]?.trim()
  if (!value) throw new Error('Missing deployment setting ' + key)
  return value
}

export function readConfig(env) {
  const accountId = requireValue(env, 'CLOUDFLARE_DEFAULT_ACCOUNT_ID')
  if (!/^[a-f0-9]{32}$/i.test(accountId) ||
      (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_ACCOUNT_ID !== accountId)) {
    throw new Error('Use one explicit Cloudflare account for SST and Wrangler.')
  }
  requireValue(env, 'CLOUDFLARE_API_TOKEN')
  const origin = requireValue(env, 'APP_ORIGIN')
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.origin !== origin || url.port ||
      !url.hostname.includes('.') || url.hostname.endsWith('.workers.dev')) {
    throw new Error('APP_ORIGIN must be the HTTPS origin of a custom Cloudflare hostname, without a path or trailing slash.')
  }
  const owner = requireValue(env, 'OWNER_EMAIL').toLowerCase()
  const sender = requireValue(env, 'MAIL_FROM')
  for (const email of [owner, sender]) {
    if (!/^[^@<>,\s]+@[^@<>,\s]+\.[^@<>,\s]+$/.test(email)) {
      throw new Error('Use a single plain mailbox for OWNER_EMAIL and MAIL_FROM.')
    }
  }
  return { accountId, origin, hostname: url.hostname, owner, sender }
}

export function checkAssets(directory, owner) {
  if (!lstatSync(directory).isDirectory()) throw new Error('Expected an asset directory.')
  const files = readdirSync(directory, { recursive: true })
  if (!files.includes('index.html')) throw new Error('Missing frontend entry point.')
  for (const name of files) {
    const path = join(directory, name)
    const stat = lstatSync(path)
    if (stat.isDirectory()) continue
    // This reviewed public sample is the only image sheet permitted in the build.
    if (stat.isFile() && /^assets[\/\\]vutadex-samples\.webp$/.test(name)) {
      const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
      if (digest !== '2ebe6de9b1a1c177025b8c374dbe7dd46005f5e25f1c08372d92b7454a87c5ac') {
        throw new Error('Unrecognized public sample image.')
      }
      continue
    }
    if (!stat.isFile() || !/^(index\.html|favicon\.svg|assets[\/\\][a-zA-Z0-9._-]+\.(?:js|css|woff2?))$/.test(name)) {
      throw new Error('Unexpected public asset. Check frontend/dist for private files.')
    }
    const text = readFileSync(path, 'utf8').toLowerCase()
    if (text.includes(owner.toLowerCase()) ||
        /photos\.google\.com\/album|data:image\/(?:png|jpe?g|webp);base64|\/catalog\/\d+\.webp/.test(text)) {
      throw new Error('Blocked potentially private content in public assets.')
    }
  }
}

export function buildClient(root, owner) {
  // Neither the build command nor Vite needs production credentials.
  const env = { ...process.env, VITE_SITE_PREVIEW: '0' }
  for (const key of Object.keys(env)) {
    if (/^(?:CLOUDFLARE_|STRIPE_|CF_|SST_SECRET_|OWNER_EMAIL$|MAIL_FROM$|APP_ORIGIN$)/.test(key)) delete env[key]
  }
  for (const key of Object.keys(env)) {
    if (key.startsWith('VITE_') && key !== 'VITE_SITE_PREVIEW') delete env[key]
  }
  execFileSync('npm', ['run', 'build'], { cwd: root, env, stdio: 'inherit' })
  const directory = join(root, 'frontend', 'dist')
  checkAssets(directory, owner)
  return directory
}

export function migrationDigest(root) {
  const folder = join(root, 'migrations')
  const files = readdirSync(folder).filter(x => x.endsWith('.sql')).sort()
  if (files.length === 0) throw new Error('No schema migrations found.')
  const hash = createHash('sha256').update(readFileSync(join(root, 'infra', 'migrate.mjs')))
  for (const file of files) hash.update(file).update('\0').update(readFileSync(join(folder, file))).update('\0')
  return hash.digest('hex')
}
