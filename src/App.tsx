import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ArrowRight, BriefcaseBusiness, LayoutDashboard, LogIn, Menu, Mail, MessageCircle, UserRound, UsersRound, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { api, useRemote, type User } from './api'
import { MemberHome } from './MemberHome'
import { Home } from './Home'
import { Jobs, JobDetails } from './Careers'
import { Inbox, NewMessage } from './Messaging'
import { Account, AccountEmail, Admin, AdminSetup, Announcements, AuditHistory, Committee, Directory, Events, Feed, MemberProfile, MembershipApplication, Profile, SetPassword } from './pages'

const publicPages = [
  { title: 'Home', href: '/' },
  { title: 'About', href: '/about' },
  { title: 'Committee', href: '/committee' },
  { title: 'Announcements', href: '/announcements' },
  { title: 'Events', href: '/events' },
  { title: 'Contact', href: '/contact' },
]

function Brand({ onClick }: { onClick?: () => void }) {
  return <Link className="brand" to="/" onClick={onClick} aria-label="NUFHAS Alumni home">
    <span className="brand-mark" aria-hidden="true">N<span>.</span></span>
    <span><strong>NUFHAS</strong><small>ALUMNI NETWORK</small></span>
  </Link>
}

function Layout({ children, user, onSignOut }: { children: ReactNode; user: User | null; onSignOut: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const location = useLocation()
  const admin = user && ['admin', 'super_admin'].includes(user.role)
  useEffect(() => { window.scrollTo(0, 0) }, [location.pathname])

  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="header">
      <div className="site-wrap header-inner">
        <Brand onClick={() => setOpen(false)} />
        <button className="menu-button" type="button" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>
          {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}<span className="sr-only">Menu</span>
        </button>
        <nav id="nav" className={open ? 'nav open' : 'nav'} aria-label="Primary">
          {publicPages.map(({ title, href }) => <NavLink key={href} to={href} end={href === '/'} onClick={() => setOpen(false)}>{title}</NavLink>)}
          {user
            ? <button className="button small nav-account" onClick={() => {
              setError('')
              void onSignOut().then(() => setOpen(false)).catch((err: Error) => setError(err.message))
            }}>Sign out</button>
            : <NavLink className="button small nav-account" to="/signin" onClick={() => setOpen(false)}><LogIn size={16} aria-hidden="true" /> Sign in</NavLink>}
        </nav>
      </div>
    </header>
    {user && <div className="member-bar"><nav className="site-wrap member-nav" aria-label="Members">
      <NavLink to="/members"><LayoutDashboard size={17} aria-hidden="true" /> Member hub</NavLink>
      <NavLink to="/feed"><MessageCircle size={17} aria-hidden="true" /> Community</NavLink>
      <NavLink to="/directory"><UsersRound size={17} aria-hidden="true" /> Directory</NavLink>
      <NavLink to="/messages"><Mail size={17} aria-hidden="true" /> Messages</NavLink>
      <NavLink to="/jobs"><BriefcaseBusiness size={17} aria-hidden="true" /> Jobs</NavLink>
      <NavLink to="/profile"><UserRound size={17} aria-hidden="true" /> Profile</NavLink>
      {admin && <NavLink to="/admin"><LayoutDashboard size={17} aria-hidden="true" /> Admin</NavLink>}
    </nav></div>}
    <main id="main" tabIndex={-1}>{error && <p className="message" role="alert">{error}</p>}{children}</main>
    <footer className="footer">
      <div className="site-wrap">
        <div className="footer-main">
          <div><Brand /><p>The alumni network of Nurul Faruk Hasan &amp; Co., Deloitte Bangladesh.</p></div>
          <nav aria-label="Footer">
            <Link to="/about">About the network</Link><Link to="/committee">Executive Committee</Link>
            <Link to="/events">Events</Link><Link to="/contact">Contact</Link>
          </nav>
          <Link className="footer-action" to={user ? '/profile' : '/register'}>{user ? 'My profile' : 'Join the network'} <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
        <p className="footer-copyright">© {new Date().getFullYear()} NUFHAS Alumni</p>
      </div>
    </footer>
  </>
}

function Information({ title, children }: { title: string; children: ReactNode }) {
  return <section className="page"><h1>{title}</h1>{children}</section>
}

export default function App() {
  const location = useLocation()
  const signInDestination = location.state?.returnTo === '/events' ? '/events' : '/members'
  const session = useRemote<User | null>('/me')
  const user = session.value ?? null
  const protectedPage = (page: ReactNode) => {
    if (session.loading) return <Information title="Member portal"><p role="status">Checking your session…</p></Information>
    if (session.error) return <Information title="Member portal"><p role="alert">{session.error}</p><button onClick={session.reload}>Retry</button></Information>
    return user ? page : <Navigate to="/signin" replace />
  }

  const adminPage = (page: ReactNode) => protectedPage(user && ['admin', 'super_admin'].includes(user.role)
    ? page : <Information title="Admin"><p>Admin access is required.</p></Information>)

  async function signOut() {
    await api('/signout', {})
    session.setValue(null)
  }

  return <Layout user={user} onSignOut={signOut}><Routes>
    <Route path="/" element={<Home user={user} />} />
    <Route path="/about" element={<Information title="About the Alumni Network"><p className="page-intro">NUFHAS Alumni connects current and former members of Nurul Faruk Hasan &amp; Co. (Deloitte Bangladesh).</p>
      <div className="info-grid">
        <section className="panel"><h2>Stay connected</h2><p>Find fellow alumni in the member directory, share updates in the community feed, and hear about upcoming gatherings.</p><Link to="/events">Explore events</Link></section>
        <section className="panel"><h2>Become a member</h2><p>Submit your registration for review. Once approved, you can sign in and choose whether to appear in the directory.</p><Link to={user ? '/profile' : '/register'}>{user ? 'Manage my profile' : 'Request membership'}</Link></section>
      </div></Information>} />
    <Route path="/committee" element={<Committee />} />
    <Route path="/announcements" element={<Announcements />} />
    <Route path="/events" element={<Events user={user} />} />
    <Route path="/contact" element={<Information title="Contact">
      <h2>Alumni enquiries</h2>
      <p>Use Deloitte Bangladesh’s official contact form and select <strong>Alumni</strong> as the topic.</p>
      <p><a href="https://www.deloitte.com/bd/en/contact/contact-us.html">Deloitte Bangladesh contact form</a></p>
      <h2>Nurul Faruk Hasan &amp; Co. office</h2>
      <address>Vertex Prominent (1st Floor), GA-16/1 Mohakhali, Dhaka 1212, Bangladesh</address>
      <p><a href="https://www.deloitte.com/bd/en/offices/bangladesh-offices/dhaka.html">Official Dhaka office listing</a></p>
    </Information>} />
    <Route path="/register" element={user ? <Navigate to="/profile" replace /> : <Account mode="register" />} />
    <Route path="/application" element={user ? <Navigate to="/members" replace /> : <MembershipApplication />} />
    <Route path="/verify-email" element={<AccountEmail key={'verify' + location.hash} purpose="verify" />} />
    <Route path="/set-password" element={<SetPassword />} />
    <Route path="/reset-password" element={<AccountEmail key={'reset' + location.hash} purpose="reset" />} />
    <Route path="/admin-setup" element={<AdminSetup />} />
    <Route path="/signin" element={user ? <Navigate to={signInDestination} replace /> : <Account mode="signin" onSignIn={session.reload} />} />
    <Route path="/members" element={protectedPage(user ? <MemberHome user={user} /> : null)} />
    <Route path="/members/:id" element={protectedPage(user ? <MemberProfile selfId={user.id} /> : null)} />
    <Route path="/directory" element={protectedPage(<Directory />)} />
    <Route path="/feed" element={protectedPage(<Feed />)} />
    <Route path="/jobs" element={protectedPage(<Jobs />)} />
    <Route path="/jobs/:id" element={protectedPage(<JobDetails />)} />
    <Route path="/messages/new/:id" element={protectedPage(<NewMessage />)} />
    <Route path="/messages/*" element={protectedPage(<Inbox />)} />
    <Route path="/profile" element={protectedPage(<Profile />)} />
    <Route path="/admin" element={adminPage(<Admin />)} />
    <Route path="/admin/audit" element={adminPage(<AuditHistory />)} />
    <Route path="*" element={<Information title="Page not found"><NavLink to="/">Return home</NavLink></Information>} />
  </Routes></Layout>
}
