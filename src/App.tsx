import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { Menu, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api, useRemote, type User } from './api'
import { Account, Admin, AdminSetup, Announcements, Committee, Directory, Events, Feed, Jobs, Profile } from './pages'

const publicPages = ['Home', 'About', 'Committee', 'Announcements', 'Events', 'Contact']

function Layout({ children, user, onSignOut }: { children: ReactNode; user: User | null; onSignOut: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="header">
      <NavLink className="brand" to="/" aria-label="NUFHAS Alumni home">
        <span className="brand-mark">N</span><span><strong>NUFHAS</strong><small>ALUMNI</small></span>
      </NavLink>
      <button className="menu-button" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}<span className="sr-only">Menu</span></button>
      <nav id="nav" className={open ? 'nav open' : 'nav'} aria-label="Primary">
        {publicPages.map(page => <NavLink key={page} to={page === 'Home' ? '/' : `/${page.toLowerCase()}`} onClick={() => setOpen(false)}>{page}</NavLink>)}
        {user
          ? <button className="button small" onClick={() => {
            setError('')
            void onSignOut().then(() => setOpen(false)).catch((err: Error) => setError(err.message))
          }}>Sign out</button>
          : <NavLink className="button small" to="/signin" onClick={() => setOpen(false)}>Sign in</NavLink>}
      </nav>
    </header>
    {user && <nav className="member-nav" aria-label="Members">
      <NavLink to="/directory">Directory</NavLink><NavLink to="/feed">Community</NavLink>
      <NavLink to="/jobs">Jobs</NavLink><NavLink to="/profile">Profile</NavLink>
      {['admin', 'super_admin'].includes(user.role) && <NavLink to="/admin">Admin</NavLink>}
    </nav>}
    <main id="main">{error && <p className="message" role="alert">{error}</p>}{children}</main>
    <footer><div><strong>NUFHAS Alumni</strong><p>Stay Connected. Grow Together.</p></div><p>© {new Date().getFullYear()} NUFHAS Alumni</p></footer>
  </>
}

function Home() {
  return <>
    <section className="hero">
      <div><span className="eyebrow">NURUL FARUK HASAN & CO. ALUMNI</span><h1>Stay Connected.<br/><em>Grow Together.</em></h1><p>Build lasting relationships, unlock opportunities, and continue your professional journey with the NUFHAS community.</p><div className="actions"><NavLink className="button" to="/register">Join the network</NavLink><NavLink className="text-link" to="/about">Discover our community →</NavLink></div></div>
    </section>
  </>
}

function Information({ title, children }: { title: string; children: ReactNode }) {
  return <section className="page"><h1>{title}</h1>{children}</section>
}

export default function App() {
  const session = useRemote<User | null>('/me')
  const user = session.value ?? null
  const protectedPage = (page: ReactNode) => {
    if (session.loading) return <Information title="Member portal"><p role="status">Checking your session…</p></Information>
    if (session.error) return <Information title="Member portal"><p role="alert">{session.error}</p><button onClick={session.reload}>Retry</button></Information>
    return user ? page : <Navigate to="/signin" replace />
  }

  async function signOut() {
    await api('/signout', {})
    session.setValue(null)
  }

  return <Layout user={user} onSignOut={signOut}><Routes>
    <Route path="/" element={<Home />} />
    <Route path="/about" element={<Information title="About the Alumni Network"><p>NUFHAS Alumni connects current and former members of Nurul Faruk Hasan &amp; Co. (Deloitte Bangladesh). Members can share professional opportunities, find fellow alumni, and take part in community events.</p></Information>} />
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
    <Route path="/admin-setup" element={<AdminSetup />} />
    <Route path="/signin" element={user ? <Navigate to="/feed" replace /> : <Account mode="signin" onSignIn={session.reload} />} />
    <Route path="/directory" element={protectedPage(<Directory />)} />
    <Route path="/feed" element={protectedPage(<Feed />)} />
    <Route path="/jobs" element={protectedPage(<Jobs />)} />
    <Route path="/profile" element={protectedPage(<Profile />)} />
    <Route path="/admin" element={protectedPage(user && ['admin', 'super_admin'].includes(user.role)
      ? <Admin /> : <Information title="Admin"><p>Admin access is required.</p></Information>)} />
    <Route path="*" element={<Information title="Page not found"><NavLink to="/">Return home</NavLink></Information>} />
  </Routes></Layout>
}
