import { db, transaction } from './db.mjs'
import { addMessage, createThread, lockMessagePair, requireContact } from './messaging.mjs'
import { RequestError, date, field, json, success, uuid } from './request.mjs'

const jobRoute = new RegExp('^/api/jobs/(' + uuid + ')(?:/(apply|close))?$')
const applicationRoute = new RegExp('^/api/jobs/applications/(' + uuid + ')(?:/(cv|status))?$')
const employmentTypes = ['full_time', 'part_time', 'contract', 'internship']
const workModes = ['onsite', 'hybrid', 'remote']
const statusOptions = ['submitted', 'reviewing', 'shortlisted', 'closed']
const maxCvBytes = 2_097_152
const profileColumns = 'full_name, current_organisation, current_designation, city, country, professional_details'

function pick(value, choices, message) {
  if (value === undefined || value === null || value === '') return null
  if (!choices.includes(value)) throw new RequestError(400, message)
  return value
}

function externalUrl(value) {
  if (!value) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href
  } catch {
    // Invalid URLs receive the same response as unsupported schemes.
  }
  throw new RequestError(400, 'Enter a valid HTTPS application link.')
}

function decodePdf(value) {
  if (typeof value !== 'string' || value.length > 4 * Math.ceil(maxCvBytes / 3)
    || value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value)) {
    throw new RequestError(400, 'Upload a PDF CV of up to 2 MB.')
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length > maxCvBytes || bytes.length < 10 || bytes.toString('base64') !== value
    || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) || !bytes.subarray(-1024).includes(Buffer.from('%%EOF'))) {
    throw new RequestError(400, 'Upload a valid PDF CV of up to 2 MB.')
  }
  return bytes
}

async function listJobs(url, user) {
  const own = url.searchParams.get('own') === '1'
  const search = (url.searchParams.get('q') ?? '').trim().slice(0, 120).toLowerCase()
  const location = (url.searchParams.get('location') ?? '').trim().slice(0, 120).toLowerCase()
  const type = pick(url.searchParams.get('type'), employmentTypes, 'Choose an employment type.')
  const mode = pick(url.searchParams.get('mode'), workModes, 'Choose a workplace type.')
  const { rows } = await db.query(`SELECT j.id, j.title, j.organisation, j.location, j.application_url, j.deadline,
    j.employment_type, j.work_mode, j.easy_apply, j.status, j.poster_id = $1 AS mine, a.thread_id
    FROM job_postings j LEFT JOIN job_applications a ON a.job_id = j.id AND a.applicant_id = $1
    WHERE (($6::boolean AND j.poster_id = $1) OR (NOT $6::boolean AND j.status = 'approved' AND (j.deadline IS NULL OR j.deadline > now())))
    AND strpos(lower(concat_ws(' ',j.title,j.organisation,j.description)), $2) > 0
    AND strpos(lower(coalesce(j.location,'')), $3) > 0
    AND ($4::text IS NULL OR j.employment_type = $4) AND ($5::text IS NULL OR j.work_mode = $5)
    ORDER BY j.created_at DESC,j.id LIMIT 100`, [user,search,location,type,mode,own])
  return rows
}

async function shareJob(data, user) {
  const easyApply = data.easyApply === 'on' || data.easyApply === true
  const application = externalUrl(field(data, 'application', 2000, false))
  if (!easyApply && !application) throw new RequestError(400, 'Enable Easy Apply or provide an application link.')
  await db.query(`INSERT INTO job_postings
    (poster_id,title,organisation,location,application_url,deadline,description,employment_type,work_mode,easy_apply)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
  [user, field(data,'title',160), field(data,'organisation',120), field(data,'location',120,false), application,
    date(data,'deadline',false), field(data,'description',5000,easyApply),
    pick(data.employmentType, employmentTypes, 'Choose an employment type.'),
    pick(data.workMode, workModes, 'Choose a workplace type.'), easyApply])
  return success
}

async function submitApplication(id, req, user) {
  const data = await json(req, 2_850_000)
  if (data.share !== true) throw new RequestError(400, 'Confirm sharing your profile, cover letter and CV with the job poster.')
  const letter = field(data, 'coverLetter', 5000)
  const version = field(data, 'profileVersion', 64)
  const cv = decodePdf(data.cv)
  return transaction(async client => {
    const { rows: [target] } = await client.query('SELECT poster_id FROM job_postings WHERE id = $1', [id])
    if (!target) throw new RequestError(404, 'Job not found.')
    if (target.poster_id === user) throw new RequestError(400, 'You cannot apply to your own job.')
    await lockMessagePair(client, user, target.poster_id)
    const { rows: [existing] } = await client.query(
      'SELECT id,thread_id FROM job_applications WHERE job_id = $1 AND applicant_id = $2', [id,user])
    if (existing) return existing
    const active = await client.query(`SELECT id FROM job_postings WHERE id = $1 AND poster_id = $2
      AND easy_apply AND status = 'approved' AND (deadline IS NULL OR deadline > now()) FOR SHARE`, [id,target.poster_id])
    if (!active.rowCount) throw new RequestError(409, 'Easy Apply is unavailable for this job.')
    await requireContact(client, user, target.poster_id)
    const { rows: [profile] } = await client.query(
      `SELECT ${profileColumns}, updated_at::text AS profile_version FROM member_profiles WHERE user_id = $1 FOR SHARE`, [user])
    if (!profile) throw new RequestError(409, 'Complete your profile before applying.')
    const { profile_version, ...snapshot } = profile
    if (version !== profile_version) throw new RequestError(409, 'Your profile changed. Refresh the preview before applying.')
    const thread = await createThread(client, user, target.poster_id, 'application')
    const { rows: [saved] } = await client.query(`INSERT INTO job_applications
      (job_id,applicant_id,thread_id,profile_snapshot,cover_letter,cv) VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id,thread_id`, [id,user,thread,JSON.stringify(snapshot),letter,cv])
    await addMessage(client, thread, user, 'Submitted an application.')
    return saved
  })
}

async function applicationDetail(id, action, req, user) {
  if (action === 'status' && req.method === 'POST') {
    const data = await json(req)
    if (!statusOptions.includes(data.status)) throw new RequestError(400, 'Choose an application status.')
    const result = await db.query(`UPDATE job_applications a SET status = $2 FROM job_postings j
      WHERE a.id = $1 AND a.job_id = j.id AND j.poster_id = $3`, [id,data.status,user])
    if (!result.rowCount) throw new RequestError(404, 'Application not found.')
    return success
  }
  if (req.method !== 'GET' || action === 'status') throw new RequestError(404, 'Page not found.')
  const selection = action === 'cv' ? 'a.cv' : `a.id, a.thread_id, a.status, a.created_at, a.cover_letter, a.profile_snapshot,
    j.title, j.organisation, j.poster_id = $2 AS mine`
  const { rows: [application] } = await db.query(`SELECT ${selection} FROM job_applications a
    JOIN job_postings j ON j.id = a.job_id WHERE a.id = $1 AND $2 IN (a.applicant_id,j.poster_id)`, [id,user])
  if (!application) throw new RequestError(404, 'Application not found.')
  return action === 'cv' ? application.cv : application
}

export async function careers(req, url, user) {
  const path = url.pathname
  const method = req.method
  if (path === '/api/jobs') return method === 'GET' ? listJobs(url, user) : shareJob(await json(req), user)
  const application = applicationRoute.exec(path)
  if (application) return applicationDetail(application[1], application[2], req, user)
  const match = jobRoute.exec(path)
  if (!match) throw new RequestError(404, 'Job not found.')
  const [, id, action] = match
  if (action === 'apply' && method === 'POST') return submitApplication(id, req, user)
  if (action === 'close' && method === 'POST') {
    const result = await db.query(`UPDATE job_postings SET status = 'closed'
      WHERE id = $1 AND poster_id = $2 AND status IN ('pending','approved')`, [id,user])
    if (!result.rowCount) throw new RequestError(404, 'Open job not found.')
    return success
  }
  if (action || method !== 'GET') throw new RequestError(404, 'Job not found.')
  const { rows: [job] } = await db.query(`SELECT j.id,j.title,j.organisation,j.location,j.description,
    j.application_url,j.deadline,j.employment_type,j.work_mode,j.easy_apply,j.status,
    j.poster_id = $2 AS mine,a.thread_id
    FROM job_postings j LEFT JOIN job_applications a ON a.job_id = j.id AND a.applicant_id = $2
    WHERE j.id = $1 AND ((j.status = 'approved' AND (j.deadline IS NULL OR j.deadline > now())) OR j.poster_id = $2
      OR a.id IS NOT NULL)`, [id,user])
  if (!job) throw new RequestError(404, 'Job not found.')
  return job
}
