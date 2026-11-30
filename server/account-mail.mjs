import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto'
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
const otpHash = (email, code) => createHmac('sha256', process.env.AUTH_SECRET)
  .update('nufhas-verify-otp:' + email + ':' + code).digest('hex')
const otpSeconds = 300
const otpResendSeconds = 70
export const mailEnabled = Boolean(transport)

export async function issueAccountLink(email, purpose, pendingOnly = false) {
  const verify = purpose === 'verify'
  const token = verify ? String(randomInt(1_000_000)).padStart(6, '0') : randomBytes(32).toString('hex')
  const hash = verify ? otpHash(email, token) : tokenHash(token)
  const { rowCount } = await db.query(`INSERT INTO account_email_links (user_id, purpose, token_hash, expires_at)
    SELECT id, $2, $3, now() + make_interval(secs => $4) FROM users
    WHERE email = $1 AND deleted_at IS NULL AND role = 'member' AND (NOT $6::boolean OR status = 'pending')
      AND (($2 = 'verify' AND status IN ('pending','verified') AND email_verified_at IS NULL)
        OR ($2 = 'reset' AND status = 'verified' AND email_verified_at IS NOT NULL))
    ON CONFLICT (user_id, purpose) DO UPDATE SET token_hash = EXCLUDED.token_hash,
      expires_at = EXCLUDED.expires_at, issued_at = now(), used_at = NULL, failed_attempts = 0
    WHERE account_email_links.issued_at <= now() - make_interval(secs => $5)`,
  [email, purpose, hash, verify ? otpSeconds : 3600, verify ? otpResendSeconds : 600, pendingOnly])
  if (!rowCount) return

  try {
    await transport.sendMail({
      from: { name: 'NUFHAS Alumni', address: sender ?? 'alumni@example.test' },
      to: [{ address: email, name: '' }],
      subject: verify ? 'Verify your NUFHAS Alumni email' : 'Reset your NUFHAS Alumni password',
      text: verify
        ? 'Your NUFHAS Alumni verification code is ' + token + '. It expires in 5 minutes.\n\n'
          + 'Enter the code at ' + process.env.APP_ORIGIN + '/verify-email. Ignore this email if you did not request it.'
        : 'Set a new NUFHAS Alumni password.\n\n' + process.env.APP_ORIGIN + '/reset-password#' + token
          + '\n\nThis link expires in one hour. If you did not request it, you can ignore this email.',
    })
    if (verify) await db.query(`UPDATE account_email_links SET issued_at = now(),
      expires_at = now() + make_interval(secs => $2)
      WHERE token_hash = $1 AND used_at IS NULL`, [hash, otpSeconds])
  } catch (error) {
    await db.query("UPDATE account_email_links SET expires_at = now() WHERE token_hash = $1", [hash])
    console.error('Account email delivery failed', error.code ?? error.name)
  }
}

export async function redeemAccountLink(token, purpose, password, email) {
  const hash = email ? otpHash(email, token) : tokenHash(token)
  const { rows: [link] } = email
    ? await db.query(`SELECT a.user_id FROM account_email_links a JOIN users u ON u.id = a.user_id
      WHERE u.email = $1 AND a.purpose = 'verify' AND a.used_at IS NULL AND a.expires_at > now()
        AND a.failed_attempts < 5`, [email])
    : await db.query(`SELECT user_id FROM account_email_links WHERE token_hash = $1 AND purpose = $2
      AND used_at IS NULL AND expires_at > now()`, [hash, purpose])
  if (!link) return false

  return transaction(async client => {
    const { rows: [user] } = await client.query(`SELECT status, email_verified_at FROM users
      WHERE id = $1 AND role = 'member' AND deleted_at IS NULL FOR UPDATE`, [link.user_id])
    const eligible = purpose === 'verify'
      ? user && ['pending', 'verified'].includes(user.status) && !user.email_verified_at
      : user?.status === 'verified' && user.email_verified_at
    if (!eligible) return false
    const { rows: [attempt] } = await client.query(`UPDATE account_email_links
      SET used_at = CASE WHEN token_hash = $2 THEN now() ELSE used_at END,
          failed_attempts = CASE WHEN token_hash <> $2 THEN failed_attempts + 1 ELSE failed_attempts END
      WHERE user_id = $1 AND purpose = $3 AND used_at IS NULL AND expires_at > now()
        AND failed_attempts < 5 AND ($4::boolean OR token_hash = $2)
      RETURNING token_hash = $2 AS matched`, [link.user_id, hash, purpose, Boolean(email)])
    if (!attempt?.matched) return false
    const passwordHash = await hashPassword(password)
    await client.query(`UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
      WHERE id = $1`, [link.user_id, passwordHash])
    await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [link.user_id])
    await client.query(`INSERT INTO audit_logs (actor_id, action, resource_type, resource_id) VALUES ($1,$2,'users',$1::uuid::text)`,
      [link.user_id, purpose === 'verify' ? 'verified_email' : 'reset_password'])
    return link.user_id
  })
}
