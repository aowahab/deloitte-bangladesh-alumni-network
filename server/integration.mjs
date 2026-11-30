import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import pg from 'pg'
import { SMTPServer } from 'smtp-server'
import { once } from 'node:events'
import { text } from 'node:stream/consumers'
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
  await request('/admin/audit', { cookie, status: 403 })
  await request('/admin/audit?before=9999999999999999999', { cookie: adminCookie, status: 400 })
  const history = (await request('/admin/audit', { cookie: adminCookie })).value
  assert.ok(history.items.some(entry => entry.action === 'approved' && entry.resource_type === 'registrations'))
  assert.ok(history.items.every(entry => !Object.hasOwn(entry, 'details') && !Object.hasOwn(entry, 'ip_hash')))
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
  // Use the verified member's opt-in profile to exercise messaging and recruiting.
  await request('/profile', { cookie, data: {
    name: tag, organisation: 'Example', about: 'Private biography', experience: 'Audit senior',
    skills: 'Excel\nFinancial reporting', visible: true, profilePrivacy: 'on', showSkills: 'on',
  } })
  const publicProfile = (await request('/members/' + profile.id, { cookie: adminCookie })).value
  assert.deepEqual(publicProfile.professional_details.skills, ['Excel', 'Financial reporting'])
  assert.equal(publicProfile.professional_details.about, undefined)
  assert.equal(publicProfile.professional_details.experience, undefined)
  await request('/feed', { cookie, data: { content: 'Promotion ' + tag, category: 'promotion' } })
  const promotion = (await queue()).posts.find(item => item.content === 'Promotion ' + tag)
  await request('/admin/posts/' + promotion.id, { cookie: adminCookie, data: { state: 'published' } })
  const filtered = (await request('/feed?category=promotion', { cookie })).value
  assert.ok(filtered.some(item => item.id === promotion.id && item.category === 'promotion' && item.profile_id === profile.id))

  const start = await request('/messages/start', { cookie: adminCookie, data: { memberId: profile.id, content: 'Hello ' + tag } })
  const direct = '/messages/' + start.value.id
  await request(direct, { cookie: invited.cookie, status: 404 })
  assert.equal((await request('/messages', { cookie })).value.find(thread => thread.id === start.value.id).unread, true)
  await request(direct + '/send', { cookie: adminCookie, data: { content: 'Premature reply' }, status: 403 })
  await request(direct + '/decision', { cookie: adminCookie, data: { state: 'accepted' }, status: 400 })
  await request(direct + '/decision', { cookie, data: { state: 'accepted' } })
  const thread = (await request(direct, { cookie })).value
  const messageId = thread.messages[0].id
  await request(direct + '/read', { cookie, data: { through: messageId } })
  assert.equal((await request('/messages', { cookie })).value.find(item => item.id === start.value.id).unread, false)
  await request(direct + '/report', { cookie, data: { messageId, reason: 'Test report' } })
  const reportMessage = (await queue()).messageReports.find(item => item.content === 'Hello ' + tag)
  assert.ok(reportMessage)
  await request('/admin/message-reports/' + reportMessage.id, { cookie: adminCookie, data: { state: 'resolved' } })
  await request('/messages/block', { cookie: adminCookie, data: { memberId: profile.id, active: true } })
  await request(direct + '/send', { cookie, data: { content: 'Blocked reply' }, status: 403 })
  await request('/messages/block', { cookie: adminCookie, data: { memberId: profile.id, active: false } })
  await request(direct + '/send', { cookie, data: { content: 'Reply accepted' } })

  await request('/jobs', { cookie: adminCookie, data: { title: 'Easy Apply ' + tag, organisation: 'Example',
    location: 'Dhaka', employmentType: 'full_time', workMode: 'hybrid', easyApply: true, description: 'Audit role' } })
  const [ownJob] = (await request('/jobs?own=1', { cookie: adminCookie })).value.filter(item => item.title === 'Easy Apply ' + tag)
  assert.equal(ownJob.status, 'pending')
  await request('/jobs/' + ownJob.id, { cookie, status: 404 })
  await request('/admin/jobs/' + ownJob.id, { cookie: adminCookie, data: { state: 'approved' } })
  const matchingJobs = (await request('/jobs?q=' + tag + '&location=dhaka&type=full_time&mode=hybrid', { cookie })).value
  assert.deepEqual(matchingJobs.map(item => item.id), [ownJob.id])
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n')
  const profileVersion = (await request('/profile', { cookie })).value.profile_version
  const data = { coverLetter: 'Application letter', cv: pdf.toString('base64'), share: true, profileVersion }
  const apply = '/jobs/' + ownJob.id + '/apply'
  await request(apply, { cookie, data: { ...data, cv: 'YWJj' }, status: 400 })
  await request(apply, { cookie: adminCookie, data, status: 400 })
  await request(apply, { cookie, data: { ...data, profileVersion: 'outdated' }, status: 409 })
  const submitted = await Promise.all([1, 2].map(() => request(apply, { cookie, data })))
  assert.deepEqual(submitted[0].value, submitted[1].value)
  const { id: applicationId, thread_id: applicationThread } = submitted[0].value
  const applicationPath = '/jobs/applications/' + applicationId
  const { value: packageDetails } = await request(applicationPath, { cookie: adminCookie })
  assert.equal(packageDetails.cover_letter, data.coverLetter)
  assert.equal(packageDetails.profile_snapshot.professional_details.about, 'Private biography')
  assert.equal(packageDetails.profile_snapshot.email, undefined)
  await request(applicationPath, { cookie: invited.cookie, status: 404 })
  await request(applicationPath + '/status', { cookie, data: { status: 'shortlisted' }, status: 404 })
  await request(applicationPath + '/status', { cookie: adminCookie, data: { status: 'shortlisted' } })
  assert.equal((await request(applicationPath, { cookie })).value.status, 'shortlisted')
  const unauthorized = await fetch(origin + '/api' + applicationPath + '/cv', { headers: { Cookie: invited.cookie } })
  assert.equal(unauthorized.status, 404)
  for (const authorization of [cookie, adminCookie]) {
    const download = await fetch(origin + '/api' + applicationPath + '/cv', { headers: { Cookie: authorization } })
    assert.equal(download.status, 200)
    assert.match(download.headers.get('content-disposition'), /^attachment;/)
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf)
  }
  const inbox = (await request('/messages', { cookie: adminCookie })).value
  const newest = inbox.find(item => item.id === applicationThread)
  assert.ok(newest && newest.job_id === ownJob.id && !newest.applied_by_me && newest.unread)
  const cursor = new URLSearchParams({ before: newest.id, at: newest.updated_at_cursor })
  const olderThreads = (await request('/messages?' + cursor, { cookie: adminCookie })).value
  assert.ok(olderThreads.some(item => item.id === start.value.id))
  assert.ok(olderThreads.every(item => item.id !== applicationThread))
  const myApplications = (await request('/messages', { cookie })).value
  assert.ok(myApplications.some(item => item.id === applicationThread && item.applied_by_me && item.application_status === 'shortlisted'))
  await request('/messages/' + applicationThread + '/send', { cookie: adminCookie, data: { content: 'Interview invitation' } })
  const response = (await request('/messages/' + applicationThread, { cookie })).value
  assert.ok(response.messages.some(item => item.content === 'Interview invitation'))
  await request('/jobs/' + ownJob.id + '/close', { cookie: adminCookie, data: {} })
  await request(apply, { cookie: invited.cookie, data, status: 409 })
  await request('/signout', { cookie, data: {} })
  assert.equal((await request('/me', { cookie })).value, null)

  const page = await fetch(origin + '/directory')
  assert.equal(page.status, 200)
  const html = await page.text()
  const bundle = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  assert.ok(bundle)
  assert.equal((await fetch(origin + bundle)).status, 200)
})


test('member verification and password recovery through SMTP', { timeout: 30_000 }, async t => {
  const messages = []
  const smtp = new SMTPServer({
    authOptional: true, disabledCommands: ['STARTTLS', 'AUTH'],
    onData(stream, _session, done) {
      text(stream).then(payload => { messages.push(payload); done() }, done)
    },
  })
  await once(smtp.listen(0, '127.0.0.1'), 'listening')
  t.after(() => new Promise(resolve => smtp.close(resolve)))
  const port = String(Number(process.env.TEST_PORT ?? '3319') + 1)
  const origin = 'http://127.0.0.1:' + port
  const database = process.env.TEST_DATABASE_URL
  assert.ok(database, 'Set TEST_DATABASE_URL to a dedicated PostgreSQL test database.')
  const env = { ...process.env, DATABASE_URL: database, PORT: port, HOST: '127.0.0.1', NODE_ENV: 'test',
    APP_ORIGIN: origin, AUTH_SECRET: randomUUID() + randomUUID(), ALUMNI_TEST_SMTP_PORT: String(smtp.server.address().port) }
  const tag = randomUUID().slice(0, 8)
  const admin = 'mail-admin-' + tag + '@example.test'
  const member = 'mail-member-' + tag + '@example.test'
  const password = 'a sample old password'
  const newPassword = 'a different sample password'
  const migrate = spawnSync(process.execPath, ['server/migrate.mjs'], { env, encoding: 'utf8' })
  assert.equal(migrate.status, 0, migrate.stderr)
  const create = spawnSync(process.execPath, ['server/create-admin.mjs', admin, 'Mail admin'], { env, input: password, encoding: 'utf8' })
  assert.equal(create.status, 0, create.stderr)
  const server = spawn(process.execPath, ['server/index.mjs'], { env, stdio: 'inherit' })
  t.after(async () => {
    if (server.exitCode !== null) return
    server.kill()
    await once(server, 'exit')
  })
  async function send(path, data, status = 200, cookie) {
    const res = await fetch(origin + '/api' + path, {
      method: data ? 'POST' : 'GET',
      headers: { ...(data && { 'Content-Type': 'application/json', Origin: origin }), ...(cookie && { Cookie: cookie }) },
      body: data && JSON.stringify(data),
    })
    const value = await res.json()
    assert.equal(res.status, status, path + ' ' + JSON.stringify(value))
    const cookies = res.headers.getSetCookie()
    return { value, cookie: cookies.find(item => item.startsWith('alumni_session='))?.split(';')[0],
      applicationCookie: cookies.find(item => item.startsWith('alumni_application='))?.split(';')[0],
      setupCookie: cookies.find(item => item.startsWith('alumni_password_setup='))?.split(';')[0] }
  }
  for (let n = 0; ; n++) {
    try {
      await send('/health')
      break
    } catch (error) {
      if (n === 39 || server.exitCode !== null) throw error
      await setTimeout(100)
    }
  }
  assert.equal((await send('/account-email')).value.enabled, true)
  const { cookie: adminCookie } = await send('/signin', { email: admin, password })
  await send('/register', { email: member, name: tag })
  assert.equal(messages.length, 1)
  await send('/register', { email: member, name: tag })
  assert.equal(messages.length, 1)
  const verify = messages[0].replace(/=\r?\n/g, '').match(/verification code is ([0-9]{6})/)?.[1]
  assert.ok(verify)
  const queue = async () => (await send('/admin/queue', null, 200, adminCookie)).value.registrations
  assert.equal((await queue()).some(row => row.email === member), false)
  await send('/email/request', { email: member, purpose: 'verify' })
  assert.equal(messages.length, 1)
  await send('/email/redeem', { token: verify, password, purpose: 'reset' }, 400)
  const verified = await send('/email/verify-otp', { token: verify, email: member })
  assert.ok(verified.setupCookie)
  assert.equal(verified.applicationCookie, undefined)
  assert.equal((await queue()).some(row => row.email === member), false)
  await send('/email/verify-otp', { token: verify, email: member }, 400)
  await send('/signin', { email: member, password }, 401)
  await send('/application', null, 401, verified.setupCookie)
  await send('/email/password-setup', null, 401)
  await send('/email/password-setup', { password, confirmPassword: password }, 401)
  await send('/email/password-setup', null, 200, verified.setupCookie)
  await send('/email/password-setup', { password, confirmPassword: newPassword }, 400, verified.setupCookie)
  const setup = await send('/email/password-setup', { password, confirmPassword: password }, 200, verified.setupCookie)
  assert.equal(setup.value.applicationRequired, true)
  assert.ok(setup.applicationCookie)
  await send('/email/password-setup', { password, confirmPassword: password }, 401, verified.setupCookie)
  const resumed = await send('/signin', { email: member, password })
  assert.equal(resumed.value.applicationRequired, true)
  const applicant = resumed.applicationCookie
  await send('/directory', null, 401, applicant)
  await send('/admin/audit', null, 401, applicant)
  assert.equal((await send('/application', null, 200, applicant)).value.submitted_at, null)
  assert.equal((await queue()).some(row => row.email === member), false)

  const details = { affiliation: 'former_employee', startYear: '2020', endYear: '2023', role: 'Audit', confirm: 'on' }
  await send('/application', { ...details, endYear: '2019' }, 400, applicant)
  await Promise.all([1, 2].map(() => send('/application', details, 200, applicant)))
  const submitted = (await send('/application', null, 200, applicant)).value
  assert.ok(submitted.submitted_at)
  assert.equal(submitted.decision, 'pending')
  const registration = (await queue()).find(row => row.email === member)
  assert.equal(registration?.application?.role, 'Audit')
  await send('/admin/registrations/' + registration.id, { state: 'approved' }, 200, adminCookie)
  assert.equal((await send('/application', null, 200, applicant)).value.decision, 'approved')
  await send('/directory', null, 401, applicant)
  const { cookie } = await send('/signin', { email: member, password })
  await send('/email/request', { email: admin, purpose: 'reset' })
  await send('/email/request', { email: 'unknown@example.test', purpose: 'reset' })
  assert.equal(messages.length, 1)
  await send('/email/request', { email: member, purpose: 'reset' })
  const reset = messages[1]?.replace(/=\r?\n/g, '').match(/reset-password#([0-9a-f]{64})/)?.[1]
  assert.ok(reset)
  await send('/email/redeem', { token: reset, password: newPassword, purpose: 'reset' })
  assert.equal((await send('/me', null, 200, cookie)).value, null)
  await send('/signin', { email: member, password }, 401)
  await send('/signin', { email: member, password: newPassword })

  const second = 'otp-limits-' + tag + '@example.test'
  await send('/register', { email: second, name: 'OTP limits' })
  const secondCode = messages.at(-1).match(/verification code is ([0-9]{6})/)?.[1]
  assert.ok(secondCode)
  const databaseClient = new pg.Client({ connectionString: database })
  await databaseClient.connect()
  try {
    const otp = await databaseClient.query(`SELECT extract(epoch FROM a.expires_at - a.issued_at)::int AS lifetime
      FROM account_email_links a JOIN users u ON u.id = a.user_id WHERE u.email = $1 AND a.purpose = 'verify'`, [second])
    assert.equal(otp.rows[0].lifetime, 300)
    const wrong = secondCode === '000000' ? '000001' : '000000'
    await Promise.all(Array.from({ length: 5 }, () =>
      send('/email/verify-otp', { token: wrong, email: second }, 400)))
    await send('/email/verify-otp', { token: secondCode, email: second }, 400)
    await databaseClient.query(`UPDATE account_email_links SET issued_at = now() - interval '71 seconds'
      WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [second])
    const sent = messages.length
    await send('/register', { email: second, name: 'OTP limits' })
    assert.equal(messages.length, sent + 1)
    const freshCode = messages.at(-1).match(/verification code is ([0-9]{6})/)?.[1]
    assert.ok(freshCode)
    await databaseClient.query(`UPDATE account_email_links SET expires_at = now() - interval '1 second'
      WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [second])
    await send('/email/verify-otp', { token: freshCode, email: second }, 400)
  } finally {
    await databaseClient.end()
  }
})
