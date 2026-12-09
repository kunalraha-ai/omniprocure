export async function assertApiSuccess(response: Response) {
  if (response.ok) return
  const body = await response.json().catch(() => null)
  const detail = body?.detail
  const message = typeof detail === 'string'
    ? detail
    : Array.isArray(detail) && typeof detail[0]?.msg === 'string'
      ? detail[0].msg
      : 'The request could not be completed. Please try again.'
  throw new Error(message)
}

export async function api<T = void>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  await assertApiSuccess(response)
  return response.status === 204 ? undefined as T : response.json()
}

let workspaceRequest: Promise<void> | undefined

export function openWorkspace() {
  workspaceRequest ??= api<void>('/api/workspace').finally(() => { workspaceRequest = undefined })
  return workspaceRequest
}

export function jsonRequest(method: 'POST' | 'PATCH', data: object): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
}

export interface TrackedPart {
  id: number
  mpn: string
  part_name: string
  quantity: number
  created_at: string
}

export interface SourcingAlert {
  id: number
  mpn: string
  urgency: 'high' | 'medium' | 'low'
  summary: string
  recommendation: string | null
  is_read: boolean
  created_at: string
}

export async function fetchRows<T>(path: '/api/parts' | '/api/alerts') {
  const rows: T[] = []
  while (true) {
    const page = await api<T[]>(path + '?offset=' + rows.length)
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}
