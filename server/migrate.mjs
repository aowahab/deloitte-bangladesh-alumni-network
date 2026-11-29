import { readdir, readFile } from 'node:fs/promises'
import { db, transaction } from './db.mjs'

try {
  await transaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('nufhas_alumni_migrations'))")
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)')
    const directory = new URL('../supabase/migrations/', import.meta.url)
    for (const name of (await readdir(directory)).filter(file => file.endsWith('.sql')).sort()) {
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])
      if (!applied.rowCount) {
        await client.query(await readFile(new URL(name, directory), 'utf8'))
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
      }
    }
  })
} finally {
  await db.end()
}
