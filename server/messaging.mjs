import { db, transaction } from './db.mjs'
import { RequestError, bigintId, field, isId, json, success, uuid } from './request.mjs'

const threadPath = new RegExp('^/api/messages/(' + uuid + ')(?:/(send|decision|read|report))?$')
const activeMember = "status = 'verified' AND deleted_at IS NULL"
const pair = (a, b) => [a, b].sort()

export async function lockMessagePair(client, a, b) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [pair(a, b).join(':')])
}

async function permissions(client, user, other) {
  const { rows: [status] } = await client.query(`SELECT
    EXISTS(SELECT 1 FROM users WHERE id = $2 AND ${activeMember}) AS available,
    EXISTS(SELECT 1 FROM member_blocks WHERE blocker_id = $1 AND blocked_id = $2 AND active) AS blocked_by_me,
    EXISTS(SELECT 1 FROM member_blocks WHERE blocker_id = $2 AND blocked_id = $1 AND active) AS blocked_by_other`, [user, other])
  return status
}

export async function requireContact(client, user, other) {
  const status = await permissions(client, user, other)
  if (!status.available || status.blocked_by_me || status.blocked_by_other) {
    throw new RequestError(403, 'This member is unavailable for messages.')
  }
}

export async function createThread(client, a, b, kind) {
  const [low, high] = pair(a, b)
  const { rows: [thread] } = await client.query(`INSERT INTO message_threads (user_low,user_high,initiated_by,kind,state)
    VALUES ($1,$2,$3,$4,$5) RETURNING id`, [low, high, a, kind, kind === 'direct' ? 'pending' : 'accepted'])
  return thread.id
}

async function findThread(client, id, user, lock = false) {
  const { rows: [thread] } = await client.query(`SELECT id, kind, state, initiated_by,
    CASE WHEN user_low = $2 THEN user_high ELSE user_low END AS other_id FROM message_threads
    WHERE id = $1 AND $2 IN (user_low,user_high)` + (lock ? ' FOR UPDATE' : ''), [id, user])
  if (!thread) throw new RequestError(404, 'Conversation not found.')
  return thread
}

export async function addMessage(client, threadId, sender, content) {
  await client.query('INSERT INTO thread_messages (thread_id,sender_id,content) VALUES ($1,$2,$3)', [threadId, sender, content])
  await client.query('UPDATE message_threads SET updated_at = now() WHERE id = $1', [threadId])
}

export async function listMessageReports() {
  return (await db.query(`SELECT r.id, r.reason, r.created_at, m.content, p.full_name AS sender_name
    FROM message_reports r JOIN thread_messages m ON m.id = r.message_id
    JOIN member_profiles p ON p.user_id = m.sender_id
    WHERE r.resolved_at IS NULL ORDER BY r.created_at LIMIT 100`)).rows
}

export async function messaging(req, url, user) {
  const path = url.pathname
  if (path === '/api/messages' && req.method === 'GET') {
    const beforeId = url.searchParams.get('before')
    const beforeTime = url.searchParams.get('at')
    if ((beforeId || beforeTime) && (!isId.test(beforeId ?? '') || !/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(beforeTime ?? '')
      || !Number.isFinite(Date.parse(beforeTime)) || new Date(beforeTime).toISOString().slice(0, 23) !== beforeTime.slice(0, 23))) throw new RequestError(400, 'Invalid conversation cursor.')
    const { rows } = await db.query(`SELECT t.id, t.kind, t.state, t.updated_at, p.full_name AS other_name,
      to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at_cursor,
      (t.initiated_by = $1) AS initiated_by_me, a.id AS application_id, j.id AS job_id, j.title AS job_title, a.status AS application_status,
      (a.applicant_id = $1) AS applied_by_me,
      EXISTS(SELECT 1 FROM thread_messages m WHERE m.thread_id = t.id AND m.sender_id <> $1
        AND m.id > CASE WHEN t.user_low = $1 THEN t.read_low ELSE t.read_high END) AS unread
    FROM message_threads t JOIN member_profiles p ON p.user_id = CASE WHEN t.user_low = $1 THEN t.user_high ELSE t.user_low END
    LEFT JOIN job_applications a ON a.thread_id = t.id LEFT JOIN job_postings j ON j.id = a.job_id
    WHERE $1 IN (t.user_low,t.user_high) AND ($2::timestamptz IS NULL OR (t.updated_at,t.id) < ($2::timestamptz,$3::uuid))
    ORDER BY t.updated_at DESC,t.id DESC LIMIT 100`, [user,beforeTime,beforeId])
    return rows
  }

  if (path === '/api/messages/start' && req.method === 'POST') {
    const data = await json(req)
    const other = data.memberId
    if (typeof other !== 'string' || !isId.test(other) || other === user) throw new RequestError(400, 'Choose another member.')
    return transaction(async client => {
      await lockMessagePair(client, user, other)
      await requireContact(client, user, other)
      const [low, high] = pair(user, other)
      const { rows: [existing] } = await client.query(`SELECT id FROM message_threads
        WHERE user_low = $1 AND user_high = $2 AND kind = 'direct'`, [low, high])
      if (existing) return existing
      const visible = await client.query('SELECT 1 FROM member_profiles WHERE user_id = $1 AND directory_visible', [other])
      if (!visible.rowCount) throw new RequestError(404, 'This member is unavailable.')
      const content = field(data, 'content', 4000)
      const id = await createThread(client, user, other, 'direct')
      await addMessage(client, id, user, content)
      return { id }
    })
  }

  if (path === '/api/messages/block' && req.method === 'POST') {
    const data = await json(req)
    const other = data.memberId
    if (typeof other !== 'string' || !isId.test(other) || other === user || typeof data.active !== 'boolean') {
      throw new RequestError(400, 'Choose a member and a block action.')
    }
    await transaction(async client => {
      await lockMessagePair(client, user, other)
      const exists = await client.query('SELECT 1 FROM message_threads WHERE user_low = $1 AND user_high = $2 LIMIT 1', pair(user, other))
      if (!exists.rowCount) throw new RequestError(404, 'Conversation not found.')
      await client.query(`INSERT INTO member_blocks (blocker_id,blocked_id,active) VALUES ($1,$2,$3)
        ON CONFLICT (blocker_id,blocked_id) DO UPDATE SET active = EXCLUDED.active`, [user, other, data.active])
    })
    return success
  }

  const match = threadPath.exec(path)
  if (!match) throw new RequestError(404, 'Page not found.')
  const [, id, action] = match
  const thread = await findThread(db, id, user)
  if (!action && req.method === 'GET') {
    const before = url.searchParams.get('before')
    if (before && !bigintId(before)) throw new RequestError(400, 'Invalid message cursor.')
    const [{ rows }, status, { rows: [other] }, { rows: [application] }] = await Promise.all([
      db.query(`SELECT m.id::text, m.content, m.created_at, m.sender_id = $2 AS mine,
        EXISTS(SELECT 1 FROM message_reports r WHERE r.message_id = m.id AND r.reporter_id = $2) AS reported
        FROM thread_messages m WHERE m.thread_id = $1 AND ($3::bigint IS NULL OR m.id < $3)
        ORDER BY m.id DESC LIMIT 51`, [id, user, before]),
      permissions(db, user, thread.other_id),
      db.query('SELECT full_name FROM member_profiles WHERE user_id = $1', [thread.other_id]),
      db.query('SELECT id FROM job_applications WHERE thread_id = $1', [id]),
    ])
    const messages = rows.slice(0, 50)
    return {
      id, kind: thread.kind, state: thread.state, other_id: thread.other_id, other_name: other?.full_name ?? 'Former member',
      application_id: application?.id ?? null,
      initiated_by_me: thread.initiated_by === user, blocked_by_me: status.blocked_by_me,
      available: status.available && !status.blocked_by_other, next: rows.length > 50 ? messages.at(-1).id : null,
      messages: messages.reverse(),
    }
  }

  if (!action || req.method !== 'POST') throw new RequestError(404, 'Page not found.')
  const data = await json(req)
  if (action === 'read') {
    if (!bigintId(data.through)) throw new RequestError(400, 'Invalid message cursor.')
    await db.query(`UPDATE message_threads SET
      read_low = CASE WHEN user_low = $2 THEN GREATEST(read_low,$3::bigint) ELSE read_low END,
      read_high = CASE WHEN user_high = $2 THEN GREATEST(read_high,$3::bigint) ELSE read_high END
      WHERE id = $1 AND EXISTS(SELECT 1 FROM thread_messages WHERE thread_id = $1 AND id = $3::bigint)`, [id,user,data.through])
    return success
  }
  if (action === 'report') {
    if (!bigintId(data.messageId)) throw new RequestError(400, 'Invalid message.')
    const reason = field(data, 'reason', 500)
    const result = await db.query(`INSERT INTO message_reports (message_id,reporter_id,reason)
      SELECT id,$2,$4 FROM thread_messages WHERE thread_id = $1 AND id = $3 AND sender_id <> $2
      ON CONFLICT (message_id,reporter_id) DO UPDATE SET reason = message_reports.reason`, [id,user,data.messageId,reason])
    if (!result.rowCount) throw new RequestError(404, 'Message not found.')
    return success
  }

  await transaction(async client => {
    await lockMessagePair(client, user, thread.other_id)
    const current = await findThread(client, id, user, true)
    await requireContact(client, user, current.other_id)
    if (action === 'decision') {
      if (current.state !== 'pending' || current.initiated_by === user || !['accepted','declined'].includes(data.state)) {
        throw new RequestError(400, 'This message request cannot be updated.')
      }
      await client.query('UPDATE message_threads SET state = $2, updated_at = now() WHERE id = $1', [id,data.state])
      return
    }
    if (current.state !== 'accepted') throw new RequestError(403, 'The conversation must be accepted before replying.')
    await addMessage(client, id, user, field(data, 'content', 4000))
  })
  return success
}
