import { NavLink, Route, Routes } from 'react-router-dom'
import { Menu, X } from 'lucide-react'
import { useState } from 'react'

const publicPages = ['Home', 'About', 'Committee', 'Announcements', 'Events', 'Contact']

function Layout({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="header">
      <NavLink className="brand" to="/" aria-label="NUFHAS Alumni home">
        <span className="brand-mark">N</span><span><strong>NUFHAS</strong><small>ALUMNI</small></span>
      </NavLink>
      <button className="menu-button" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}<span className="sr-only">Menu</span></button>
      <nav id="nav" className={open ? 'nav open' : 'nav'} aria-label="Primary">
        {publicPages.map(page => <NavLink key={page} to={page === 'Home' ? '/' : `/${page.toLowerCase()}`} onClick={() => setOpen(false)}>{page}</NavLink>)}
        <NavLink className="button small" to="/signin" onClick={() => setOpen(false)}>Sign in</NavLink>
      </nav>
    </header>
    <main id="main">{children}</main>
    <footer><div><strong>NUFHAS Alumni</strong><p>Stay Connected. Grow Together.</p></div><p>© {new Date().getFullYear()} NUFHAS Alumni</p></footer>
  </>
}

function Home() {
  return <>
    <section className="hero">
      <div><span class="eyebrow">NURUL FARUK HASAN & CO. ALUMNI</span><h1>Stay Connected.<br/><em>Grow Together.</em></h1><p>Build lasting relationships, unlock opportunities, and continue your professional journey with the NUFHAS community.</p><div className="actions"><NavLink className="button" to="/register">Join the network</NavLink><NavLink className="text-link" to="/about">Discover our community →</NavLink></div></div>
      <div className="hero-card" aria-label="Community highlights"><span>Community</span><strong>One network.<br/>Every chapter.</strong><div className="stat-row"><div><b>2,500+</b><small>Alumni</small></div><div><b>30+</b><small>Countries</small></div></div></div>
    </section>
  </>
}

function Placeholder({title}: {title: string}) {
  return <section className="page"><span className="eyebrow">NUFHAS ALUMNI</span><h1>{title}</h1><div className="empty"><p>Content will be managed by authorized administrators.</p></div></section>
}

function Register() { return <section className="page narrow"><span className="eyebrow">MEMBER REGISTRATION</span><h1>Join the network</h1><form className="form" onSubmit={e => e.prevent.preventDefault()}><label>Full name<input required name="name" /></label><label>Email address<input required type="email" name="email" /></label><label>Password<input required type="password" name="password" minLength={12} /></label><button className="button" type="submit">Submit for verification</button></form></section> }
function SignIn() { return <section className="page narrow"><span className="eyebrow">MEMBER PORTAL</span><h1>Sign in</h1><form className="form" onSubmit={e => e.prevent.preventDefault()}><label>Email address<input required type="email" name="email" /></label><label>Password<input required type="password" name="password" /></label><button className="button" type="submit">Sign in</button></form></section> }

export default function App() {
  return <Layout><Routes>
    <Route path="/" element={<Home />} />
    <Route path="/about" element={<Placeholder title="About the Alumni Network" />} />
    <Route path="/committee" element={<Placeholder title="Executive Committee" />} />
    <Route path="/announcements" element={<Placeholder title="Public Announcements" />} />
    <Route path="/events" element={<Placeholder title="Upcoming Events" />} />
    <Route path="/contact" element={<Placeholder title="Contact" />} />
    <Route path="/register" element={<Register />} />
    <Route path="/signin" element={<SignIn />} />
  </Routes></Layout>
}
