import { createHash } from 'node:crypto'
import { hashPassword, readSession, signSession, verifyPassword } from './auth.mjs'
import { db, transaction } from './db.mjs'
import { RequestError, date, field, json, success, uuid } from './request.mjs'
import { messaging, listMessageReports } from './messaging.mjs'
import { careers } from './careers.mjs'
export { RequestError } from './request.mjs'
import { completePasswordSetup, issueAccountLink, mailEnabled, passwordSetupUser, redeemResetLink, setupSeconds, verifyAccountEmail } from './account-mail.mjs'

const sessionAge = 7 * 24 * 60 * 60
const secret = process.env.AUTH_SECRET
if (!secret || Buffer.byteLength(secret) < 32) throw new Error('AUTH_SECRET must contain at least 32 bytes')

const applicationCookie = 'alumni_application'
const applicationSecret = secret + ':application'

function setSession(res, id, application = false) {
  const cookie = application ? applicationCookie : 'alumni_session'
  const token = id ? signSession(id, application ? applicationSecret : secret) : ''
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.appendHeader('Set-Cookie', cookie + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (id ? sessionAge : 0) + secure)
}

function setPasswordSetupCookie(res, grant) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.appendHeader('Set-Cookie', 'alumni_password_setup=' + (grant ?? '') +
    '; Path=/api/email/password-setup; HttpOnly; SameSite=Lax; Max-Age=' + (grant ? setupSeconds : 0) + secure)
}

function accountPassword(data) {
  if (typeof data.password !== 'string' || data.password.length < 12 || data.password.length > 128) {
    throw new RequestError(400, 'Use a password between 12 and 128 characters.')
  }
  return data.password
}

async function applicantSession(userId, passwordHash = null) {
  const { rows: [session] } = await db.query(`WITH applicant AS (
    SELECT u.id FROM users u JOIN registration_requests r ON r.user_id = u.id
    WHERE u.id = $1 AND u.role = 'member' AND u.status = 'pending' AND u.email_verified_at IS NOT NULL
      AND u.deleted_at IS NULL AND r.application_required AND r.decision = 'pending'
      AND ($2::text IS NULL OR u.password_hash = $2) FOR UPDATE OF u
  )
  INSERT INTO sessions (user_id, expires_at) SELECT id, now() + interval '7 days' FROM applicant RETURNING id`,
  [userId, passwordHash])
  return session?.id
}

function membershipApplication(data) {
  const affiliation = field(data, 'affiliation', 40)
  if (!['current_employee', 'former_employee', 'current_articled_student', 'former_articled_student'].includes(affiliation)) {
    throw new RequestError(400, 'Select your relationship with NUFHAS.')
  }
  const start = field(data, 'startYear', 4)
  const end = affiliation.startsWith('former_') ? field(data, 'endYear', 4) : null
  const largest = new Date().getUTCFullYear()
  if (!/^\d{4}$/.test(start) || Number(start) < 1900 || Number(start) > largest
    || (end && (!/^\d{4}$/.test(end) || Number(end) < Number(start) || Number(end) > largest))) {
    throw new RequestError(400, 'Check the years you were with NUFHAS.')
  }
  if (data.confirm !== 'on') throw new RequestError(400, 'Confirm that the information is accurate.')
  return {
    affiliation, startYear: Number(start), endYear: end ? Number(end) : null,
    role: field(data, 'role', 120), note: field(data, 'note', 1000, false),
  }
}

const list = async (sql, params = []) => (await db.query(sql, params)).rows
const reportReasons = ['harassment', 'spam', 'privacy', 'other']
const reportPostPath = /^\/api\/feed\/([a-f0-9-]{36})\/report$/
const reviewReportPath = /^\/api\/admin\/reports\/([a-f0-9-]{36})$/

async function audit(client, actor, action, type, id) {
  await client.query('INSERT INTO audit_logs (actor_id, action, resource_type, resource_id) VALUES ($1,$2,$3,$4)', [actor, action, type, id])
}

function professionalDetails(data) {
  const details = {}
  if (Object.hasOwn(data, 'about')) details.about = field(data, 'about', 2000, false)
  for (const key of ['experience','articleship','education','qualifications','skills','achievements']) {
    if (!Object.hasOwn(data, key)) continue
    const value = field(data, key, 2500, false)
    const lines = value ? value.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
    if (lines.length > 15 || lines.some(line => line.length > 240)) {
      throw new RequestError(400, 'Use up to 15 short entries for ' + key + '.')
    }
    details[key] = lines
  }
  return details
}

export async function api(req, res, url) {
  const { pathname: path } = url
  const method = req.method
  if (method !== 'GET' && method !== 'POST') throw new RequestError(405, 'Method not allowed.')
  if (method === 'POST' && req.headers.origin !== process.env.APP_ORIGIN) {
    throw new RequestError(403, 'Invalid request origin.')
  }

  if (path === '/api/health' && method === 'GET') {
    await db.query('SELECT 1')
    return success
  }
  if (path === '/api/events' && method === 'GET') {
    return list("SELECT id, title, description, starts_at, ends_at, location, capacity FROM events WHERE status = 'published' AND starts_at > now() ORDER BY starts_at LIMIT 100")
  }
  if (path === '/api/committee' && method === 'GET') {
    return (await list('SELECT members FROM executive_committee WHERE singleton'))[0]?.members ?? []
  }
  if (path === '/api/announcements' && method === 'GET') {
    return list('SELECT id, title, content, created_at FROM announcements ORDER BY created_at DESC LIMIT 100')
  }
  if (path === '/api/account-email' && method === 'GET') return { enabled: mailEnabled }
  if (path === '/api/email/request' && method === 'POST') {
    if (!mailEnabled) throw new RequestError(503, 'Account email is unavailable. Contact the alumni team.')
    const data = await json(req)
    const email = field(data, 'email', 254).toLowerCase()
    if (!['verify', 'reset'].includes(data.purpose) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new RequestError(400, 'Enter a valid email address.')
    }
    await issueAccountLink(email, data.purpose)
    return success
  }
  if (path === '/api/email/verify-otp' && method === 'POST') {
    const data = await json(req)
    const isOtp = typeof data.token === 'string' && /^[0-9]{6}$/.test(data.token)
    const email = isOtp ? field(data, 'email', 254).toLowerCase() : undefined
    const legacy = typeof data.token === 'string' && /^[a-f0-9]{64}$/.test(data.token)
    const grant = (isOtp || legacy) && await verifyAccountEmail(data.token, email)
    if (!grant) throw new RequestError(400, 'This code or link is invalid or expired.')
    setPasswordSetupCookie(res, grant)
    return success
  }
  if (path === '/api/email/password-setup') {
    const grant = /(?:^|;\s*)alumni_password_setup=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
    if (method === 'GET') {
      if (!await passwordSetupUser(grant)) throw new RequestError(401, 'Verify your email to set your password.')
      return success
    }
    const data = await json(req)
    const password = accountPassword(data)
    if (data.confirmPassword !== password) throw new RequestError(400, 'The passwords do not match.')
    const userId = await completePasswordSetup(grant, password)
    if (!userId) throw new RequestError(401, 'Verify your email again to set your password.')
    setPasswordSetupCookie(res, null)
    setSession(res, null)
    const application = await applicantSession(userId)
    setSession(res, application, true)
    return application ? { ...success, applicationRequired: true } : success
  }
  if (path === '/api/email/redeem' && method === 'POST') {
    const data = await json(req)
    const password = accountPassword(data)
    if (data.purpose !== 'reset' || typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)
      || !await redeemResetLink(data.token, password)) {
      throw new RequestError(400, 'This reset link is invalid or expired.')
    }
    setSession(res, null)
    setSession(res, null, true)
    return success
  }
  if (path === '/api/admin-setup' && method === 'POST') {
    const data = await json(req)
    if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) {
      throw new RequestError(400, 'This setup link is invalid or expired.')
    }
    if (typeof data.password !== 'string' || data.password.length < 12 || data.password.length > 128) {
      throw new RequestError(400, 'Use a password between 12 and 128 characters.')
    }
    const tokenHash = createHash('sha256').update(data.token).digest('hex')
    const passwordHash = await hashPassword(data.password)
    await transaction(async client => {
      const { rows: [token] } = await client.query(`UPDATE password_resets SET used_at = now()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [tokenHash])
      if (!token) throw new RequestError(400, 'This setup link is invalid or expired.')
      const updated = await client.query(`UPDATE users SET password_hash = $2, status = 'verified', updated_at = now()
        WHERE id = $1 AND role = 'admin' AND status = 'pending' AND password_hash = 'setup_pending'
        AND deleted_at IS NULL`, [token.user_id, passwordHash])
      if (!updated.rowCount) throw new RequestError(400, 'This setup link is invalid or expired.')
      await client.query("UPDATE member_profiles SET member_status = 'verified', updated_at = now() WHERE user_id = $1", [token.user_id])
      await audit(client, token.user_id, 'activated_admin', 'users', token.user_id)
    })
    return success
  }
  if (path === '/api/register' && method === 'POST') {
    const data = await json(req)
    const email = field(data, 'email', 254).toLowerCase()
    const name = field(data, 'name', 120)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RequestError(400, 'Enter a valid email address.')
    if (!mailEnabled && (typeof data.password !== 'string' || data.password.length < 12 || data.password.length > 128)) {
      throw new RequestError(400, 'Use a password between 12 and 128 characters.')
    }
    const passwordHash = mailEnabled ? 'setup_pending' : await hashPassword(data.password)
    await transaction(async client => {
      const { rows: [user] } = await client.query(
        'INSERT INTO users (email, password_hash, email_verification_required) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id',
        [email, passwordHash, mailEnabled])
      if (!user) return
      await client.query('INSERT INTO member_profiles (user_id, full_name) VALUES ($1,$2)', [user.id, name])
      await client.query('INSERT INTO registration_requests (user_id, application_required) VALUES ($1,$2)', [user.id, mailEnabled])
    })
    if (mailEnabled) await issueAccountLink(email, 'verify', true)
    return success
  }
  if (path === '/api/signin' && method === 'POST') {
    const data = await json(req)
    const email = field(data, 'email', 254).toLowerCase()
    const password = typeof data.password === 'string' ? data.password : ''
    const [user] = await list('SELECT id, password_hash, status, email_verification_required, email_verified_at FROM users WHERE email = $1 AND deleted_at IS NULL', [email])
    if (password.length > 128 || !await verifyPassword(password, user?.password_hash)) {
      throw new RequestError(401, 'Email or password is incorrect.')
    }
    if (user.email_verification_required && !user.email_verified_at) throw new RequestError(403, 'Verify your email to continue.')
    if (user.status === 'pending') {
      const application = await applicantSession(user.id, user.password_hash)
      if (application) {
        setSession(res, null)
        setSession(res, application, true)
        return { ...success, applicationRequired: true }
      }
    }
    if (user.status !== 'verified') throw new RequestError(403, user.status === 'pending' ? 'Your registration is awaiting review.' : 'Your membership is inactive.')
    const { rows: [session] } = await db.query(`WITH current_user_row AS (
      SELECT id FROM users WHERE id = $1 AND password_hash = $2 AND status = 'verified' AND deleted_at IS NULL FOR UPDATE
    ) INSERT INTO sessions (user_id, expires_at)
      SELECT id, now() + interval '7 days' FROM current_user_row RETURNING id`, [user.id, user.password_hash])
    if (!session) throw new RequestError(401, 'Email or password is incorrect.')
    setSession(res, session.id)
    setSession(res, null, true)
    return success
  }

  const sessionId = readSession(req.headers.cookie, secret)
  const applicationId = readSession(req.headers.cookie, applicationSecret, applicationCookie)
  if (path === '/api/signout' && method === 'POST') {
    setPasswordSetupCookie(res, null)
    const ids = [sessionId, applicationId].filter(Boolean)
    if (ids.length) await db.query('UPDATE sessions SET revoked_at = now() WHERE id = ANY($1::uuid[])', [ids])
    setSession(res, null)
    setSession(res, null, true)
    return success
  }

  if (path === '/api/application') {
    const [applicant] = applicationId ? await list(`SELECT u.id, p.full_name, r.decision, r.submitted_at
      FROM sessions s JOIN users u ON u.id = s.user_id JOIN member_profiles p ON p.user_id = u.id
      JOIN registration_requests r ON r.user_id = u.id WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
      AND u.deleted_at IS NULL AND u.role = 'member' AND u.status IN ('pending','verified','rejected')
      AND u.email_verified_at IS NOT NULL AND r.application_required`,
      [applicationId]) : []
    if (!applicant) throw new RequestError(401, 'Sign in to open your application.')
    if (method === 'GET') return { full_name: applicant.full_name, decision: applicant.decision, submitted_at: applicant.submitted_at }
    if (applicant.decision !== 'pending' || applicant.submitted_at) return success
    const details = membershipApplication(await json(req))
    await transaction(async client => {
      const { rows: [entry] } = await client.query(`UPDATE registration_requests SET application = $2, submitted_at = now()
        WHERE user_id = $1 AND decision = 'pending' AND submitted_at IS NULL RETURNING id`, [applicant.id, JSON.stringify(details)])
      if (entry) await audit(client, applicant.id, 'submitted', 'registrations', entry.id)
    })
    return success
  }

  const [user] = sessionId ? await list(`SELECT u.id, u.role, p.full_name
    FROM sessions s JOIN users u ON u.id = s.user_id JOIN member_profiles p ON p.user_id = u.id
    WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.status = 'verified' AND u.deleted_at IS NULL`, [sessionId]) : []
  if (path === '/api/me' && method === 'GET') return user ?? null
  if (!user) throw new RequestError(401, 'Sign in to continue.')

  if (path === '/api/profile') {
    if (method === 'GET') {
      return (await list('SELECT full_name, current_organisation, current_designation, city, country, directory_visible, professional_details, privacy, updated_at::text AS profile_version FROM member_profiles WHERE user_id = $1', [user.id]))[0]
    }
    const data = await json(req, 65_536)
    await db.query(`UPDATE member_profiles SET full_name = $2, current_organisation = $3, current_designation = $4,
      city = $5, country = $6, directory_visible = $7,
      professional_details = professional_details || $8::jsonb, privacy = privacy || $9::jsonb, updated_at = now() WHERE user_id = $1`,
    [user.id, field(data, 'name', 120), field(data, 'organisation', 120, false), field(data, 'designation', 120, false),
      field(data, 'city', 100, false), field(data, 'country', 100, false), data.visible === true,
      JSON.stringify(professionalDetails(data)), JSON.stringify(data.profilePrivacy === 'on' ? { about: data.showAbout === 'on', career: data.showCareer === 'on', skills: data.showSkills === 'on' } : {})])
    return success
  }
  const memberProfile = new RegExp('^/api/members/(' + uuid + ')$').exec(path)
  if (memberProfile && method === 'GET') {
    const [profile] = await list(`SELECT p.user_id AS id, p.full_name, p.current_organisation, p.current_designation, p.city, p.country,
      jsonb_strip_nulls(jsonb_build_object(
        'about', CASE WHEN p.privacy->>'about' = 'true' THEN p.professional_details->'about' END,
        'experience', CASE WHEN p.privacy->>'career' = 'true' THEN p.professional_details->'experience' END,
        'articleship', CASE WHEN p.privacy->>'career' = 'true' THEN p.professional_details->'articleship' END,
        'education', CASE WHEN p.privacy->>'career' = 'true' THEN p.professional_details->'education' END,
        'qualifications', CASE WHEN p.privacy->>'career' = 'true' THEN p.professional_details->'qualifications' END,
        'skills', CASE WHEN p.privacy->>'skills' = 'true' THEN p.professional_details->'skills' END,
        'achievements', CASE WHEN p.privacy->>'skills' = 'true' THEN p.professional_details->'achievements' END
      )) AS professional_details
      FROM member_profiles p JOIN users u ON u.id = p.user_id
      WHERE p.user_id = $1 AND p.directory_visible AND u.status = 'verified' AND u.deleted_at IS NULL`, [memberProfile[1]])
    if (!profile) throw new RequestError(404, 'This member profile is unavailable.')
    return profile
  }
  if (path === '/api/directory' && method === 'GET') {
    const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100).toLowerCase()
    return list(`SELECT p.user_id AS id, p.full_name, p.current_organisation, p.current_designation, p.city, p.country
      FROM member_profiles p JOIN users u ON u.id = p.user_id
      WHERE p.directory_visible AND u.status = 'verified' AND u.deleted_at IS NULL
      AND strpos(lower(concat_ws(' ', p.full_name, p.current_organisation, p.current_designation, p.city, p.country)), $1) > 0
      ORDER BY p.full_name, p.user_id LIMIT 100`, [search])
  }
  if (path === '/api/feed') {
    if (method === 'GET') {
      return list(`SELECT posts.id, posts.content, posts.created_at, posts.category, p.full_name, CASE WHEN p.directory_visible THEN posts.author_id END AS profile_id, posts.author_id = $1 AS mine,
        EXISTS (SELECT 1 FROM post_reports r WHERE r.post_id = posts.id AND r.reporter_id = $1) AS reported FROM posts
        JOIN member_profiles p ON p.user_id = posts.author_id
        WHERE posts.status = 'published' AND ($2::text IS NULL OR posts.category = $2)
        ORDER BY posts.created_at DESC LIMIT 100`, [user.id, url.searchParams.get('category')])
    }
    const data = await json(req)
    const category = data.category ?? 'update'
    if (!['update','achievement','promotion','life_event'].includes(category)) throw new RequestError(400, 'Choose a post category.')
    await db.query('INSERT INTO posts (author_id, content, category) VALUES ($1,$2,$3)', [user.id, field(data, 'content', 5000), category])
    return success
  }
  const reportPost = reportPostPath.exec(path)
  if (reportPost && method === 'POST') {
    const data = await json(req)
    if (!reportReasons.includes(data.reason)) throw new RequestError(400, 'Choose a report reason.')
    const details = field(data, 'details', 1000, data.reason === 'other')
    await transaction(async client => {
      const { rows: [post] } = await client.query(
        "SELECT id, author_id FROM posts WHERE id::text = $1 AND status = 'published' FOR UPDATE", [reportPost[1]])
      if (!post) throw new RequestError(404, 'This post is unavailable.')
      if (post.author_id === user.id) throw new RequestError(400, 'You cannot report your own post.')
      await client.query(`INSERT INTO post_reports (post_id, reporter_id, reason, details)
        VALUES ($1,$2,$3,$4) ON CONFLICT (post_id, reporter_id) DO NOTHING`, [post.id, user.id, data.reason, details])
    })
    return success
  }
  if (path === '/api/jobs' || path.startsWith('/api/jobs/')) return careers(req, url, user.id)
  if (path === '/api/messages' || path.startsWith('/api/messages/')) return messaging(req, url, user.id)
  if (path === '/api/rsvps' && method === 'GET') {
    return list("SELECT event_id AS id FROM event_registrations WHERE user_id = $1 AND rsvp_status = 'registered'", [user.id])
  }
  const rsvp = /^\/api\/events\/([a-f0-9-]{36})\/rsvp$/.exec(path)
  if (rsvp && method === 'POST') {
    const data = await json(req)
    if (typeof data.attending !== 'boolean') throw new RequestError(400, 'Select an RSVP response.')
    await transaction(async client => {
      const id = rsvp[1]
      const { rows: [event] } = await client.query("SELECT capacity FROM events WHERE id::text = $1 AND status = 'published' AND starts_at > now() FOR UPDATE", [id])
      if (!event) throw new RequestError(404, 'Event is unavailable.')
      if (!data.attending) {
        await client.query("UPDATE event_registrations SET rsvp_status = 'cancelled' WHERE event_id = $1 AND user_id = $2 AND rsvp_status = 'registered'", [id, user.id])
        return
      }
      const { rows: [count] } = await client.query(`SELECT count(*)::int AS total FROM event_registrations
        WHERE event_id = $1 AND user_id <> $2 AND rsvp_status IN ('registered', 'attended')`, [id, user.id])
      if (event.capacity && count.total >= event.capacity) throw new RequestError(409, 'This event is full.')
      await client.query(`INSERT INTO event_registrations (event_id, user_id) VALUES ($1,$2)
        ON CONFLICT (event_id, user_id) DO UPDATE SET rsvp_status = 'registered'
        WHERE event_registrations.rsvp_status IN ('cancelled', 'waitlisted')`, [id, user.id])
    })
    return success
  }

  if (path.startsWith('/api/admin/')) {
    if (!['admin', 'super_admin'].includes(user.role)) throw new RequestError(403, 'Admin access is required.')
    return admin(req, url, user.id)
  }
  throw new RequestError(404, 'Page not found.')
}

const moderation = {
  registrations: { table: 'registration_requests', column: 'decision', states: ['approved', 'rejected'] },
  posts: { table: 'posts', column: 'status', states: ['published', 'removed'] },
  jobs: { table: 'job_postings', column: 'status', states: ['approved', 'rejected'] },
}

async function admin(req, url, actor) {
  const path = url.pathname
  if (path === '/api/admin/audit' && req.method === 'GET') {
    const before = url.searchParams.get('before')
    if (before && (!/^[1-9][0-9]{0,18}$/.test(before) || BigInt(before) > 9223372036854775807n)) {
      throw new RequestError(400, 'Invalid audit cursor.')
    }
    const rows = await list(`SELECT a.id::text, a.action, a.resource_type, a.resource_id, a.created_at,
      p.full_name AS actor_name FROM audit_logs a LEFT JOIN member_profiles p ON p.user_id = a.actor_id
      WHERE ($1::bigint IS NULL OR a.id < $1::bigint) ORDER BY a.id DESC LIMIT 26`, [before])
    const items = rows.slice(0, 25)
    return { items, next: rows.length > 25 ? items.at(-1).id : null }
  }
  if (path === '/api/admin/queue' && req.method === 'GET') {
    const [registrations, posts, jobs, reports, messageReports] = await Promise.all([
      list(`SELECT r.id, p.full_name, u.email, r.application FROM registration_requests r
        JOIN users u ON u.id = r.user_id JOIN member_profiles p ON p.user_id = u.id
        WHERE r.decision = 'pending' AND u.status = 'pending' AND u.deleted_at IS NULL AND (NOT u.email_verification_required OR u.email_verified_at IS NOT NULL) AND (NOT r.application_required OR r.submitted_at IS NOT NULL) ORDER BY r.created_at LIMIT 100`),
      list("SELECT id, content, category FROM posts WHERE status = 'pending' ORDER BY created_at LIMIT 100"),
      list("SELECT id, title, organisation, application_url, description, easy_apply FROM job_postings WHERE status = 'pending' ORDER BY created_at LIMIT 100"),
      list(`SELECT r.id, r.reason, r.details, r.created_at, p.content, author.full_name AS author_name
        FROM post_reports r JOIN posts p ON p.id = r.post_id
        JOIN member_profiles author ON author.user_id = p.author_id
        WHERE r.resolution IS NULL AND p.status = 'published' ORDER BY r.created_at, r.id LIMIT 100`),
      listMessageReports(),
    ])
    return { registrations, posts, jobs, reports, messageReports }
  }
  if (req.method !== 'POST') throw new RequestError(404, 'Page not found.')
  const data = await json(req)
  const messageReport = new RegExp('^/api/admin/message-reports/(' + uuid + ')$').exec(path)
  if (messageReport) {
    if (data.state !== 'resolved') throw new RequestError(400, 'Choose a report decision.')
    await transaction(async client => {
      const result = await client.query('UPDATE message_reports SET resolved_at = now() WHERE id = $1 AND resolved_at IS NULL', [messageReport[1]])
      if (!result.rowCount) throw new RequestError(409, 'This report has already been reviewed.')
      await audit(client, actor, 'resolved', 'message_reports', messageReport[1])
    })
    return success
  }
  const reviewReport = reviewReportPath.exec(path)
  if (reviewReport) {
    if (!['dismissed', 'hidden'].includes(data.state)) throw new RequestError(400, 'Choose a report decision.')
    await transaction(async client => {
      const { rows: [post] } = await client.query(`SELECT p.id FROM posts p JOIN post_reports r ON r.post_id = p.id
        WHERE r.id::text = $1 AND p.status = 'published' FOR UPDATE OF p`, [reviewReport[1]])
      if (!post) throw new RequestError(409, 'This report is no longer open.')
      const report = await client.query(`UPDATE post_reports SET resolution = $2, resolved_by = $3, resolved_at = now()
        WHERE id::text = $1 AND resolution IS NULL`, [reviewReport[1], data.state, actor])
      if (!report.rowCount) throw new RequestError(409, 'This report has already been reviewed.')
      if (data.state === 'hidden') {
        await client.query("UPDATE posts SET status = 'hidden', updated_at = now() WHERE id = $1", [post.id])
        await client.query(`UPDATE post_reports SET resolution = 'hidden', resolved_by = $2, resolved_at = now()
          WHERE post_id = $1 AND resolution IS NULL`, [post.id, actor])
        await audit(client, actor, 'hidden', 'posts', post.id)
      }
      await audit(client, actor, data.state, 'post_reports', reviewReport[1])
    })
    return success
  }
  if (path === '/api/admin/events') {
    const capacity = data.capacity === '' ? null : Number(data.capacity)
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100_000)) {
      throw new RequestError(400, 'Enter a capacity between 1 and 100,000.')
    }
    const start = date(data, 'start')
    const end = date(data, 'end', false)
    if (Date.parse(start) <= Date.now() || (end && end <= start)) throw new RequestError(400, 'Check the event start and end times.')
    await transaction(async client => {
      const { rows: [event] } = await client.query(`INSERT INTO events (title, description, starts_at, ends_at, location, capacity, status, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,'published',$7) RETURNING id`, [field(data, 'title', 160), field(data, 'description', 5000),
        start, end, field(data, 'location', 160, false), capacity, actor])
      await audit(client, actor, 'published', 'events', event.id)
    })
    return success
  }
  if (path === '/api/admin/committee') {
    if (!Array.isArray(data.members) || data.members.length > 30) {
      throw new RequestError(400, 'Enter at most 30 committee members.')
    }
    const members = data.members.map(member => {
      if (!member || typeof member !== 'object') throw new RequestError(400, 'Check the committee member details.')
      return { name: field(member, 'name', 120), role: field(member, 'role', 120) }
    })
    await transaction(async client => {
      await client.query(`INSERT INTO executive_committee (singleton, members) VALUES (true,$1)
        ON CONFLICT (singleton) DO UPDATE SET members = EXCLUDED.members, updated_at = now()`, [JSON.stringify(members)])
      await audit(client, actor, 'published', 'executive_committee', 'true')
    })
    return success
  }
  if (path === '/api/admin/announcements') {
    await transaction(async client => {
      const { rows: [announcement] } = await client.query('INSERT INTO announcements (title, content, created_by) VALUES ($1,$2,$3) RETURNING id',
        [field(data, 'title', 160), field(data, 'content', 5000), actor])
      await audit(client, actor, 'published', 'announcements', announcement.id)
    })
    return success
  }
  const match = /^\/api\/admin\/(registrations|posts|jobs)\/([a-f0-9-]{36})$/.exec(path)
  if (!match) throw new RequestError(404, 'Page not found.')
  const [, type, id] = match
  const { table, column, states } = moderation[type]
  if (!states.includes(data.state)) throw new RequestError(400, 'Choose an available action.')
  await transaction(async client => {
    if (type === 'registrations') {
      const { rows: [request] } = await client.query(`UPDATE registration_requests SET decision = $2, reviewer_id = $3, decided_at = now()
        WHERE id::text = $1 AND decision = 'pending' AND (NOT application_required OR submitted_at IS NOT NULL) RETURNING user_id`, [id, data.state, actor])
      if (!request) throw new RequestError(409, 'This registration has already been reviewed.')
      const status = data.state === 'approved' ? 'verified' : 'rejected'
      const result = await client.query("UPDATE users SET status = $2, updated_at = now() WHERE id = $1 AND status = 'pending' AND deleted_at IS NULL AND (NOT email_verification_required OR email_verified_at IS NOT NULL)", [request.user_id, status])
      if (!result.rowCount) throw new RequestError(409, 'This membership has already changed.')
      await client.query('UPDATE member_profiles SET member_status = $2, updated_at = now() WHERE user_id = $1', [request.user_id, status])
    } else {
      const result = await client.query(`UPDATE ${table} SET ${column} = $2 WHERE id::text = $1 AND ${column} = 'pending'`, [id, data.state])
      if (!result.rowCount) throw new RequestError(409, 'This submission has already been reviewed.')
    }
    await audit(client, actor, data.state, type, id)
  })
  return success
}
