import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import pg from 'pg'
import { setTimeout } from 'node:timers/promises'

test('member approval, community, jobs, and concurrent event registration', { timeout: 30_000 }, async t => {
  const database = process.env.TEST_DATABASE_URL
  assert.ok(database, 'Set TEST_DATABASE_URL to a dedicated PostgreSQL test database.')
  const port = process.env.TEST_PORT ?? '3319'
  const origin = 'http://127.0.0.1:' + port
  const env = { ...process.env, DATABASE_URL: database, PORT: port, HOST: '127.0.0.1', NODE_ENV: 'test',
    APP_ORIGIN: origin, AUTH_SECRET: randomUUID() + randomUUID() }
  const tag = randomUUID().slice(0, 8)
  const admin = 'admin-' + tag + '@example.test'
  const member = 'member-' + tag + '@example.test'
  const password = 'a sample test password'
  for (const [script, args, input] of [
    ['migrate', [], undefined],
    ['migrate', [], undefined],
    ['create-admin', [admin, 'Test admin'], password],
  ]) {
    const run = spawnSync(process.execPath, ['server/' + script + '.mjs', ...args], { env, input, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
  }
  const server = spawn(process.execPath, ['server/index.mjs'], { env, stdio: 'inherit' })
  t.after(async () => {
    if (server.exitCode !== null) return
    server.kill()
    await new Promise(resolve => server.once('exit', resolve))
  })
  async function request(path, { data, cookie, status = 200, from = origin } = {}) {
    const response = await fetch(origin + '/api' + path, {
      method: data ? 'POST' : 'GET',
      headers: { ...(data && { 'Content-Type': 'application/json', Origin: from }), ...(cookie && { Cookie: cookie }) },
      body: data && JSON.stringify(data),
    })
    const value = await response.json()
    if (status !== null) assert.equal(response.status, status, path + ' ' + JSON.stringify(value))
    return { value, status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await request('/health')
      break
    } catch (error) {
      if (attempt === 39 || server.exitCode !== null) throw error
      await setTimeout(100)
    }
  }
  const { cookie: adminCookie } = await request('/signin', { data: { email: admin, password } })
  const setupEmail = 'setup-' + tag + '@example.test'
  const setupToken = randomBytes(32).toString('hex')
  const setupHash = createHash('sha256').update(setupToken).digest('hex')
  const client = new pg.Client({ connectionString: database })
  await client.connect()
  try {
    await client.query(`WITH new_admin AS (
      INSERT INTO users (email, password_hash, role) VALUES ($1,'setup_pending','admin') RETURNING id
    ), profile AS (
      INSERT INTO member_profiles (user_id, full_name) SELECT id, 'Invited admin' FROM new_admin
    )
    INSERT INTO password_resets (user_id, token_hash, expires_at)
    SELECT id, $2, now() + interval '1 hour' FROM new_admin`, [setupEmail, setupHash])
  } finally {
    await client.end()
  }
  await request('/signin', { data: { email: setupEmail, password }, status: 401 })
  const activations = await Promise.all([1, 2].map(() =>
    request('/admin-setup', { data: { token: setupToken, password }, status: null })))
  assert.deepEqual(activations.map(item => item.status).sort(), [200, 400])
  const invited = await request('/signin', { data: { email: setupEmail, password } })
  await request('/admin/queue', { cookie: invited.cookie })

  await request('/directory', { status: 401 })
  await request('/register', { data: { email: member, password, name: tag }, from: 'https://other.example', status: 403 })
  await Promise.all([1, 2].map(() => request('/register', { data: { email: member, password, name: tag } })))
  await request('/signin', { data: { email: member, password }, status: 403 })
  const queue = async () => (await request('/admin/queue', { cookie: adminCookie })).value
  const registrations = (await queue()).registrations.filter(item => item.email === member)
  assert.equal(registrations.length, 1)
  const decision = await Promise.all([1, 2].map(() => request('/admin/registrations/' + registrations[0].id,
    { cookie: adminCookie, data: { state: 'approved' }, status: null })))
  assert.deepEqual(decision.map(item => item.status).sort(), [200, 409])
  const { cookie } = await request('/signin', { data: { email: member, password } })
  await request('/admin/queue', { cookie, status: 403 })
  assert.deepEqual((await request('/committee')).value, [])
  const members = [{ name: 'Sample member', role: 'Chair' }]
  await request('/admin/committee', { cookie, data: { members }, status: 403 })
  await request('/admin/committee', { cookie: adminCookie, data: { members } })
  assert.deepEqual((await request('/committee')).value, members)
  await request('/admin/committee', { cookie: adminCookie, data: { members: [] } })
  assert.deepEqual((await request('/committee')).value, [])

  const directory = '/directory?q=' + tag
  assert.equal((await request(directory, { cookie })).value.length, 0)
  await request('/profile', { cookie, data: { name: tag, visible: true, organisation: 'Example' } })
  const [profile] = (await request(directory, { cookie })).value
  assert.equal(profile.full_name, tag)
  assert.equal(profile.email, undefined)
  await request('/feed', { cookie, data: { content: tag } })
  await request('/jobs', { cookie, data: { title: tag, organisation: 'Example', application: 'https://example.test/jobs' } })
  assert.equal((await request('/feed', { cookie })).value.some(item => item.content === tag), false)
  const review = await queue()
  await request('/admin/posts/' + review.posts.find(item => item.content === tag).id, { cookie: adminCookie, data: { state: 'published' } })
  await request('/admin/jobs/' + review.jobs.find(item => item.title === tag).id, { cookie: adminCookie, data: { state: 'approved' } })
  const [published] = (await request('/feed', { cookie })).value.filter(item => item.content === tag)
  assert.equal(published.mine, true)
  const reportPath = '/feed/' + published.id + '/report'
  await request(reportPath, { cookie, data: { reason: 'spam' }, status: 400 })
  await request(reportPath, { cookie: adminCookie, data: { reason: 'other' }, status: 400 })
  await Promise.all([1, 2].map(() => request(reportPath, { cookie: adminCookie, data: { reason: 'spam' } })))
  const [report] = (await queue()).reports.filter(item => item.content === tag)
  assert.equal((await queue()).reports.filter(item => item.content === tag).length, 1)
  await request('/admin/reports/' + report.id, { cookie, data: { state: 'hidden' }, status: 403 })
  await request('/admin/reports/' + report.id, { cookie: adminCookie, data: { state: 'dismissed' } })
  assert.equal((await request('/feed', { cookie: adminCookie })).value.find(item => item.id === published.id).reported, true)
  await request(reportPath, { cookie: invited.cookie, data: { reason: 'privacy', details: 'Test review' } })
  const [openReport] = (await queue()).reports.filter(item => item.content === tag)
  await request('/admin/reports/' + openReport.id, { cookie: adminCookie, data: { state: 'hidden' } })
  assert.equal((await queue()).reports.some(item => item.content === tag), false)
  assert.equal((await request('/feed', { cookie })).value.some(item => item.id === published.id), false)
  await request(reportPath, { cookie: adminCookie, data: { reason: 'spam' }, status: 404 })
  assert.equal((await request('/jobs', { cookie })).value.some(item => item.title === tag), true)
  await request('/admin/announcements', { cookie: adminCookie, data: { title: tag, content: 'Public notice' } })
  assert.equal((await request('/announcements')).value.some(item => item.title === tag), true)

  await request('/admin/events', { cookie: adminCookie, data: { title: tag, description: 'Test event',
    start: new Date(Date.now() + 60_000).toISOString(), capacity: 1 } })
  const event = (await request('/events')).value.find(item => item.title === tag)
  const rsvp = '/events/' + event.id + '/rsvp'
  const signups = await Promise.all([cookie, adminCookie].map(cookie =>
    request(rsvp, { cookie, data: { attending: true }, status: null })))
  assert.deepEqual(signups.map(item => item.status).sort(), [200, 409])
  const winner = signups[0].status === 200 ? cookie : adminCookie
  const other = winner === cookie ? adminCookie : cookie
  assert.ok((await request('/rsvps', { cookie: winner })).value.some(item => item.id === event.id))
  await request(rsvp, { cookie: winner, data: { attending: false } })
  await request(rsvp, { cookie: other, data: { attending: true } })
  await request('/signout', { cookie, data: {} })
  assert.equal((await request('/me', { cookie })).value, null)

  const page = await fetch(origin + '/directory')
  assert.equal(page.status, 200)
  const html = await page.text()
  const bundle = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  assert.ok(bundle)
  assert.equal((await fetch(origin + bundle)).status, 200)
})
