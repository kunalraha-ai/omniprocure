'use client'

import { useState } from 'react'
import { Bell, Check, CheckCheck, Search, Trash2 } from 'lucide-react'
import type { SourcingAlert } from '@/lib/api'
import { ConfirmDialog, DateLabel, EmptyState, PageHeading, SearchField, Urgency } from './ui-shared'
import { useWorkspace } from './workspace-data'

const filters = ['All', 'High', 'Medium', 'Low', 'Unread'] as const
const recommendations = { buy_now: 'Buy now', watch: 'Watch', hold: 'Hold' }

export function AlertsPage() {
  const { alerts, changeRead, markAllRead, removeAlert } = useWorkspace()
  const [filter, setFilter] = useState<(typeof filters)[number]>('All')
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState<SourcingAlert | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const unread = alerts.filter((alert) => !alert.is_read).length
  const search = query.trim().toLowerCase()
  const visible = alerts.filter((alert) => {
    const matches = filter === 'All' || (filter === 'Unread' ? !alert.is_read : alert.urgency === filter.toLowerCase())
    return matches && `${alert.mpn} ${alert.summary}`.toLowerCase().includes(search)
  })

  async function update(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Unable to update alerts.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page-stack alerts-page">
      <PageHeading title="Alerts" description="Review sourcing risks flagged in your workspace."
        action={unread > 0 && <button className="button button-secondary" disabled={busy} onClick={() => void update(markAllRead)}><CheckCheck size={18} />Mark all as read</button>} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="panel alerts-panel">
        <div className="alerts-toolbar">
          <div className="filter-tabs" role="group" aria-label="Filter alerts">
            {filters.map((item) => (
              <button key={item} type="button" aria-pressed={filter === item}
                className={`filter-tab${filter === item ? ' filter-tab-active' : ''}`} onClick={() => setFilter(item)}>
                {item}{item === 'Unread' && unread > 0 && <span className="tab-count">{unread}</span>}
              </button>
            ))}
          </div>
          <SearchField value={query} onChange={setQuery} placeholder="Search MPN or summary" label="Search alerts" />
        </div>
        {visible.length ? (
          <div className="alert-list">
            {visible.map((alert) => {
              const recommendation = alert.recommendation
              return (
                <article key={alert.id} className={`inbox-alert${alert.is_read ? ' inbox-alert-read' : ''}`}>
                  <div className="alert-severity-icon"><Urgency value={alert.urgency} /></div>
                  <div className="inbox-alert-body">
                    <div className="inbox-alert-heading"><strong>{alert.summary}</strong>{!alert.is_read && <span className="unread-indicator">Unread</span>}</div>
                    <div className="alert-part-label mono">{alert.mpn}</div>
                    {recommendation && <p>Recommendation · {recommendations[recommendation as keyof typeof recommendations] ?? recommendation}</p>}
                    <DateLabel value={alert.created_at} />
                  </div>
                  <div className="alert-row-actions">
                    <button className="icon-button" disabled={busy} aria-label={`Mark ${alert.mpn} ${alert.is_read ? 'unread' : 'read'}`}
                      title={alert.is_read ? 'Mark unread' : 'Mark read'} onClick={() => void update(() => changeRead(alert.id, !alert.is_read))}>
                      {alert.is_read ? <Bell size={17} /> : <Check size={18} />}
                    </button>
                    <button className="icon-button danger-icon" aria-label={`Delete ${alert.mpn} alert`} onClick={() => setPending(alert)} disabled={busy}>
                      <Trash2 size={17} />
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <EmptyState icon={search || filter !== 'All' ? <Search size={20} /> : <Bell size={20} />}
            title={alerts.length ? 'No alerts match this view' : 'You’re all caught up'}
            description={alerts.length ? 'Try a different search or filter.' : 'Alerts recorded by the sourcing assistant will appear here.'} />
        )}
      </section>
      {pending && (
        <ConfirmDialog title="Delete this alert?" label="Delete alert" onCancel={() => setPending(null)}
          onConfirm={async () => { await removeAlert(pending.id); setPending(null) }}>
          The alert for <span className="mono">{pending.mpn}</span> will be removed from your inbox.
        </ConfirmDialog>
      )}
    </div>
  )
}
