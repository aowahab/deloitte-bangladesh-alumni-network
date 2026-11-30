import { useEffect, useState, type FormEvent } from 'react'
import { Link, NavLink, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { api, useRemote } from './api'
import { Form, Message, Page, ProfessionalSections, formatDate, type ProfessionalProfile } from './pages'

type ThreadRow = {
  id: string; kind: 'direct' | 'application'; state: 'pending' | 'accepted' | 'declined'
  updated_at: string; updated_at_cursor: string; other_name: string; initiated_by_me: boolean; unread: boolean
  applied_by_me: boolean | null; job_id: string | null; job_title: string | null
  application_id: string | null; application_status: keyof typeof applicationStatuses | null
}
type ChatMessage = { id: string; content: string; created_at: string; mine: boolean; reported: boolean }
type Conversation = {
  state: ThreadRow['state']; other_id: string; other_name: string; initiated_by_me: boolean; blocked_by_me: boolean
  available: boolean; application_id: string | null; next: string | null; messages: ChatMessage[]
}
type Application = {
  id: string; title: string; organisation: string; status: keyof typeof applicationStatuses; created_at: string
  profile_snapshot: ProfessionalProfile; cover_letter: string; mine: boolean
}
const applicationStatuses = { submitted: 'Submitted', reviewing: 'Reviewing', shortlisted: 'Shortlisted', closed: 'Closed' }
const folders = [
  { id: 'chat', path: '/messages', label: 'Chats' },
  { id: 'requests', path: '/messages/requests', label: 'Message requests' },
  { id: 'applications', path: '/messages/applications', label: 'Job Applications' },
  { id: 'sent', path: '/messages/sent', label: 'My Applications' },
] as const
type Folder = typeof folders[number]['id']

function folderFor(thread: ThreadRow): Folder {
  if (thread.kind === 'application') return thread.applied_by_me ? 'sent' : 'applications'
  return thread.state === 'pending' ? 'requests' : 'chat'
}

function useRefresh<T>(path: string, setValue: (value: T) => void) {
  useEffect(() => {
    const controller = new AbortController()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void api<T>(path, undefined, controller.signal).then(setValue).catch(() => {})
      }
    }, 15000)
    return () => {
      controller.abort()
      window.clearInterval(interval)
    }
  }, [path, setValue])
}

export function Inbox() {
  const location = useLocation()
  const match = useMatch('/messages/thread/:id')
  const inbox = useRemote<ThreadRow[]>('/messages')
  const [older, setOlder] = useState<ThreadRow[]>([])
  const [reachedEnd, setReachedEnd] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState('')
  useRefresh('/messages', inbox.setValue)
  const rows = Array.from(new Map([...older, ...(inbox.value ?? [])].map(row => [row.id, row])).values())
    .sort((a, b) => b.updated_at_cursor.localeCompare(a.updated_at_cursor) || b.id.localeCompare(a.id))
  const selected = rows.find(item => item.id === match?.params.id)
  const folder = selected ? folderFor(selected) : folders.find(item => item.path === location.pathname)?.id ?? 'chat'
  const unread = (id: Folder) => rows.filter(item => folderFor(item) === id && item.unread).length
  const visibleRows = rows.filter(row => folderFor(row) === folder)

  async function showOlder() {
    const end = (older.length ? older : inbox.value)?.at(-1)
    if (!end) return
    setLoadingOlder(true)
    setOlderError('')
    try {
      const params = new URLSearchParams({ before: end.id, at: end.updated_at_cursor })
      const result = await api<ThreadRow[]>('/messages?' + params)
      setOlder(list => [...list, ...result])
      setReachedEnd(result.length < 100)
    } catch (error) {
      setOlderError((error as Error).message)
    } finally {
      setLoadingOlder(false)
    }
  }

  return <Page title="Messages">
    <nav className="section-tabs" aria-label="Message folders">
      {folders.map(item => <NavLink className={folder === item.id ? 'button' : 'button secondary'}
        aria-current={folder === item.id ? 'page' : undefined} end to={item.path} key={item.id}>
        {item.label}{unread(item.id) > 0 && <span className="unread-count" aria-label={unread(item.id) + ' unread'}>{unread(item.id)}</span>}
      </NavLink>)}
    </nav>
    <div className="inbox-grid">
      <aside aria-label="Conversations" className="thread-list">
        <h2>{folders.find(item => item.id === folder)?.label}</h2>
        <Link to="/directory">Find a member</Link>
        <Message error={inbox.error} status={inbox.loading && !rows.length ? 'Loading conversations…' : undefined} />
        {folder === 'applications'
          ? <ApplicationGroups rows={visibleRows} selected={selected?.id} />
          : <ThreadList rows={visibleRows} selected={selected?.id} />}
        {!inbox.loading && !visibleRows.length && !inbox.error && <p className="empty">
          {!reachedEnd && (inbox.value?.length ?? 0) >= 100 ? 'No matches in the conversations loaded so far.' : 'This folder is empty.'}
        </p>}
        {!reachedEnd && (inbox.value?.length ?? 0) >= 100 && <button className="button secondary small" type="button"
          disabled={loadingOlder} onClick={() => void showOlder()}>Older conversations</button>}
        <Message error={olderError} />
      </aside>
      {match?.params.id ? <ConversationView key={match.params.id} id={match.params.id}
        onChange={() => inbox.reload()} /> : <section className="thread-panel"><p>Select a conversation to open it.</p></section>}
    </div>
  </Page>
}

function ApplicationGroups({ rows, selected }: { rows: ThreadRow[]; selected?: string }) {
  const groups = new Map<string | null, ThreadRow[]>()
  for (const row of rows) {
    const group = groups.get(row.job_id)
    if (group) group.push(row)
    else groups.set(row.job_id, [row])
  }
  return <>{Array.from(groups, ([job, items]) => <section key={job}>
    <h3>{items[0].job_title}</h3><ThreadList rows={items} selected={selected} />
  </section>)}</>
}

function ThreadList({ rows, selected }: { rows: ThreadRow[]; selected?: string }) {
  return <ul className="thread-items">
    {rows.map(row => <li key={row.id}><Link to={'/messages/thread/' + row.id}
      aria-current={selected === row.id ? 'page' : undefined}>
      <strong>{row.other_name}{row.unread && <span className="unread-indicator">Unread</span>}</strong>
      <small>{row.job_title ? [row.job_title, row.application_status && applicationStatuses[row.application_status]].filter(Boolean).join(' · ')
        : row.state === 'pending' ? row.initiated_by_me ? 'Request sent' : 'Incoming request'
          : row.state === 'declined' ? 'Request declined' : formatDate(row.updated_at)}</small>
    </Link></li>)}
  </ul>
}

export function NewMessage() {
  const id = useMatch('/messages/new/:id')?.params.id
  return <NewMessageView key={id} id={id ?? ''} />
}

function NewMessageView({ id }: { id: string }) {
  const navigate = useNavigate()
  const profile = useRemote<ProfessionalProfile>('/members/' + id)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      const result = await api<{ id: string }>('/messages/start', { memberId: id, content: data.get('content') })
      void navigate('/messages/thread/' + result.id, { replace: true })
    } catch (err) { setError((err as Error).message) }
    finally { setPending(false) }
  }

  return <Page title="New message" narrow>
    <Link to="/messages">Back to messages</Link>
    {profile.value ? <form className="form panel" onSubmit={submit}>
      <fieldset disabled={pending}>
        <p>To <strong>{profile.value.full_name}</strong></p>
        <p className="page-intro">If this is your first message, the recipient can accept or decline the request. If you already have a conversation, it opens here.</p>
        <label>Message<textarea name="content" required maxLength={4000} rows={5} /></label>
        <button className="button">{pending ? 'Opening conversation…' : 'Send message request'}</button>
      </fieldset>
      <Message error={error} />
    </form> : <Message error={profile.error} status="Loading recipient…" />}
  </Page>
}

function ConversationView({ id, onChange }: { id: string; onChange: () => void }) {
  const path = '/messages/' + id
  const remote = useRemote<Conversation>(path)
  const [older, setOlder] = useState<ChatMessage[]>([])
  const [cursor, setCursor] = useState<string | null>()
  const [action, setAction] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [readThrough, setReadThrough] = useState('')
  useRefresh(path, remote.setValue)
  const room = remote.value
  const last = room?.messages.at(-1)?.id

  useEffect(() => {
    if (!last || last === readThrough) return
    let active = true
    void api(path + '/read', { through: last }).then(() => {
      if (active) setReadThrough(last)
    }).catch(() => {})
    return () => { active = false }
  }, [path, last, readThrough])

  async function update(request: string, data: object) {
    setAction(request)
    setActionError('')
    try {
      await api(request, data)
      remote.reload()
      onChange()
    } catch (err) { setActionError((err as Error).message) }
    finally { setAction(null) }
  }

  async function loadOlder(before: string) {
    setAction('older')
    setActionError('')
    try {
      const page = await api<Conversation>(path + '?before=' + encodeURIComponent(before))
      setOlder(existing => [...page.messages, ...existing])
      setCursor(page.next)
    } catch (err) { setActionError((err as Error).message) }
    finally { setAction(null) }
  }

  if (!room) return <section className="thread-panel"><Message error={remote.error} status="Opening conversation…" /></section>
  const before = cursor === undefined ? room.next : cursor
  const history = Array.from(new Map([...older, ...room.messages].map(message => [message.id, message])).values())
  const contactable = room.available && !room.blocked_by_me
  return <section className="thread-panel" aria-labelledby="conversation-title">
    <div className="thread-header">
      <h2 id="conversation-title">{room.other_name}</h2>
      <button className="button secondary small" type="button" disabled={Boolean(action)} onClick={() => void update('/messages/block', {
        memberId: room.other_id, active: !room.blocked_by_me,
      })}>{room.blocked_by_me ? 'Unblock member' : 'Block member'}</button>
    </div>
    <Message error={actionError || remote.error} />
    {room.application_id && <ApplicationCard key={room.application_id} id={room.application_id} onChange={onChange} />}
    {room.state === 'pending' && (room.initiated_by_me
      ? <p role="status">Your message request is awaiting acceptance.</p>
      : <div className="row-actions">
        <button className="button" type="button" disabled={!contactable || Boolean(action)} onClick={() => void update(path + '/decision', { state: 'accepted' })}>Accept request</button>
        <button className="button secondary" type="button" disabled={!contactable || Boolean(action)} onClick={() => void update(path + '/decision', { state: 'declined' })}>Decline request</button>
      </div>)}
    {room.state === 'declined' && <p role="status">This message request was declined.</p>}
    {before && <button className="button secondary small" type="button" disabled={Boolean(action)}
      onClick={() => void loadOlder(before)}>Older messages</button>}
    <ol className="chat-messages" aria-label="Message history">
      {history.map(message => <li className={message.mine ? 'chat-bubble mine' : 'chat-bubble'} key={message.id}>
        <strong>{message.mine ? 'You' : room.other_name}</strong>
        <p className="preserve">{message.content}</p>
        <time dateTime={message.created_at}>{formatDate(message.created_at)}</time>
        {!message.mine && <ReportMessage message={message} path={path} />}
      </li>)}
    </ol>
    {!contactable && <p role="status">This conversation is unavailable for new messages.</p>}
    {contactable && room.state === 'accepted' && <Form endpoint={path + '/send'} button="Send message"
      onSaved={() => { remote.reload(); onChange() }}>
      <label>Write a message<textarea name="content" required maxLength={4000} rows={2} /></label>
    </Form>}
  </section>
}

function ReportMessage({ message, path }: { message: ChatMessage; path: string }) {
  const [reported, setReported] = useState(message.reported)
  if (reported) return <p className="report-status" role="status">Report submitted.</p>
  return <details className="report-form"><summary>Report message</summary>
    <Form endpoint={path + '/report'} button="Send report" onSaved={() => setReported(true)}>
      <input name="messageId" type="hidden" value={message.id} />
      <label>Reason<textarea name="reason" required maxLength={500} rows={2} /></label>
    </Form>
  </details>
}

function ApplicationCard({ id, onChange }: { id: string; onChange: () => void }) {
  const path = '/jobs/applications/' + id
  const remote = useRemote<Application>(path)
  const value = remote.value
  if (!value) return <Message error={remote.error} status="Loading application…" />
  const profile = value.profile_snapshot
  return <section className="application-card">
    <h3>{value.title} · {value.organisation}</h3>
    <p><span className="category-label">{applicationStatuses[value.status]}</span> <time dateTime={value.created_at}>{formatDate(value.created_at)}</time></p>
    <details open><summary>Application package</summary>
      <h3>{profile.full_name}</h3>
      <p>{[profile.current_designation, profile.current_organisation, profile.city, profile.country].filter(Boolean).join(' · ')}</p>
      <ProfessionalSections details={profile.professional_details} />
      <h3>Cover letter</h3><p className="preserve">{value.cover_letter}</p>
      <a href={'/api' + path + '/cv'} download>Download CV (PDF)</a>
    </details>
    {value.mine && <Form endpoint={path + '/status'} button="Update status" success="Application status updated." reset={false}
      onSaved={() => { remote.reload(); onChange() }}>
      <label>Application status<select name="status" defaultValue={value.status}>
        {Object.entries(applicationStatuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>
    </Form>}
  </section>
}
