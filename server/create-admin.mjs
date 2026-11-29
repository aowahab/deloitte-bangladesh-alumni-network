import { text } from 'node:stream/consumers'
import { hashPassword } from './auth.mjs'
import { db, transaction } from './db.mjs'

try {
  const email = process.argv[2]?.trim().toLowerCase() ?? ''
  const name = process.argv[3]?.trim() ?? ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !name || name.length > 120 || process.stdin.isTTY) {
    throw new Error('Supply a valid email and name as arguments, and pass the password through stdin.')
  }
  const password = (await text(process.stdin)).replace(/\r?\n$/, '')
  if (password.length < 12 || password.length > 128) throw new Error('Use a password between 12 and 128 characters.')
  const hash = await hashPassword(password)
  await transaction(async client => {
    const { rows: [user] } = await client.query(`INSERT INTO users (email, password_hash, status, role)
      VALUES ($1,$2,'verified','admin') ON CONFLICT (email) DO NOTHING RETURNING id`, [email, hash])
    if (!user) throw new Error('This email is already registered. Use a dedicated administrator email.')
    await client.query("INSERT INTO member_profiles (user_id, full_name, member_status) VALUES ($1,$2,'verified')", [user.id, name])
    await client.query("INSERT INTO audit_logs (actor_id, action, resource_type, resource_id) VALUES ($1,'created_admin','users',$1::uuid::text)", [user.id])
  })
  console.log('Administrator account created.')
} finally {
  await db.end()
}
