import { createHash, randomBytes } from 'node:crypto'
import nodemailer from 'nodemailer'
import { db, transaction } from './db.mjs'
import { hashPassword } from './auth.mjs'

const sender = process.env.GMAIL_SMTP_USER
const appPassword = process.env.GMAIL_SMTP_APP_PASSWORD?.replace(/\s/g, '')
const testPort = process.env.NODE_ENV === 'test' && Number(process.env.ALUMNI_TEST_SMTP_PORT)
const transportOptions = { connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000 }
const transport = testPort
  ? nodemailer.createTransport({ ...transportOptions, host: '127.0.0.1', port: testPort, secure: false, ignoreTLS: true })
  : sender && appPassword
    ? nodemailer.createTransport({ ...transportOptions, host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: sender, pass: appPassword } })
    : null

const tokenHash = token => createHash('sha256').update(token).digest('hex')
export const mailEnabled = Boolean(transport)

export async function issueAccountLink(email, purpose) {
  const token = randomBytes(32).toString('hex')
  const hash = tokenHash(token)
  const { rowCount } = await db.query(`INSERT INTO account_email_links (user_id, purpose, token_hash, expires_at)
    SELECT id, $2, $3, now() + interval '1 hour' FROM users
    WHERE email = $1 AND deleted_at IS NULL AND role = 'member'
      AND (($2 = 'verify' AND status IN ('pending','verified') AND email_verified_at IS NULL)
        OR ($2 = 'reset' AND status = 'verified' AND email_verified_at IS NOT NULL))
    ON CONFLICT (user_id, purpose) DO UPDATE SET token_hash = EXCLUDED.token_hash,
      expires_at = EXCLUDED.expires_at, issued_at = now(), used_at = NULL
    WHERE account_email_links.issued_at <= now() - interval '10 minutes'`, [email, purpose, hash])
  if (!rowCount) return

  const verify = purpose === 'verify'
  const url = process.env.APP_ORIGIN + (verify ? '/verify-email#' : '/reset-password#') + token
  try {
    await transport.sendMail({
      from: { name: 'NUFHAS Alumni', address: sender ?? 'alumni@example.test' },
      to: [{ address: email, name: '' }],
      subject: verify ? 'Verify your NUFHAS Alumni email' : 'Reset your NUFHAS Alumni password',
      text: (verify ? 'Verify your email and set your NUFHAS Alumni password.' : 'Set a new NUFHAS Alumni password.')
        + '\n\n' + url + '\n\nThis link expires in one hour. If you did not request it, you can ignore this email.',
    })
  } catch (error) {
    await db.query("UPDATE account_email_links SET expires_at = now() WHERE token_hash = $1", [hash])
    console.error('Account email delivery failed', error.code ?? error.name)
  }
}

export async function redeemAccountLink(token, purpose, password) {
  const hash = tokenHash(token)
  const { rows: [link] } = await db.query(`SELECT user_id FROM account_email_links
    WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()`, [hash, purpose])
  if (!link) return false
  const passwordHash = await hashPassword(password)

  return transaction(async client => {
    const { rows: [user] } = await client.query(`SELECT status, email_verified_at FROM users
      WHERE id = $1 AND role = 'member' AND deleted_at IS NULL FOR UPDATE`, [link.user_id])
    const eligible = purpose === 'verify'
      ? user && ['pending', 'verified'].includes(user.status) && !user.email_verified_at
      : user?.status === 'verified' && user.email_verified_at
    if (!eligible) return false
    const used = await client.query(`UPDATE account_email_links SET used_at = now() WHERE user_id = $1
      AND token_hash = $2 AND purpose = $3 AND used_at IS NULL AND expires_at > now()`, [link.user_id, hash, purpose])
    if (!used.rowCount) return false
    await client.query(`UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
      WHERE id = $1`, [link.user_id, passwordHash])
    await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [link.user_id])
    await client.query('INSERT INTO audit_logs (actor_id, action, resource_type, resource_id) VALUES ($1,$2,\'users\',$1::uuid::text)',
      [link.user_id, purpose === 'verify' ? 'verified_email' : 'reset_password'])
    return true
  })
}
