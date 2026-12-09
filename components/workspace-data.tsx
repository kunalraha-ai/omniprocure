'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api, fetchRows, jsonRequest, openWorkspace, type SourcingAlert, type TrackedPart } from '@/lib/api'

type WorkspaceData = {
  parts: TrackedPart[]
  alerts: SourcingAlert[]
  apiCalls: number
}

type WorkspaceValue = WorkspaceData & {
  loading: boolean
  ready: boolean
  error: string
  refresh: () => Promise<void>
  addPart: (mpn: string) => Promise<void>
  removePart: (id: number) => Promise<void>
  changeRead: (id: number, read: boolean) => Promise<void>
  markAllRead: () => Promise<void>
  removeAlert: (id: number) => Promise<void>
  clear: (kind: 'parts' | 'alerts') => Promise<void>
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null)

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<WorkspaceData>({ parts: [], alerts: [], apiCalls: 0 })
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const initialized = useRef(false)
  const revision = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      await openWorkspace()
      const [parts, alerts, overview] = await Promise.all([
        fetchRows<TrackedPart>('/api/parts'),
        fetchRows<SourcingAlert>('/api/alerts'),
        api<{ stats: { apiCalls: number } }>('/api/dashboard'),
      ])
      if (request === revision.current) {
        setData({ parts, alerts, apiCalls: overview.stats.apiCalls })
        setReady(true)
        setError('')
      }
    } catch (problem) {
      if (request === revision.current) {
        setError(problem instanceof Error ? problem.message : 'Unable to load the workspace.')
      }
      throw problem
    } finally {
      if (request === revision.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    void refresh().catch(() => undefined)
  }, [refresh])

  async function update(path: string, request: RequestInit) {
    await api(path, request)
    await refresh().catch(() => undefined)
  }

  return (
    <WorkspaceContext.Provider value={{
      ...data, loading, ready, error, refresh,
      addPart: (mpn) => update('/api/parts', jsonRequest('POST', { mpn })),
      removePart: (id) => update('/api/parts/' + id, { method: 'DELETE' }),
      changeRead: (id, read) => update('/api/alerts/' + id, jsonRequest('PATCH', { is_read: read })),
      markAllRead: () => update('/api/alerts', { method: 'PATCH' }),
      removeAlert: (id) => update('/api/alerts/' + id, { method: 'DELETE' }),
      clear: (kind) => update('/api/' + kind, { method: 'DELETE' }),
    }}>
      {children}
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext)
  if (!workspace) throw new Error('WorkspaceProvider is required.')
  return workspace
}
