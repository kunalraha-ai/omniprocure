import { assertApiSuccess, jsonRequest } from './api'

export const BOM_DRAFT_KEY = 'omniprocure-bom-draft'
const MAX_BOM_BYTES = 128 * 1024

export interface BomDraft {
  raw: string
  filename: string
  uploadId: string
  sessionId?: string
}

export interface LineItemResult {
  mpn: string
  part_name: string
  qty: number
  best_supplier: string | null
  price: number | null
  lead_time: string
  stock_status: 'In Stock' | 'Low Stock' | 'Below Minimum Order' | 'Out of Stock' | 'Price on Request' | 'Lookup Failed' | 'Not Found' | 'Not Checked'
  status: 'sourced' | 'partial' | 'unfound' | 'failed' | 'unchecked'
}

export interface BomSummary {
  totalItems: number
  sourced: number
  partial: number
  unfound: number
  failed: number
  unchecked: number
  estimatedCost: number
  saved: boolean
}

type BomEvent =
  | { type: 'started' | 'searching'; message: string }
  | { type: 'parsed'; count: number }
  | { type: 'line_item_result'; item: LineItemResult }
  | { type: 'error'; message: string }
  | ({ type: 'complete' } & BomSummary)

export async function readBom(file: File): Promise<BomDraft> {
  if (!/\.(csv|txt)$/i.test(file.name)) throw new Error('Choose a .csv or .txt file.')
  if (file.size > MAX_BOM_BYTES) throw new Error('BOM files must be 128 KiB or smaller.')
  const raw = await file.text()
  if (!raw.trim()) throw new Error('This BOM file is empty.')
  return { raw, filename: file.name, uploadId: crypto.randomUUID() }
}

export async function sourceBom(
  draft: BomDraft,
  options: { sessionId?: string; signal?: AbortSignal; onEvent?: (event: BomEvent) => void } = {},
) {
  if (new TextEncoder().encode(draft.raw).length > MAX_BOM_BYTES) {
    throw new Error('BOM files must be 128 KiB or smaller.')
  }
  const response = await fetch('/api/bom', {
    ...jsonRequest('POST', { ...draft, sessionId: options.sessionId, save: !!options.sessionId }),
    signal: options.signal,
  })
  await assertApiSuccess(response)
  if (!response.body) throw new Error('No sourcing results were received.')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const event: BomEvent = JSON.parse(line.slice(6))
        if (event.type === 'error') throw new Error(event.message)
        options.onEvent?.(event)
        if (event.type === 'complete') return event
      }
      if (done) throw new Error('The sourcing connection ended early. Please try again.')
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
