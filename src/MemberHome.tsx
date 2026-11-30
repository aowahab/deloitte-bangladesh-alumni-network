import { ArrowRight, BriefcaseBusiness, CalendarDays, Mail, MessageCircle, UserRound, UsersRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { User } from './api'

const memberLinks = [
  { title: 'Community feed', description: 'Read alumni updates and submit a post for review.', href: '/feed', icon: MessageCircle },
  { title: 'Member directory', description: 'Find colleagues by name, organisation, designation or location.', href: '/directory', icon: UsersRound },
  { title: 'Messages', description: 'Keep in touch with alumni and manage job conversations.', href: '/messages', icon: Mail },
  { title: 'Jobs', description: 'Browse openings and share opportunities with the network.', href: '/jobs', icon: BriefcaseBusiness },
  { title: 'Events', description: 'See upcoming gatherings and manage your RSVPs.', href: '/events', icon: CalendarDays },
  { title: 'My profile', description: 'Update your details and control whether they appear in the directory.', href: '/profile', icon: UserRound },
]

export function MemberHome({ user }: { user: User }) {
  return <section className="page member-home">
    <h1>Member hub</h1>
    <p className="page-intro">Welcome, {user.full_name}.</p>
    <div className="benefit-grid member-home-grid">
      {memberLinks.map(({ title, description, href, icon: Icon }) => <article className="benefit-card" key={href}>
        <span className="feature-icon"><Icon size={22} strokeWidth={1.65} aria-hidden="true" /></span>
        <h2>{title}</h2>
        <p>{description}</p>
        <Link to={href}>Open {title.toLowerCase()} <ArrowRight size={16} aria-hidden="true" /></Link>
      </article>)}
    </div>
  </section>
}
