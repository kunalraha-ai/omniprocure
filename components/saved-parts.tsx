'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Boxes, FileUp, Search, Trash2 } from 'lucide-react'
import type { TrackedPart } from '@/lib/api'
import { ConfirmDialog, DateLabel, EmptyState, PageHeading, SearchField } from './ui-shared'
import { useWorkspace } from './workspace-data'

export function SavedPartsPage() {
  const { parts, removePart } = useWorkspace()
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState<TrackedPart | null>(null)
  const search = query.trim().toLowerCase()
  const filtered = parts.filter((part) => `${part.mpn} ${part.part_name}`.toLowerCase().includes(search))

  function removeButton(part: TrackedPart) {
    return <button className="icon-button danger-icon" aria-label={`Remove ${part.mpn}`} onClick={() => setPending(part)}><Trash2 size={18} /></button>
  }

  return (
    <div className="page-stack">
      <PageHeading title="Saved Parts" description="Find the parts you added or imported from a BOM."
        action={<Link className="button button-primary" href="/dashboard/chat"><FileUp size={17} />Import BOM</Link>} />
      <section className="panel saved-parts-panel">
        <div className="list-toolbar">
          <div className="toolbar-count" aria-live="polite"><strong>{filtered.length}</strong><span>{filtered.length === 1 ? 'part' : 'parts'}</span></div>
          <SearchField value={query} onChange={setQuery} />
        </div>
        {filtered.length ? (
          <>
            <div className="table-scroll desktop-parts-table" tabIndex={0} role="region" aria-label="Saved parts table">
              <table className="data-table">
                <thead><tr><th scope="col">Part number</th><th scope="col">Description</th><th scope="col" className="align-right">Qty</th><th scope="col">Date saved</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{filtered.map((part) => (
                  <tr key={part.id}>
                    <th scope="row" className="mono part-number">{part.mpn}</th>
                    <td>{part.part_name === part.mpn ? '—' : part.part_name}</td><td className="mono align-right">{part.quantity}</td>
                    <td><DateLabel value={part.created_at} /></td><td className="action-cell">{removeButton(part)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <ul className="mobile-part-list">{filtered.map((part) => (
              <li className="mobile-part-row" key={part.id}>
                <div className="mobile-part-top">
                  <div><strong className="mono part-number">{part.mpn}</strong>{part.part_name !== part.mpn && <p>{part.part_name}</p>}</div>
                  {removeButton(part)}
                </div>
                <div className="mobile-part-meta"><span>Qty <strong className="mono">{part.quantity}</strong></span><DateLabel value={part.created_at} /></div>
              </li>
            ))}</ul>
          </>
        ) : (
          <EmptyState icon={search ? <Search size={20} /> : <Boxes size={20} />}
            title={search ? 'No matching parts' : 'No parts saved yet'}
            description={search ? 'Try a different part number or description.' : 'Import a BOM or add a part from the overview.'} />
        )}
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
