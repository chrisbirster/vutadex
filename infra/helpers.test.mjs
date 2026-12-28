import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkAssets, migrationDigest, readConfig } from './helpers.mjs'

const fixture = {
  CLOUDFLARE_DEFAULT_ACCOUNT_ID: 'a'.repeat(32),
  CLOUDFLARE_API_TOKEN: 'test',
  APP_ORIGIN: 'https://closet.example.invalid',
  OWNER_EMAIL: 'Owner@example.invalid',
  MAIL_FROM: 'login@example.invalid',
}

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'vutadex-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('one account, HTTPS custom hostname and one owner mailbox', () => {
  assert.equal(readConfig(fixture).owner, 'owner@example.invalid')
  for (const change of [
    { CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32) },
    { CLOUDFLARE_API_TOKEN: '' },
    { OWNER_EMAIL: 'a@example.invalid,b@example.invalid' },
    { MAIL_FROM: 'a@example.invalid\nBcc: b@example.invalid' },
    ...['http://example.invalid', 'https://example.invalid/path', 'https://example.invalid/',
        'https://user@example.invalid', 'https://closet.name.workers.dev'].map(APP_ORIGIN => ({ APP_ORIGIN })),
  ]) assert.throws(() => readConfig({ ...fixture, ...change }))
})

test('reject private content and unexpected static assets before upload', t => {
  const root = temporary(t)
  mkdirSync(join(root, 'assets'))
  writeFileSync(join(root, 'index.html'), '<main></main>')
  const js = join(root, 'assets', 'app.js')
  writeFileSync(js, 'export const app = true')
  const check = () => checkAssets(root, fixture.OWNER_EMAIL)
  check()
  for (const value of ['owner@example.invalid', 'data:image/jpeg;base64,AA==', 'https://photos.google.com/album/']) {
    writeFileSync(js, value)
    assert.throws(check, /private content/)
  }
  writeFileSync(js, '')
  writeFileSync(join(root, 'assets', 'photo.jpg'), '')
  assert.throws(check, /Unexpected public asset/)
})

test('migration trigger changes on new SQL or runner changes', t => {
  const root = temporary(t)
  mkdirSync(join(root, 'migrations'))
  mkdirSync(join(root, 'infra'))
  const script = join(root, 'infra', 'migrate.mjs')
  writeFileSync(script, 'v1')
  assert.throws(() => migrationDigest(root), /No schema/)
  writeFileSync(join(root, 'migrations', '0001.sql'), 'SELECT 1')
  const first = migrationDigest(root)
  assert.equal(first, migrationDigest(root))
  writeFileSync(join(root, 'migrations', '0002.sql'), 'SELECT 2')
  const next = migrationDigest(root)
  assert.notEqual(first, next)
  writeFileSync(script, 'v2')
  assert.notEqual(next, migrationDigest(root))
})
