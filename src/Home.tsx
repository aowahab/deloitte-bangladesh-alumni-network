import { ArrowDownRight, ArrowRight, BriefcaseBusiness, CalendarDays, Megaphone, UsersRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useRemote, type User } from './api'

const features = [
  { title: 'Member directory', action: 'Browse members', description: 'Find alumni by name, organisation or location. Choose which details you share.', href: '/directory', icon: UsersRound },
  { title: 'Career opportunities', action: 'Explore jobs', description: 'Discover roles shared by fellow alumni, or submit an opening from your organisation.', href: '/jobs', icon: BriefcaseBusiness },
  { title: 'Alumni events', action: 'View events', description: 'See upcoming gatherings and reserve a place when registration is open.', href: '/events', icon: CalendarDays },
]

type EventSummary = { id: string; title: string; starts_at: string; location: string | null }
type NoticeSummary = { id: string; title: string; created_at: string }
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' })

export function Home({ user }: { user: User | null }) {
  const events = useRemote<EventSummary[]>('/events')
  const notices = useRemote<NoticeSummary[]>('/announcements')

  return <>
    <section className="hero">
      <div className="site-wrap hero-grid">
        <div className="hero-copy">
          <p className="eyebrow"><span /> Nurul Faruk Hasan &amp; Co. Alumni</p>
          <h1>A career starts.<br /><em>A network lasts.</em></h1>
          <p className="hero-intro">The professional community for current and former members of Nurul Faruk Hasan &amp; Co., Deloitte Bangladesh.</p>
          <div className="hero-actions">
            <Link className="button button-lime" to={user ? '/members' : '/register'}>{user ? 'Open member hub' : 'Join the network'} <ArrowRight size={17} aria-hidden="true" /></Link>
            <Link className="hero-about" to="/about">About the network <ArrowDownRight size={17} aria-hidden="true" /></Link>
          </div>
        </div>
        <figure className="hero-photo">
          <img src="/images/alumni-network.webp" alt="" width="900" height="670" fetchPriority="high" />
          <figcaption>Illustrative image</figcaption>
        </figure>
      </div>
    </section>

    <section className="site-wrap home-section" aria-labelledby="benefits-heading">
      <div className="section-heading">
        <h2 id="benefits-heading">Make the most of your network.</h2>
        <p>Reconnect with colleagues, share opportunities and keep up with what’s happening in the alumni community.</p>
      </div>
      <div className="benefit-grid">
        {features.map(({ title, action, description, href, icon: Icon }) => <article className="benefit-card" key={href}>
          <span className="feature-icon"><Icon size={23} strokeWidth={1.65} aria-hidden="true" /></span>
          <h3>{title}</h3>
          <p>{description}</p>
          <Link to={href}>{action}
            <ArrowRight size={16} aria-hidden="true" /></Link>
        </article>)}
      </div>
    </section>

    <section className="updates-band" aria-labelledby="updates-heading">
      <div className="site-wrap home-section">
        <div className="section-heading"><h2 id="updates-heading">Around the network</h2></div>
        <div className="updates-grid">
          <article className="update-card">
            <h3><CalendarDays size={20} aria-hidden="true" /> Upcoming events</h3>
            {events.loading ? <p role="status">Loading events…</p> : events.error ? <p>Events are temporarily unavailable.</p>
              : events.value?.length ? <ul>
                {events.value.slice(0, 2).map(event => <li key={event.id}>
                  <strong>{event.title}</strong>
                  <span>{shortDate.format(new Date(event.starts_at))}{event.location && ' · ' + event.location}</span>
                </li>)}
              </ul> : <p>No upcoming events have been published yet.</p>}
            <Link to="/events">All events <ArrowRight size={16} aria-hidden="true" /></Link>
          </article>
          <article className="update-card">
            <h3><Megaphone size={20} aria-hidden="true" /> Announcements</h3>
            {notices.loading ? <p role="status">Loading announcements…</p> : notices.error ? <p>Announcements are temporarily unavailable.</p>
              : notices.value?.length ? <ul>
                {notices.value.slice(0, 2).map(notice => <li key={notice.id}>
                  <strong>{notice.title}</strong><span>{shortDate.format(new Date(notice.created_at))}</span>
                </li>)}
              </ul> : <p>No announcements have been published yet.</p>}
            <Link to="/announcements">All announcements <ArrowRight size={16} aria-hidden="true" /></Link>
          </article>
        </div>
      </div>
    </section>

    {!user && <section className="site-wrap home-section">
      <div className="join-band">
        <div><h2>Find your people again.</h2><p>Current and former NUFHAS colleagues can request membership. The alumni team reviews each registration.</p></div>
        <Link className="button button-lime" to="/register">Request membership <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
    </section>}
  </>
}
