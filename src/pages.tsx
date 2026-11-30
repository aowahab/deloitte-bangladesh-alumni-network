import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, useRemote, type User } from './api'
import { eventCalendar } from './calendar'

type Item = { id: string }
type AuditEntry = Item & { action: string; resource_type: string; resource_id: string | null; created_at: string; actor_name: string | null }
type AuditPage = { items: AuditEntry[]; next: string | null }
type Member = Item & {
  full_name: string; current_organisation: string | null; current_designation: string | null
  city: string | null; country: string | null
}
const postCategories = { update: 'Personal update', achievement: 'Achievement', promotion: 'Promotion', life_event: 'Life event' }
type PostCategory = keyof typeof postCategories
type Post = Item & { content: string; full_name: string; created_at: string; category: PostCategory; profile_id: string | null }
type MessageReport = Item & { reason: string; created_at: string; content: string; sender_name: string }
export const professionalSections = [
  ['experience', 'Work experience'], ['articleship', 'Articleship'], ['education', 'Education'],
  ['qualifications', 'Qualifications'], ['skills', 'Skills'], ['achievements', 'Achievements'],
] as const
export type ProfessionalDetails = Partial<Record<(typeof professionalSections)[number][0], string[]>> & { about?: string | null }
export type ProfessionalProfile = Omit<Member, 'id'> & { professional_details: ProfessionalDetails }
type Job = Item & { title: string; organisation: string; location: string | null; application_url: string | null; deadline: string | null; description?: string | null; easy_apply?: boolean }
type Event = Item & { title: string; description: string; starts_at: string; ends_at: string | null; location: string | null }
type Announcement = Item & { title: string; content: string; created_at: string }
type CommitteeMember = { name: string; role: string }
type ReportReason = 'harassment' | 'spam' | 'privacy' | 'other'
type Report = Item & { reason: ReportReason; details: string | null; created_at: string; content: string; author_name: string }
const affiliations = {
  current_employee: 'Current employee',
  former_employee: 'Former employee',
  current_articled_student: 'Current articled student',
  former_articled_student: 'Former articled student',
}
type Affiliation = keyof typeof affiliations
type ApplicationDetails = { affiliation: Affiliation; startYear: number; endYear: number | null; role: string; note: string | null }
type ApplicationStatus = { full_name: string; decision: 'pending' | 'approved' | 'rejected'; submitted_at: string | null }
type Queue = { registrations: (Item & { full_name: string; email: string; application: ApplicationDetails | null })[]; posts: Post[]; jobs: Job[]; reports: Report[]; messageReports: MessageReport[] }

const reportLabels: Record<ReportReason, string> = {
  harassment: 'Harassment or abuse',
  spam: 'Spam or misleading content',
  privacy: 'Privacy concern',
  other: 'Other',
}

export function Page({ title, children, narrow = false }: { title: string; children: ReactNode; narrow?: boolean }) {
  return <section className={narrow ? 'page narrow' : 'page'}><h1>{title}</h1>{children}</section>
}

export function Message({ error, status }: { error?: string; status?: string }) {
  return error ? <p className="message" role="alert">{error}</p> : status ? <p className="message" role="status">{status}</p> : null
}

export function Results<T extends Item>({ data, empty, render }: {
  data: { value?: T[]; loading: boolean; error: string }
  empty: string
  render: (item: T) => ReactNode
}) {
  if (data.loading || data.error) return <Message error={data.error} status="Loading…" />
  if (!data.value?.length) return <p className="empty">{empty}</p>
  return <ul className="results">{data.value.map(item => <li key={item.id}>{render(item)}</li>)}</ul>
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function instant(value: FormDataEntryValue | undefined) {
  if (typeof value !== 'string' || !value) return ''
  return new Date(value).toISOString()
}

export function Form({ endpoint, children, button, success, onSaved, dates = [], reset = true }: {
  endpoint: string
  children?: ReactNode
  button: string
  success?: string
  onSaved?: (data: Record<string, unknown>, result: { applicationRequired?: boolean }) => void | Promise<void>
  dates?: string[]
  reset?: boolean
}) {
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data: Record<string, unknown> = Object.fromEntries(new FormData(form))
    setPending(true)
    setError('')
    setStatus('')
    try {
      for (const key of dates) data[key] = instant(typeof data[key] === 'string' ? data[key] : undefined)
      if (data.visible === 'on') data.visible = true
      const result = await api<{ applicationRequired?: boolean }>(endpoint, data)
      if (reset) form.reset()
      setStatus(success ?? '')
      await onSaved?.(data, result)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  return <form className="form panel" onSubmit={submit}>
    <fieldset disabled={pending}>
      {children}
      <button type="submit" className="button">{pending ? 'Submitting…' : button}</button>
    </fieldset>
    <Message error={error} status={status} />
  </form>
}

export function Account({ mode, onSignIn }: { mode: 'register' | 'signin'; onSignIn?: () => void }) {
  const navigate = useNavigate()
  const registering = mode === 'register'
  const mail = useRemote<{ enabled: boolean }>('/account-email')
  const verifyOnRegister = registering && mail.value?.enabled
  return <Page title={registering ? 'Join the network' : 'Sign in'} narrow>
    <p className="page-intro">{registering
      ? verifyOnRegister
        ? 'Verify your email with a code first. Then set your password and complete your membership application.'
        : 'Membership is open to current and former NUFHAS colleagues. The alumni team will review your request.'
      : 'Access the member directory, community feed, jobs and event registration.'}</p>
    {registering && mail.loading ? <Message status="Loading registration…" /> : <Form key={mode} endpoint={'/' + mode} button={registering ? 'Submit for verification' : 'Sign in'}
      success={registering ? verifyOnRegister ? 'Check your inbox for a code, then open Verify email to enter it. The code expires in 5 minutes.' : 'If this email is eligible for a new registration, the alumni team will review it.' : undefined}
      onSaved={verifyOnRegister ? data => {
        void navigate('/verify-email', { state: { registrationEmail: data.email } })
      } : (_data, result) => {
        if (result.applicationRequired) void navigate('/application', { replace: true })
        else onSignIn?.()
      }}>
      {registering && <label>Full name<input required name="name" maxLength={120} autoComplete="name" /></label>}
      <label>Email address<input required type="email" name="email" maxLength={254} autoComplete={registering ? 'email' : 'username'} /></label>
      {!verifyOnRegister && <label>Password<input required name="password" type="password" minLength={registering ? 12 : undefined} maxLength={128}
        autoComplete={registering ? 'new-password' : 'current-password'} /></label>}
    </Form>}
    {mail.value?.enabled && <p className="row-actions">
      <Link to="/verify-email">Verify email</Link>
      {!registering && <Link to="/reset-password">Forgot password?</Link>}
    </p>}
    <p><Link to={registering ? '/signin' : '/register'}>{registering ? 'Already a member? Sign in' : 'Register for membership'}</Link></p>
  </Page>
}

export function AccountEmail({ purpose }: { purpose: 'verify' | 'reset' }) {
  const navigate = useNavigate()
  const [token] = useState(() => window.location.hash.slice(1))
  const [complete, setComplete] = useState(false)
  const verifying = purpose === 'verify'
  const location = useLocation()
  const initialEmail = typeof location.state?.registrationEmail === 'string' ? location.state.registrationEmail : ''
  const mail = useRemote<{ enabled: boolean }>('/account-email')
  function finish() {
    if (verifying) {
      void navigate('/set-password', { replace: true })
      return
    }
    window.history.replaceState(null, '', window.location.pathname)
    setComplete(true)
  }
  return <Page title={verifying ? 'Verify your email' : 'Reset your password'} narrow>
    {complete ? <p role="status">{verifying ? 'Email verified and password set.' : 'Password reset.'} <Link to="/signin">Sign in</Link></p> :
      /^[a-f0-9]{64}$/.test(token) ? <><Form endpoint={verifying ? '/email/verify-otp' : '/email/redeem'}
        button={verifying ? 'Verify email' : 'Save new password'} onSaved={finish}>
        <input type="hidden" name="token" value={token} />
        {!verifying && <>
          <input type="hidden" name="purpose" value="reset" />
          <label>New password<input required type="password" name="password" minLength={12} maxLength={128} autoComplete="new-password" /></label>
        </>}
      </Form><p><Link to={verifying ? '/verify-email' : '/reset-password'}>{verifying ? 'Request a code' : 'Request a new link'}</Link></p></> : <>
        {token && <Message error="This link is invalid. Request a new email below." />}
        {mail.loading ? <Message status="Checking email availability…" /> : mail.value?.enabled ? <>
          {verifying && <>
            <p className="page-intro">Enter the six-digit code sent to your email. It expires after 5 minutes. Check your Spam or Junk folder if you do not see the email.</p>
            <Form endpoint="/email/verify-otp" button="Verify email" onSaved={finish}>
              <label>Email address<input required type="email" name="email" maxLength={254} autoComplete="email" defaultValue={initialEmail} /></label>
              <label>Verification code<input required name="token" inputMode="numeric" autoComplete="one-time-code"
                minLength={6} maxLength={6} pattern="[0-9]{6}" /></label>
            </Form>
          </>}
          <Form endpoint="/email/request" button={verifying ? 'Send a new code' : 'Send reset email'}
            success={verifying
              ? 'If this address is eligible, check your inbox. You can request another code after 70 seconds.'
              : 'If this address is eligible, check your inbox. A new link can be requested after ten minutes.'}>
            <input type="hidden" name="purpose" value={purpose} />
            <label>Email for {verifying ? 'a new code' : 'password reset'}<input required type="email" name="email" maxLength={254} autoComplete="email" defaultValue={initialEmail} /></label>
          </Form>
        </> : <p role="status">Account email is unavailable. <Link to="/contact">Contact the alumni team</Link>.</p>}
      </>}
  </Page>
}

export function SetPassword() {
  const navigate = useNavigate()
  const setup = useRemote<{ ok: true }>('/email/password-setup')
  return <Page title="Set password" narrow>
    {setup.loading ? <Message status="Checking email verification…" /> : setup.error ? <>
      <Message error={setup.error} />
      <p><Link to="/verify-email">Verify your email</Link></p>
    </> : setup.value && <>
      <p className="page-intro">Your email code has been verified. Choose a password of at least 12 characters to continue.</p>
      <Form endpoint="/email/password-setup" button="Set password and continue" onSaved={(_data, result) => {
        void navigate(result.applicationRequired ? '/application' : '/signin', { replace: true })
      }}>
        <label>New password<input required type="password" name="password" minLength={12} maxLength={128} autoComplete="new-password" /></label>
        <label>Confirm password<input required type="password" name="confirmPassword" minLength={12} maxLength={128} autoComplete="new-password" /></label>
      </Form>
      <p><Link to="/verify-email">Request another verification code</Link></p>
    </>}
  </Page>
}

export function MembershipApplication() {
  const navigate = useNavigate()
  const application = useRemote<ApplicationStatus>('/application')
  const [affiliation, setAffiliation] = useState('')
  const [error, setError] = useState('')
  const value = application.value
  const currentYear = new Date().getFullYear()

  async function leave() {
    try {
      await api('/signout', {})
      void navigate('/', { replace: true })
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return <Page title="Membership application" narrow>
    <Message error={error} />
    {application.loading ? <Message status="Loading your application…" /> : application.error ? <>
      <Message error={application.error} />
      <p><Link to="/signin">Sign in to continue</Link></p>
    </> : value && <>
      <ol className="application-steps" aria-label="Membership progress">
        <li>Email verified</li>
        <li aria-current={!value.submitted_at ? 'step' : undefined}>{value.submitted_at ? 'Application submitted' : 'Complete application'}</li>
        <li aria-current={value.submitted_at && value.decision === 'pending' ? 'step' : undefined}>
          {value.decision === 'approved' ? 'Approved' : value.decision === 'rejected' ? 'Not approved' : 'Admin review'}
        </li>
      </ol>
      {value.decision === 'approved' ? <>
        <p className="page-intro">Your application was approved. Sign in to open the member hub.</p>
        <Link className="button" to="/signin">Sign in</Link>
      </> : value.decision === 'rejected' ? <>
        <p className="page-intro">Your application was not approved. Contact the alumni team if you have a question.</p>
        <Link to="/contact">Contact the alumni team</Link>
      </> : value.submitted_at ? <>
        <p className="page-intro">Your application was submitted on {formatDate(value.submitted_at)} and is awaiting review.</p>
        <button className="button secondary" type="button" onClick={application.reload}>Check status</button>
      </> : <>
        <p className="page-intro">{value.full_name}, tell us how you were part of NUFHAS so the alumni team can review your membership.</p>
        <Form endpoint="/application" button="Submit membership application" onSaved={() => application.reload()}>
          <label>Relationship with NUFHAS<select name="affiliation" required value={affiliation}
            onChange={event => setAffiliation(event.target.value)}>
            <option value="">Select your relationship</option>
            {Object.entries(affiliations).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Start year<input name="startYear" required type="number" min={1900} max={currentYear} step={1} /></label>
          {affiliation.startsWith('former_') && <label>End year<input name="endYear" required type="number" min={1900} max={currentYear} step={1} /></label>}
          <label>Role or department at NUFHAS<input name="role" maxLength={120} required /></label>
          <label>Additional context for the reviewer (optional)<textarea name="note" maxLength={1000} rows={3} /></label>
          <p className="page-intro">These details are for membership review. Leave out staff IDs, client names and confidential documents.</p>
          <label className="check"><input type="checkbox" name="confirm" required /> I confirm these details are accurate.</label>
        </Form>
      </>}
      <p><button className="button secondary" type="button" onClick={() => void leave()}>Sign out of application</button></p>
    </>}
  </Page>
}

export function AuditHistory() {
  const [cursor, setCursor] = useState<string | null>(null)
  return <Page title="Audit history">
    <p className="page-intro">Review recorded registration, moderation, publishing and account decisions.</p>
    <p><Link to="/admin">Back to admin dashboard</Link></p>
    <AuditEntries key={cursor ?? 'latest'} cursor={cursor} onPage={setCursor} />
  </Page>
}

function AuditEntries({ cursor, onPage }: { cursor: string | null; onPage: (value: string | null) => void }) {
  const page = useRemote<AuditPage>('/admin/audit' + (cursor ? '?before=' + encodeURIComponent(cursor) : ''))
  return <>
    <Results data={{ ...page, value: page.value?.items }} empty="No audit entries." render={entry => <>
      <h2>{entry.action.replaceAll('_', ' ')} · {entry.resource_type.replaceAll('_', ' ')}</h2>
      <p>{entry.actor_name ?? 'Unknown actor'}</p>
      {entry.resource_id && <p>Record ID <code>{entry.resource_id}</code></p>}
      <time dateTime={entry.created_at}>{formatDate(entry.created_at)}</time>
    </>} />
    <div className="row-actions">
      {cursor && <button className="button secondary" onClick={() => onPage(null)}>Newest entries</button>}
      {page.value?.next && <button className="button" onClick={() => onPage(page.value?.next ?? null)}>Older entries</button>}
      {page.error && <button className="button" onClick={page.reload}>Retry</button>}
    </div>
  </>
}

export function AdminSetup() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [complete, setComplete] = useState(false)
  return <Page title="Set up administrator access" narrow>
    {complete ? <p role="status">Password saved. <Link to="/signin">Sign in</Link></p> :
      /^[a-f0-9]{64}$/.test(token)
        ? <Form endpoint="/admin-setup" button="Set password" onSaved={() => {
          window.history.replaceState(null, '', window.location.pathname)
          setComplete(true)
        }}>
          <input type="hidden" name="token" value={token} />
          <label>New password<input required name="password" type="password" minLength={12} maxLength={128}
            autoComplete="new-password" /></label>
        </Form>
        : <p role="alert">This setup link is invalid or expired.</p>}
  </Page>
}

export function Profile() {
  const profile = useRemote<ProfessionalProfile & {
    directory_visible: boolean; privacy: { about?: boolean; career?: boolean; skills?: boolean }
  }>('/profile')
  const value = profile.value
  return <Page title="My profile" narrow>
    {value ? <Form endpoint="/profile" button="Save profile" success="Profile saved." reset={false}>
      <label>Full name<input name="name" defaultValue={value.full_name} required maxLength={120} /></label>
      <label>Organisation<input name="organisation" defaultValue={value.current_organisation ?? ''} maxLength={120} /></label>
      <label>Designation<input name="designation" defaultValue={value.current_designation ?? ''} maxLength={120} /></label>
      <label>City<input name="city" defaultValue={value.city ?? ''} maxLength={100} /></label>
      <label>Country<input name="country" defaultValue={value.country ?? ''} maxLength={100} /></label>
      <h2>Professional details</h2>
      <label>About<textarea name="about" rows={4} maxLength={2000} defaultValue={value.professional_details.about ?? ''} /></label>
      <p className="page-intro">Use one line per entry. For work or education, include the role, organisation and years.</p>
      {professionalSections.map(([key, label]) => <label key={key}>{label}
        <textarea name={key} rows={2} maxLength={2500} defaultValue={value.professional_details[key]?.join('\n') ?? ''} />
      </label>)}
      <h2>Profile visibility</h2>
      <input name="profilePrivacy" type="hidden" value="on" />
      <label className="check"><input type="checkbox" name="visible" defaultChecked={value.directory_visible} /> List my name, current role, organisation and location in the verified member directory</label>
      <label className="check"><input type="checkbox" name="showAbout" defaultChecked={value.privacy.about} /> Show About on my member profile</label>
      <label className="check"><input type="checkbox" name="showCareer" defaultChecked={value.privacy.career} /> Show experience, articleship, education and qualifications on my member profile</label>
      <label className="check"><input type="checkbox" name="showSkills" defaultChecked={value.privacy.skills} /> Show skills and achievements on my member profile</label>
    </Form> : <Message error={profile.error} status="Loading…" />}
  </Page>
}

export function ProfessionalSections({ details }: { details: ProfessionalDetails }) {
  return <>
    {details.about && <section><h3>About</h3><p className="preserve">{details.about}</p></section>}
    {professionalSections.map(([key, label]) => details[key]?.length ? <section key={key}>
      <h3>{label}</h3><ul className={key === 'skills' ? 'skill-list' : 'profile-entries'}>
        {details[key].map((line, index) => <li key={index}>{line}</li>)}
      </ul>
    </section> : null)}
  </>
}

export function MemberProfile({ selfId }: { selfId: string }) {
  const { id } = useParams()
  return <MemberProfileDetails key={id} id={id ?? ''} selfId={selfId} />
}

function MemberProfileDetails({ id, selfId }: { id: string; selfId: string }) {
  const profile = useRemote<ProfessionalProfile>('/members/' + id)
  const value = profile.value
  return <Page title={value?.full_name ?? 'Member profile'}>
    <Link to="/directory">Back to directory</Link>
    {value ? <article className="panel professional-profile">
      <p>{[value.current_designation, value.current_organisation].filter(Boolean).join(' · ')}</p>
      <p>{[value.city, value.country].filter(Boolean).join(', ')}</p>
      {id === selfId ? <Link className="button" to="/profile">Edit profile</Link>
        : <Link className="button" to={'/messages/new/' + id}>Message</Link>}
      <ProfessionalSections details={value.professional_details} />
    </article> : <Message error={profile.error} status="Loading member profile…" />}
  </Page>
}

export function Directory() {
  const [search, setSearch] = useState('')
  const path = '/directory?q=' + encodeURIComponent(search)
  return <Page title="Member directory">
    <form className="form panel" role="search" onSubmit={event => {
      event.preventDefault()
      setSearch(String(new FormData(event.currentTarget).get('q') ?? '').trim())
    }}>
      <label>Search by name, organisation, role, or location<input name="q" type="search" maxLength={100} /></label>
      <button className="button">Search</button>
    </form>
    <DirectoryResults key={path} path={path} />
  </Page>
}

function DirectoryResults({ path }: { path: string }) {
  const members = useRemote<Member[]>(path)
  return <Results data={members} empty="No matching profiles." render={member => <>
    <h2><Link to={'/members/' + member.id}>{member.full_name}</Link></h2>
    <p>{[member.current_designation, member.current_organisation].filter(Boolean).join(' · ')}</p>
    <p>{[member.city, member.country].filter(Boolean).join(', ')}</p>
  </>} />
}

export function Feed() {
  const [category, setCategory] = useState('')
  const events = useRemote<Event[]>('/events')
  const announcements = useRemote<Announcement[]>('/announcements')
  return <section className="page community-page">
    <div className="community-columns">
      <aside className="community-sidebar" aria-label="Community shortcuts">
        <h2>Alumni network</h2>
        <Link to="/members">Member Hub</Link><Link to="/directory">Member directory</Link>
        <Link to="/messages">Messages</Link><Link to="/jobs">Jobs</Link><Link to="/profile">Edit profile</Link>
      </aside>
      <section className="community-main" aria-labelledby="feed-title">
        <h1 id="feed-title">Community feed</h1>
        <Form endpoint="/feed" button="Submit post" success="Your post is awaiting review.">
          <label>Post category<select name="category">
            {Object.entries(postCategories).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Share an update<textarea name="content" required maxLength={5000} rows={4} /></label>
        </Form>
        <label className="feed-filter">Filter posts<select value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">All posts</option>
          {Object.entries(postCategories).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <FeedPosts key={category} category={category} />
      </section>
      <aside className="community-sidebar" aria-label="Network updates">
        <h2>Upcoming events</h2>
        {events.value?.slice(0, 3).map(event => <Link key={event.id} to="/events">{event.title}</Link>)}
        {!events.value?.length && <p>{events.error ? 'Events unavailable.' : events.loading ? 'Loading events…' : 'No upcoming events.'}</p>}
        <Link to="/events">All events</Link>
        <h2>Announcements</h2>
        {announcements.value?.slice(0, 3).map(notice => <Link key={notice.id} to="/announcements">{notice.title}</Link>)}
        {!announcements.value?.length && <p>{announcements.error ? 'Announcements unavailable.' : announcements.loading ? 'Loading announcements…' : 'No announcements yet.'}</p>}
        <Link to="/announcements">All announcements</Link>
      </aside>
    </div>
  </section>
}

function FeedPosts({ category }: { category: string }) {
  const posts = useRemote<(Post & { mine: boolean; reported: boolean })[]>('/feed' + (category ? '?category=' + category : ''))
  return <Results data={posts} empty="No published posts yet." render={post => <>
      <div className="post-header"><span className="member-avatar" aria-hidden="true">{post.full_name.slice(0, 1)}</span><div>
        <h2>{post.profile_id ? <Link to={'/members/' + post.profile_id}>{post.full_name}</Link> : post.full_name}</h2>
        <time dateTime={post.created_at}>{formatDate(post.created_at)}</time>
      </div><span className="category-label">{postCategories[post.category]}</span></div>
      <p className="preserve">{post.content}</p>
      {!post.mine && <PostReport key={post.id} postId={post.id} reported={post.reported} />}
    </>} />
}

function PostReport({ postId, reported }: { postId: string; reported: boolean }) {
  const [submitted, setSubmitted] = useState(false)
  const [reason, setReason] = useState<ReportReason | ''>('')
  if (reported || submitted) return <p className="report-status" role="status">Report submitted.</p>
  return <details className="report-form">
    <summary>Report post</summary>
    <Form endpoint={'/feed/' + postId + '/report'} button="Send report" onSaved={() => setSubmitted(true)}>
      <label>Reason<select name="reason" required value={reason} onChange={event => setReason(event.target.value as ReportReason)}>
        <option value="">Select a reason</option>
        {Object.entries(reportLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Details {reason !== 'other' && '(optional)'}<textarea name="details" maxLength={1000} rows={3} required={reason === 'other'} /></label>
    </Form>
  </details>
}

function JobLink({ url }: { url: string | null }) {
  if (!url?.startsWith('https://')) return null
  return <a href={url} rel="noreferrer">View application</a>
}

export function Announcements() {
  const announcements = useRemote<Announcement[]>('/announcements')
  return <Page title="Announcements"><Results data={announcements} empty="No announcements yet." render={item => <>
    <h2>{item.title}</h2><time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
    <p className="preserve">{item.content}</p>
  </>} /></Page>
}

function downloadEvent(event: Event) {
  const url = URL.createObjectURL(new Blob([eventCalendar(event)], { type: 'text/calendar;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'nufhas-alumni-event.ics'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Events({ user }: { user: User | null }) {
  return <Page title="Upcoming events"><EventList key={user?.id ?? 'guest'} signedIn={Boolean(user)} /></Page>
}

function EventList({ signedIn }: { signedIn: boolean }) {
  const events = useRemote<Event[]>('/events')
  const rsvps = useRemote<Item[]>(signedIn ? '/rsvps' : null)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function rsvp(id: string, attending: boolean) {
    setPending(id)
    setError('')
    setStatus('')
    try {
      await api('/events/' + id + '/rsvp', { attending })
      rsvps.setValue(attending ? [...(rsvps.value ?? []), { id }] : rsvps.value?.filter(item => item.id !== id))
      setStatus(attending ? 'RSVP confirmed.' : 'RSVP cancelled.')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(null)
    }
  }

  return <>
    <Message error={error || rsvps.error} status={status} />
    <Results data={events} empty="No upcoming events." render={event => {
      const attending = rsvps.value?.some(item => item.id === event.id) ?? false
      return <>
        <h2>{event.title}</h2>
        <p><time dateTime={event.starts_at}>{formatDate(event.starts_at)}</time>
          {event.ends_at && <> – <time dateTime={event.ends_at}>{formatDate(event.ends_at)}</time></>}</p>
        {event.location && <p>{event.location}</p>}
        <p className="preserve">{event.description}</p>
        <div className="row-actions event-actions">
          {signedIn
            ? <button className="button" disabled={Boolean(pending) || !rsvps.value}
              onClick={() => void rsvp(event.id, !attending)}>{pending === event.id ? 'Updating…' : attending ? 'Cancel RSVP' : 'RSVP'}</button>
            : <Link className="button" to="/signin" state={{ returnTo: '/events' }}>Sign in to RSVP</Link>}
          <button className="button secondary" type="button" onClick={() => downloadEvent(event)}>Add to calendar</button>
        </div>
      </>
    }} />
  </>
}

export function Committee() {
  const roster = useRemote<CommitteeMember[]>('/committee')
  return <Page title="Executive Committee">
    {(roster.loading || roster.error) && <Message error={roster.error} status="Loading…" />}
    {roster.value && (roster.value.length ? <ul className="results">
      {roster.value.map((member, index) => <li key={index}><h2>{member.name}</h2><p>{member.role}</p></li>)}
    </ul> : <p className="empty">No committee roster has been published yet.</p>)}
  </Page>
}

function CommitteeEditor() {
  const roster = useRemote<CommitteeMember[]>('/committee')
  if (!roster.value) return <>
    <Message status="Loading committee…" error={roster.error} />
    {roster.error && <button className="button" onClick={roster.reload}>Retry</button>}
  </>
  return <CommitteeForm initialRoster={roster.value} />
}

function CommitteeForm({ initialRoster }: { initialRoster: CommitteeMember[] }) {
  const [members, setMembers] = useState(initialRoster)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    setStatus('')
    try {
      await api('/admin/committee', { members })
      setStatus(members.length ? 'Committee roster published.' : 'Committee roster cleared.')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  function update(index: number, property: keyof CommitteeMember, value: string) {
    setMembers(rows => rows.map((row, rowIndex) => rowIndex === index ? { ...row, [property]: value } : row))
    setStatus('')
  }

  return <form className="form panel" onSubmit={publish}>
    <fieldset disabled={pending}>
      {members.map((member, index) => <fieldset key={index} className="committee-row">
        <legend>Committee member {index + 1}</legend>
        <label>Name<input required value={member.name} maxLength={120}
          onChange={event => update(index, 'name', event.target.value)} /></label>
        <label>Position<input required value={member.role} maxLength={120}
          onChange={event => update(index, 'role', event.target.value)} /></label>
        <button type="button" className="button secondary" onClick={() => {
          setMembers(rows => rows.filter((_, rowIndex) => rowIndex !== index))
          setStatus('')
        }}>Remove member {index + 1}</button>
      </fieldset>)}
      <div className="row-actions">
        <button type="button" className="button secondary" disabled={members.length >= 30} onClick={() => {
          setMembers(rows => [...rows, { name: '', role: '' }])
          setStatus('')
        }}>Add member</button>
        <button className="button">{pending ? 'Publishing…' : 'Publish roster'}</button>
      </div>
    </fieldset>
    <Message status={status} error={error} />
  </form>
}

export function Admin() {
  const queue = useRemote<Queue>('/admin/queue')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function moderate(type: keyof Queue, id: string, state: string) {
    setPending(true)
    setError('')
    setStatus('')
    try {
      await api('/admin/' + (type === 'messageReports' ? 'message-reports' : type) + '/' + id, { state })
      queue.reload()
      setStatus('Decision saved.')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  function actions(type: keyof Queue, id: string, approve: string, reject: string) {
    return <div className="row-actions">
      <button className="button" disabled={pending || queue.loading} onClick={() => void moderate(type, id, approve)}>{approve === 'published' ? 'Publish' : 'Approve'}</button>
      <button className="button secondary" disabled={pending || queue.loading} onClick={() => void moderate(type, id, reject)}>{reject === 'removed' ? 'Remove' : 'Reject'}</button>
    </div>
  }

  return <Page title="Admin dashboard">
    <p><Link to="/admin/audit">View audit history</Link></p>
    <Message error={error || queue.error} status={status || (queue.loading ? 'Loading review queue…' : undefined)} />
    {queue.value && <>
      <h2>Registration requests</h2>
      <Results data={{ ...queue, value: queue.value.registrations }} empty="No registrations awaiting review." render={member => <>
        <h3>{member.full_name}</h3><p>{member.email}</p>
        {member.application && <dl className="application-details">
          <dt>Affiliation</dt><dd>{affiliations[member.application.affiliation]}</dd>
          <dt>Years at NUFHAS</dt><dd>{member.application.startYear}–{member.application.endYear ?? 'present'}</dd>
          <dt>Role or department</dt><dd>{member.application.role}</dd>
          {member.application.note && <><dt>Additional context</dt><dd className="preserve">{member.application.note}</dd></>}
        </dl>}
        {actions('registrations', member.id, 'approved', 'rejected')}
      </>} />
      <h2>Pending posts</h2>
      <Results data={{ ...queue, value: queue.value.posts }} empty="No posts awaiting review." render={post => <>
        <p className="preserve">{post.content}</p>{actions('posts', post.id, 'published', 'removed')}
      </>} />
      <h2>Reported posts</h2>
      <Results data={{ ...queue, value: queue.value.reports }} empty="No open reports." render={report => <>
        <h3>{reportLabels[report.reason]}</h3>
        <p>Post by {report.author_name}</p>
        <blockquote className="preserve report-quote">{report.content}</blockquote>
        {report.details && <p className="preserve">{report.details}</p>}
        <time dateTime={report.created_at}>{formatDate(report.created_at)}</time>
        <div className="row-actions">
          <button className="button" disabled={pending || queue.loading} onClick={() => void moderate('reports', report.id, 'hidden')}>Hide post</button>
          <button className="button secondary" disabled={pending || queue.loading} onClick={() => void moderate('reports', report.id, 'dismissed')}>Dismiss report</button>
        </div>
      </>} />
      <h2>Reported messages</h2>
      <Results data={{ ...queue, value: queue.value.messageReports }} empty="No open message reports." render={report => <>
        <h3>Message from {report.sender_name}</h3><p>{report.reason}</p>
        <blockquote className="preserve report-quote">{report.content}</blockquote>
        <time dateTime={report.created_at}>{formatDate(report.created_at)}</time>
        <div className="row-actions"><button className="button secondary" type="button" disabled={pending || queue.loading}
          onClick={() => void moderate('messageReports', report.id, 'resolved')}>Mark reviewed</button></div>
      </>} />
      <h2>Pending jobs</h2>
      <Results data={{ ...queue, value: queue.value.jobs }} empty="No jobs awaiting review." render={job => <>
        <h3>{job.title}</h3><p>{job.organisation}</p><JobLink url={job.application_url} />
        {job.easy_apply && <p>Easy Apply enabled</p>}{job.description && <p className="preserve">{job.description}</p>}
        {actions('jobs', job.id, 'approved', 'rejected')}
      </>} />
    </>}
    <h2>Executive Committee</h2>
    <CommitteeEditor />
    <h2>Publish an event</h2>
    <Form endpoint="/admin/events" button="Publish event" success="Event published." dates={['start', 'end']}>
      <label>Title<input name="title" required maxLength={160} /></label>
      <label>Description<textarea name="description" required maxLength={5000} rows={4} /></label>
      <label>Start time<input name="start" type="datetime-local" required /></label>
      <label>End time<input name="end" type="datetime-local" /></label>
      <label>Location<input name="location" maxLength={160} /></label>
      <label>Capacity<input name="capacity" type="number" min={1} max={100000} /></label>
    </Form>
    <h2>Publish an announcement</h2>
    <Form endpoint="/admin/announcements" button="Publish announcement" success="Announcement published.">
      <label>Title<input name="title" required maxLength={160} /></label>
      <label>Announcement<textarea name="content" required maxLength={5000} rows={4} /></label>
    </Form>
  </Page>
}
