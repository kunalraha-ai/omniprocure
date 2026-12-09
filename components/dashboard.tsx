'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, Bell, Boxes, FileUp, Plus, Search, Trash2 } from 'lucide-react'
import { ConfirmDialog, DateLabel, EmptyState, PageHeading, SectionTitle, Urgency } from './ui-shared'
import { useWorkspace } from './workspace-data'

export function OverviewPage() {
  const { parts, alerts, apiCalls, addPart, removePart } = useWorkspace()
  const [mpn, setMpn] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<(typeof parts)[number] | null>(null)
  const unread = alerts.filter((alert) => !alert.is_read).length

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const number = mpn.trim()
    if (!number || adding) return
    if (parts.some((part) => part.mpn.toUpperCase() === number.toUpperCase())) {
      setError('This part is already saved.')
      return
    }
    setAdding(true)
    setError('')
    try {
      await addPart(number)
      setMpn('')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Unable to save this part.')
    } finally {
      setAdding(false)
    }
  }

  return (
    <div className="page-stack">
      <PageHeading title="Overview" description="Review your saved parts, distributor lookups, and recent alerts."
        action={<Link href="/dashboard/chat" className="button button-primary"><FileUp size={17} />Import BOM</Link>} />
      <div className="metric-grid">
        <Metric icon={<Boxes size={18} />} label="Saved parts" value={parts.length} href="/dashboard/monitor" />
        <Metric icon={<Bell size={18} />} label="Unread alerts" value={unread} href="/dashboard/alerts" />
        <Metric icon={<Search size={18} />} label="Distributor lookups today" value={apiCalls} />
      </div>

      <div className="overview-columns">
        <section className="panel">
          <div className="panel-heading">
            <SectionTitle title="Watchlist" detail="Add a manufacturer part number to your saved list." />
            <Link href="/dashboard/monitor" className="subtle-link">View all <ArrowRight size={15} /></Link>
          </div>
          <form className="add-mpn-form" onSubmit={(event) => void add(event)}>
            <div className="input-with-icon">
              <Plus size={17} aria-hidden="true" />
              <label className="sr-only" htmlFor="watchlist-mpn">Add a manufacturer part number</label>
              <input id="watchlist-mpn" value={mpn} onChange={(event) => { setMpn(event.target.value); setError('') }}
                maxLength={128} placeholder="e.g. ESP32-WROOM-32" />
            </div>
            <button className="button button-primary" type="submit" disabled={adding || !mpn.trim()}>{adding ? 'Adding…' : 'Add part'}</button>
          </form>
          {error && <p className="form-error panel-message" role="alert">{error}</p>}
          {parts.length ? (
            <ul className="watchlist-list">
              {parts.slice(0, 4).map((part) => (
                <li className="watchlist-row" key={part.id}>
                  <div className="watchlist-part"><strong className="mono">{part.mpn}</strong>{part.part_name !== part.mpn && <span>{part.part_name}</span>}</div>
                  <span className="mono watchlist-qty">{part.quantity} <span>qty</span></span>
                  <button className="icon-button danger-icon row-remove" aria-label={`Remove ${part.mpn}`} onClick={() => setPending(part)}>
                    <Trash2 size={17} />
                  </button>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={<Boxes size={20} />} title="Your watchlist is empty" description="Enter a part number above to save your first component." />}
        </section>

        <section className="panel recent-alerts-panel">
          <div className="panel-heading">
            <SectionTitle title="Recent alerts" />
            <Link href="/dashboard/alerts" className="subtle-link">Inbox <ArrowRight size={15} /></Link>
          </div>
          {alerts.length ? (
            <div className="alert-preview-list">
              {alerts.slice(0, 4).map((alert) => (
                <Link href="/dashboard/alerts" className="alert-preview-row" key={alert.id}>
                  <Urgency value={alert.urgency} />
                  <div className="alert-preview-copy"><strong>{alert.summary}</strong><span className="mono">{alert.mpn}</span></div>
                  <DateLabel value={alert.created_at} />
                </Link>
              ))}
            </div>
          ) : <EmptyState icon={<Bell size={20} />} title="You’re all caught up" description="Sourcing alerts appear here when the assistant records an issue." />}
        </section>
      </div>

      <section className="panel saved-preview-panel">
        <div className="panel-heading">
          <SectionTitle title="Recently saved parts" />
          <Link href="/dashboard/monitor" className="subtle-link">All saved parts <ArrowRight size={15} /></Link>
        </div>
        {parts.length ? (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Recently saved parts">
            <table className="data-table">
              <thead><tr><th scope="col">Part number</th><th scope="col">Description</th><th scope="col" className="align-right">Qty</th><th scope="col">Date saved</th></tr></thead>
              <tbody>
                {parts.slice(0, 5).map((part) => (
                  <tr key={part.id}>
                    <th scope="row" className="mono part-number">{part.mpn}</th><td>{part.part_name === part.mpn ? '—' : part.part_name}</td>
                    <td className="mono align-right">{part.quantity}</td><td><DateLabel value={part.created_at} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No parts saved yet" description="Saved components and BOM imports will appear here." />}
      </section>
      {pending && (
        <ConfirmDialog title="Remove this part?" label="Remove part" onCancel={() => setPending(null)}
          onConfirm={async () => { await removePart(pending.id); setPending(null) }}>
          <span className="mono">{pending.mpn}</span> will be removed from your saved parts.
        </ConfirmDialog>
      )}
    </div>
  )
}

function Metric({ icon, label, value, href }: { icon: ReactNode; label: string; value: number; href?: string }) {
  const content = <><span className="metric-icon" aria-hidden="true">{icon}</span><span className="metric-label">{label}</span><strong className="metric-value">{value.toLocaleString()}</strong></>
  return href ? <Link href={href} className="metric-card metric-link">{content}</Link> : <div className="metric-card">{content}</div>
}
