import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { hashPassword, readSession, signSession, verifyPassword } from './auth.mjs'

test('password hashes are salted and accept only the correct password', async () => {
  const password = 'an original test phrase'
  const hash = await hashPassword(password)
  assert.notEqual(hash, await hashPassword(password))
  assert.equal(await verifyPassword(password, hash), true)
  assert.equal(await verifyPassword('another phrase', hash), false)
  assert.equal(await verifyPassword(password, 'invalid'), false)
})

test('session parsing rejects tampered and unsigned cookies', () => {
  const id = randomUUID()
  const secret = 'test secret'
  const token = signSession(id, secret)
  assert.equal(readSession('theme=dark; alumni_session=' + token, secret), id)
  assert.equal(readSession('alumni_session=' + id, secret), null)
  assert.equal(readSession('alumni_session=' + token, 'other secret'), null)
  assert.equal(readSession('other_alumni_session=' + token, secret), null)
})
