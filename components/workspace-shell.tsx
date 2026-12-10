'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Dialog } from 'radix-ui'
import { Bell, Boxes, LayoutDashboard, Menu, MessageSquareText, Settings, X } from 'lucide-react'
import { BrandMark } from './ui-shared'
import { useWorkspace } from './workspace-data'
import { WorkspaceSkeleton } from './workspace-skeleton'

const destinations = [
  { label: 'Overview', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Chat', href: '/dashboard/chat', icon: MessageSquareText },
  { label: 'Saved Parts', href: '/dashboard/monitor', icon: Boxes },
  { label: 'Alerts', href: '/dashboard/alerts', icon: Bell },
  { label: 'Settings', href: '/dashboard/settings', icon: Settings },
]

function Navigation({ pathname, unread, onNavigate }: {
  pathname: string; unread: number; onNavigate?: () => void
}) {
  return (
    <nav className="side-nav" aria-label="Workspace navigation">
      {destinations.map(({ label, href, icon: Icon }) => {
        const selected = pathname === href
        return (
          <Link key={href} href={href} onClick={onNavigate} aria-current={selected ? 'page' : undefined}
            className={`nav-link${selected ? ' nav-link-active' : ''}`}>
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
            {href === '/dashboard/alerts' && unread > 0 && <span className="nav-count" aria-label={unread + ' unread'}>{unread}</span>}
          </Link>
        )
      })}
    </nav>
  )
}

export function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)
  const { alerts, loading, ready, error, refresh } = useWorkspace()
  const unread = alerts.filter((alert) => !alert.is_read).length
  const active = destinations.find((item) => item.href === pathname) ?? destinations[0]

  return (
    <div className="workspace-shell">
      <a className="skip-link" href="#workspace-content">Skip to content</a>
      <aside className="workspace-sidebar">
        <div className="sidebar-brand"><BrandMark /></div>
        <Navigation pathname={pathname} unread={unread} />
        <Link href="/dashboard/settings" className="sidebar-bottom">
          <Settings size={17} aria-hidden="true" />
          <span className="guest-copy"><strong>Guest workspace</strong><span>Tied to this browser</span></span>
        </Link>
      </aside>
      <div className="workspace-main">
        <header className="workspace-topbar">
          <div className="topbar-left">
            <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
              <Dialog.Trigger asChild>
                <button type="button" className="mobile-menu-button icon-button" aria-label="Open navigation"><Menu size={21} /></button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="mobile-scrim" />
                <Dialog.Content className="mobile-drawer mobile-drawer-open">
                  <Dialog.Title className="sr-only">Workspace menu</Dialog.Title>
                  <Dialog.Description className="sr-only">Choose a workspace page.</Dialog.Description>
                  <div className="mobile-drawer-top">
                    <div onClick={() => setMobileOpen(false)}><BrandMark /></div>
                    <Dialog.Close asChild>
                      <button type="button" className="icon-button" aria-label="Close navigation"><X size={20} /></button>
                    </Dialog.Close>
                  </div>
                  <Navigation pathname={pathname} unread={unread} onNavigate={() => setMobileOpen(false)} />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <span className="breadcrumb-muted">Workspace</span><span className="breadcrumb-slash" aria-hidden="true">/</span>
            <span className="breadcrumb-current">{active.label}</span>
          </div>
          <Link href="/dashboard/alerts" className="topbar-bell" aria-label={`Alerts, ${unread} unread`}>
            <Bell size={19} aria-hidden="true" />{unread > 0 && <span className="notification-dot" aria-hidden="true" />}
          </Link>
        </header>
        <main className="workspace-content" id="workspace-content">
          {loading ? (
            <WorkspaceSkeleton pathname={pathname} title={active.label} />
          ) : (
            <>
              {error && (
                <div className="page-stack workspace-banner">
                  <div className="workspace-status" role="alert">
                    <strong>{ready ? 'Unable to refresh your workspace' : 'Unable to load your workspace'}</strong><p>{error}</p>
                    <button className="button button-secondary" onClick={() => void refresh().catch(() => undefined)}>Try again</button>
                  </div>
                </div>
              )}
              {ready && children}
            </>
          )}
        </main>
      </div>
    </div>
  )
}
