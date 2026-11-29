import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL })

export async function transaction(work) {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
