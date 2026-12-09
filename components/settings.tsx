'use client'

import { useState } from 'react'
import { Check, Cookie, Database, Trash2 } from 'lucide-react'
import { ConfirmDialog, PageHeading } from './ui-shared'
import { useWorkspace } from './workspace-data'

export function SettingsPage() {
  const { parts, alerts, clear } = useWorkspace()
  const [target, setTarget] = useState<'parts' | 'alerts' | null>(null)
  const [feedback, setFeedback] = useState('')
  const targetName = target === 'parts' ? 'saved parts' : 'alerts'

  return (
    <div className="page-stack settings-page">
      <PageHeading title="Settings" description="Manage the data in your guest workspace." />
      <div className="settings-content">
        <section className="settings-section settings-privacy">
          <div className="settings-section-heading">
            <span className="settings-section-icon" aria-hidden="true"><Cookie size={20} /></span>
            <div><h2>Guest workspace</h2><p>Your browser cookie connects you to your workspace.</p></div>
          </div>
          <div className="settings-explainer">
            <p>Saved parts, conversations, and alerts are stored by OmniProcure. Clearing this site’s cookies opens a new workspace in this browser.</p>
          </div>
        </section>
        <section className="settings-section">
          <div className="settings-section-heading">
            <span className="settings-section-icon" aria-hidden="true"><Database size={20} /></span>
            <div><h2>Workspace data</h2><p>Remove saved parts or alerts from this workspace.</p></div>
          </div>
          <div className="settings-actions-row">
            <div><strong>Saved parts</strong><span>{parts.length} saved</span></div>
            <button className="button button-danger-outline" onClick={() => setTarget('parts')} disabled={!parts.length}><Trash2 size={17} />Clear saved parts</button>
          </div>
          <div className="settings-actions-row">
            <div><strong>Alerts</strong><span>{alerts.length} in your inbox</span></div>
            <button className="button button-danger-outline" onClick={() => setTarget('alerts')} disabled={!alerts.length}><Trash2 size={17} />Clear alerts</button>
          </div>
        </section>
        {feedback && <p className="settings-feedback" role="status"><Check size={17} />{feedback}</p>}
      </div>
      {target && (
        <ConfirmDialog title={`Clear ${targetName}?`} label={`Clear ${targetName}`} onCancel={() => setTarget(null)}
          onConfirm={async () => {
            await clear(target)
            setFeedback(target === 'parts' ? 'Saved parts cleared.' : 'Alerts cleared.')
            setTarget(null)
          }}>
          This permanently removes every item from this workspace’s {target === 'parts' ? 'saved parts list' : 'alerts inbox'}.
        </ConfirmDialog>
      )}
    </div>
  )
}
