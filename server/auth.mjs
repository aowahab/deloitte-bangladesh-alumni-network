import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt, 64)
  return salt + ':' + key.toString('hex')
}

export async function verifyPassword(password, hash) {
  const [salt, encoded] = hash?.split(':') ?? []
  const valid = /^[a-f0-9]{32}$/.test(salt) && /^[a-f0-9]{128}$/.test(encoded)
  const actual = await derive(password, valid ? salt : '0'.repeat(32), 64)
  return valid && timingSafeEqual(actual, Buffer.from(encoded, 'hex'))
}

export function signSession(id, secret) {
  return id + '.' + createHmac('sha256', secret).update(id).digest('hex')
}

export function readSession(cookie, secret, name = 'alumni_session') {
  const prefix = name + '='
  const token = (cookie ?? '').split(';').map(value => value.trim())
    .find(value => value.startsWith(prefix))?.slice(prefix.length)
  if (!token || !/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(token)) return null
  const id = token.slice(0, 36)
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return null
  return timingSafeEqual(Buffer.from(token), Buffer.from(signSession(id, secret))) ? id : null
}
