'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Search, Trash2 } from 'lucide-react'

export function BrandGlyph({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" color="#5ebcf8" aria-hidden="true" focusable="false">
      <path d="M12 2L4 7v10l8 5 8-5V7z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" fill="currentColor" fillOpacity=".15" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
    </svg>
  )
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className="brand-mark" aria-label="OmniProcure home">
      <span className="brand-symbol"><BrandGlyph /></span>
      {!compact && <span>OmniProcure</span>}
    </Link>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`skeleton ${className}`} aria-hidden="true" />
}

export function PageHeading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {action && <div className="page-heading-action">{action}</div>}
    </div>
  )
}

export function SectionTitle({ title, detail }: { title: string; detail?: string }) {
  return <div className="section-title"><div><h2>{title}</h2>{detail && <p>{detail}</p>}</div></div>
}

export function EmptyState({ icon, title, description, action }: {
  icon?: ReactNode; title: string; description: string; action?: ReactNode
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon" aria-hidden="true">{icon}</div>}
      <h3>{title}</h3>
      <p>{description}</p>
      {action && <div className="empty-action">{action}</div>}
    </div>
  )
}

export function SearchField({ value, onChange, placeholder = 'Search by MPN or description', label = 'Search saved parts' }: {
  value: string; onChange: (value: string) => void; placeholder?: string; label?: string
}) {
  return (
    <label className="search-field">
      <Search size={17} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  )
}

export function StatusPill({ children, tone = 'neutral' }: {
  children: ReactNode; tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'
}) {
  return <span className={`status-pill status-${tone}`}><span className="status-dot" aria-hidden="true" />{children}</span>
}

const urgencyTones = { high: 'danger', medium: 'warning', low: 'info' } as const

export function Urgency({ value }: { value: keyof typeof urgencyTones }) {
  return <StatusPill tone={urgencyTones[value]}>{value[0].toUpperCase() + value.slice(1)}</StatusPill>
}

export function DateLabel({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</time>
}

export function ConfirmDialog({ title, children, label, onCancel, onConfirm }: {
  title: string; children: ReactNode; label: string; onCancel: () => void; onConfirm: () => Promise<void>
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    const trigger = document.activeElement
    dialog?.showModal()
    cancelRef.current?.focus()
    return () => {
      dialog?.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      await onConfirm()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The action could not be completed.')
      setBusy(false)
    }
  }

  return (
    <dialog className="confirm-dialog" ref={dialogRef} role="alertdialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onCancel() }}>
      <span className="dialog-icon dialog-icon-danger" aria-hidden="true"><Trash2 size={20} /></span>
      <h2 id={titleId}>{title}</h2>
      <p id={descriptionId}>{children}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button ref={cancelRef} type="button" className="button button-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="button button-danger" onClick={() => void confirm()} disabled={busy}>{busy ? 'Working…' : label}</button>
      </div>
    </dialog>
  )
}
