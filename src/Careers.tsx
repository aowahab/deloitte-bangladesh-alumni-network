import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, useRemote } from './api'
import { Form, Message, Page, ProfessionalSections, Results, formatDate, type ProfessionalProfile } from './pages'

const employmentTypes = { full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', internship: 'Internship' }
const workModes = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' }

type Job = {
  id: string; title: string; organisation: string; location: string | null; description: string | null
  application_url: string | null; deadline: string | null; employment_type: keyof typeof employmentTypes | null
  work_mode: keyof typeof workModes | null; easy_apply: boolean; mine: boolean; thread_id: string | null; status: string
}

function Options({ values }: { values: Record<string, string> }) {
  return <>{Object.entries(values).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</>
}

function JobMeta({ job }: { job: Job }) {
  return <p className="job-meta">{[job.organisation, job.location,
    job.employment_type && employmentTypes[job.employment_type], job.work_mode && workModes[job.work_mode]].filter(Boolean).join(' · ')}</p>
}

export function Jobs() {
  const [query, setQuery] = useState('')
  const [own, setOwn] = useState(false)
  const [revision, setRevision] = useState(0)

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const params = new URLSearchParams()
    for (const [key, value] of new FormData(event.currentTarget)) if (typeof value === 'string' && value.trim()) params.set(key, value.trim())
    setOwn(false)
    setQuery(params.toString())
  }

  return <Page title="Jobs">
    <p className="page-intro">Find opportunities shared by alumni and apply from your member profile when Easy Apply is available.</p>
    <nav className="section-tabs" aria-label="Job tools">
      <button className={own ? 'button secondary' : 'button'} aria-pressed={!own} onClick={() => setOwn(false)}>Open jobs</button>
      <button className={own ? 'button' : 'button secondary'} aria-pressed={own} onClick={() => setOwn(true)}>My job posts</button>
      <Link className="button secondary" to="/messages/sent">My Applications</Link>
    </nav>
    <div className="job-grid">
      <aside>
        <form className="form panel" role="search" onSubmit={search}>
          <label>Search jobs<input name="q" type="search" maxLength={120} placeholder="Title or company" /></label>
          <label>Location<input name="location" maxLength={120} /></label>
          <label>Employment type<select name="type"><option value="">Any type</option><Options values={employmentTypes} /></select></label>
          <label>Workplace<select name="mode"><option value="">Any workplace</option><Options values={workModes} /></select></label>
          <div className="row-actions"><button className="button">Find jobs</button>
            <button className="button secondary" type="reset" onClick={() => { setQuery(''); setOwn(false) }}>Clear</button>
          </div>
        </form>
        <details className="panel"><summary>Share a job</summary><JobEditor onSaved={() => { setOwn(true); setRevision(n => n + 1) }} /></details>
      </aside>
      <JobResults key={String(own) + query + ':' + revision} path={'/jobs?' + (own ? 'own=1' : query)} own={own} />
    </div>
  </Page>
}

function JobEditor({ onSaved }: { onSaved: () => void }) {
  const [easyApply, setEasyApply] = useState(false)
  return <Form endpoint="/jobs" button="Submit job" success="Your job listing is awaiting review." dates={['deadline']} onSaved={() => {
    setEasyApply(false)
    onSaved()
  }}>
    <label>Job title<input required name="title" maxLength={160} /></label>
    <label>Organisation<input required name="organisation" maxLength={120} /></label>
    <label>Location<input name="location" maxLength={120} /></label>
    <label>Employment type<select name="employmentType"><option value="">Select type</option><Options values={employmentTypes} /></select></label>
    <label>Workplace<select name="workMode"><option value="">Select workplace</option><Options values={workModes} /></select></label>
    <label>Job description and requirements<textarea name="description" required maxLength={5000} rows={4} /></label>
    <label className="check"><input type="checkbox" name="easyApply" checked={easyApply} onChange={event => setEasyApply(event.target.checked)} /> Accept applications on NUFHAS Alumni</label>
    <label>External application URL {easyApply ? '(optional)' : ''}<input required={!easyApply} name="application" type="url" placeholder="https://" maxLength={2000} /></label>
    <label>Application deadline<input name="deadline" type="datetime-local" /></label>
  </Form>
}

function JobResults({ path, own }: { path: string; own: boolean }) {
  const jobs = useRemote<Job[]>(path)
  return <section aria-label={own ? 'My job posts' : 'Search results'}>
    <h2>{own ? 'My job posts' : 'Open positions'}</h2>
    <Results data={jobs} empty={own ? 'You have not shared any jobs.' : 'No open jobs match your search.'} render={job => <>
      <h3><Link to={'/jobs/' + job.id}>{job.title}</Link></h3>
      <JobMeta job={job} />
      {job.deadline && <p>Apply by {formatDate(job.deadline)}</p>}
      <div className="row-actions">
        {own ? <span className="category-label">{job.status}</span>
          : job.thread_id ? <Link to={'/messages/thread/' + job.thread_id}>View application</Link>
            : job.easy_apply && !job.mine ? <Link className="button" to={'/jobs/' + job.id + '#apply'}>Easy Apply</Link> : null}
        <Link to={'/jobs/' + job.id}>Job details</Link>
      </div>
    </>} />
  </section>
}

export function JobDetails() {
  const { id } = useParams()
  return <JobDetailView id={id ?? ''} key={id} />
}

function JobDetailView({ id }: { id: string }) {
  const job = useRemote<Job>('/jobs/' + id)
  const value = job.value
  const canApply = value && value.status === 'approved' && (!value.deadline || new Date(value.deadline) > new Date())
  return <Page title={value?.title ?? 'Job details'}>
    <Link to="/jobs">Back to jobs</Link>
    {value ? <>
      <JobMeta job={value} />
      {value.deadline && <p>Apply by {formatDate(value.deadline)}</p>}
      {value.mine && <p>Listing status: {value.status}</p>}
      {value.description && <section className="panel"><h2>About the role</h2><p className="preserve">{value.description}</p></section>}
      {value.mine ? <>
        <Link to="/messages/applications">Open Job Applications folder</Link>
        {['pending', 'approved'].includes(value.status) && <details className="panel"><summary>Close this job</summary>
          <p>The job will stop accepting applications. Existing applications will stay in your inbox.</p>
          <Form endpoint={'/jobs/' + id + '/close'} button="Confirm close job" onSaved={() => job.reload()} />
        </details>}
      </> : value.thread_id ? <Link className="button" to={'/messages/thread/' + value.thread_id}>View my application</Link>
        : canApply && <>
          {value.easy_apply && <EasyApply id={id} />}
          {value.application_url?.startsWith('https://') && <p><a href={value.application_url} rel="noreferrer">Apply on the employer’s website</a></p>}
        </>}
    </> : <Message error={job.error} status="Loading job…" />}
  </Page>
}

function pdfData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('Could not read your CV.'))
    reader.readAsDataURL(file)
  })
}

function EasyApply({ id }: { id: string }) {
  const profile = useRemote<ProfessionalProfile & { profile_version: string }>('/profile')
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const cv = fields.get('cv')
    setError('')
    setPending(true)
    try {
      if (!(cv instanceof File) || !cv.size || cv.size > 2_097_152 || !cv.name.toLowerCase().endsWith('.pdf')) {
        throw new Error('Upload a PDF CV of up to 2 MB.')
      }
      const result = await api<{ thread_id: string }>('/jobs/' + id + '/apply', {
        coverLetter: fields.get('coverLetter'), cv: await pdfData(cv), profileVersion: profile.value?.profile_version, share: fields.get('share') === 'on',
      })
      void navigate('/messages/thread/' + result.thread_id)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  return <section id="apply" className="apply-section" aria-labelledby="apply-title">
    <h2 id="apply-title">Easy Apply</h2>
    <p className="page-intro">Your application goes into the job poster’s private Job Applications folder.</p>
    {profile.value ? <form className="form panel" onSubmit={apply}>
      <fieldset disabled={pending}>
        <details className="application-preview" open><summary>Profile included with your application</summary>
          <p><strong>{profile.value.full_name}</strong></p>
          <p>{[profile.value.current_designation, profile.value.current_organisation, profile.value.city, profile.value.country].filter(Boolean).join(' · ')}</p>
          <ProfessionalSections details={profile.value.professional_details} />
          <div className="row-actions"><Link to="/profile">Update my profile</Link>
            <button className="button secondary small" type="button" onClick={profile.reload}>Refresh preview</button></div>
        </details>
        <label>Cover letter<textarea name="coverLetter" rows={5} maxLength={5000} required /></label>
        <label>CV (PDF, up to 2 MB)<input name="cv" type="file" accept=".pdf,application/pdf" required /></label>
        <label className="check"><input type="checkbox" name="share" required /> Share this profile snapshot, cover letter and CV with the job poster.</label>
        <button className="button">{pending ? 'Sending application…' : 'Submit application'}</button>
      </fieldset>
      <Message error={error} />
    </form> : <Message error={profile.error} status="Loading profile preview…" />}
  </section>
}
