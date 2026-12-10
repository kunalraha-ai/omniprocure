'use client'

import { useEffect, useRef, useState, type DragEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowRight, Boxes, FileSpreadsheet, ListChecks, LoaderCircle, Search, Upload } from 'lucide-react'
import { BOM_DRAFT_KEY, readBom, sourceBom, type BomDraft, type BomSummary, type LineItemResult } from '@/lib/bom'
import { BrandMark, Skeleton, StatusPill } from './ui-shared'

const samples = [
  {
    name: 'IoT sensor board',
    raw: 'MPN,Description,Qty\nESP32-WROOM-32,Wi-Fi and Bluetooth module,24\nSTM32F103C8T6,ARM Cortex-M3 microcontroller,12\nAMS1117-3.3,Voltage regulator,50',
  },
  {
    name: 'Embedded controller',
    raw: 'MPN,Description,Qty\nSTM32F103C8T6,32-bit ARM MCU,10\nESP32-WROOM-32,Wireless module,8\nAMS1117-3.3,Voltage regulator,20',
  },
]

const preview = [
  { mpn: 'ESP32-WROOM-32', description: 'Wi-Fi and Bluetooth module', supplier: 'Mouser', price: 3.16 },
  { mpn: 'STM32F103C8T6', description: 'ARM Cortex-M3 microcontroller', supplier: 'DigiKey', price: 2.48 },
  { mpn: 'AMS1117-3.3', description: 'Voltage regulator', supplier: 'LCSC', price: null },
]

const tones = {
  'In Stock': 'success',
  'Low Stock': 'warning',
  'Below Minimum Order': 'warning',
  'Out of Stock': 'danger',
  'Price on Request': 'warning',
  'Lookup Failed': 'danger',
  'Not Found': 'neutral',
  'Not Checked': 'neutral',
} as const

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const unitPrice = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })

function SourcingPreview() {
  return (
    <div className="hero-visual">
      <section className="hero-window" aria-labelledby="sourcing-example">
        <div className="window-chrome">
          <FileSpreadsheet size={17} aria-hidden="true" /><span>Example BOM</span>
          <code>ATLAS-04.csv</code>
        </div>
        <div className="hero-window-content">
          <div className="preview-heading"><h2 id="sourcing-example">Project Atlas</h2><span>3 parts</span></div>
          <div className="preview-stats">
            <div><span>Estimated total</span><strong>$105.60</strong></div>
            <div><span>Parts with pricing</span><strong>2 <small>of 3</small></strong></div>
          </div>
          <div className="preview-table">
            <div className="preview-table-head"><span>Component</span><span>Unit price</span><span>Stock</span></div>
            {preview.map((row) => (
              <div className="preview-row" key={row.mpn}>
                <div><strong className="mono">{row.mpn}</strong><small>{row.description}</small></div>
                <div><b className="mono">{row.price === null ? '—' : usd.format(row.price)}</b><small>{row.supplier}</small></div>
                <StatusPill tone={row.price === null ? 'warning' : 'success'}>{row.price === null ? 'On request' : 'In stock'}</StatusPill>
              </div>
            ))}
          </div>
          <div className="preview-footer"><span>Total includes parts with a unit price.</span><a href="#bom-sandbox" className="subtle-link">Try your BOM <ArrowRight size={15} /></a></div>
        </div>
      </section>
    </div>
  )
}

export function LandingPage() {
  const router = useRouter()
  const [raw, setRaw] = useState('')
  const [filename, setFilename] = useState('BOM.txt')
  const [rows, setRows] = useState<LineItemResult[]>([])
  const [summary, setSummary] = useState<BomSummary | null>(null)
  const [completed, setCompleted] = useState<BomDraft | null>(null)
  const [progress, setProgress] = useState('')
  const [expectedRows, setExpectedRows] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const activeRequest = useRef<AbortController | null>(null)
  const pendingRows = progress ? Math.max(0, Math.min(3, (expectedRows ?? 3) - rows.length)) : 0

  useEffect(() => () => activeRequest.current?.abort(), [])

  function changeInput(text: string, name = 'BOM.txt') {
    setRaw(text)
    setFilename(name)
    setRows([])
    setSummary(null)
    setCompleted(null)
    setError('')
  }

  async function loadFile(file?: File) {
    if (!file || activeRequest.current) return
    try {
      const draft = await readBom(file)
      changeInput(draft.raw, draft.filename)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Unable to read this file.')
    }
  }

  async function processBom() {
    if (!raw.trim() || activeRequest.current) return
    const controller = new AbortController()
    activeRequest.current = controller
    setRows([])
    setSummary(null)
    setCompleted(null)
    setError('')
    setExpectedRows(null)
    setProgress('Reading BOM…')
    try {
      const draft = { raw, filename, uploadId: crypto.randomUUID() }
      const result = await sourceBom(draft, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'started' || event.type === 'searching') setProgress(event.message)
          if (event.type === 'parsed') setExpectedRows(event.count)
          if (event.type === 'line_item_result') setRows((current) => [...current, event.item])
        },
      })
      if (controller.signal.aborted) return
      setSummary(result)
      setCompleted(draft)
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'Unable to process this BOM.')
    } finally {
      activeRequest.current = null
      if (!controller.signal.aborted) setProgress('')
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    setDragging(false)
    void loadFile(event.dataTransfer.files[0])
  }

  function saveAndChat() {
    if (!completed) return
    try {
      sessionStorage.setItem(BOM_DRAFT_KEY, JSON.stringify(completed))
      router.push('/dashboard/chat')
    } catch {
      setError('Your browser blocked the transfer. Open Chat and upload the file there.')
    }
  }

  return (
    <main className="landing-page">
      <header className="landing-nav">
        <BrandMark />
        <nav aria-label="Main navigation"><a href="#how-it-works">How it works</a><a href="#bom-sandbox">BOM sandbox</a></nav>
        <Link className="button button-primary landing-open" href="/dashboard">Open Dashboard <ArrowRight size={17} /></Link>
      </header>
      <section className="landing-hero">
        <div className="hero-copy">
          <h1>Source components from your BOM.</h1>
          <p className="hero-description">Turn a bill of materials into a supplier shortlist. Compare stock, lead times, and unit prices, then save the parts for your next build.</p>
          <div className="hero-actions">
            <Link className="button button-primary button-large" href="/dashboard">Open Dashboard <ArrowRight size={18} /></Link>
            <a className="button button-secondary button-large" href="#bom-sandbox">Try a BOM <ArrowDown size={17} /></a>
          </div>
          <p className="hero-footnote">Start in a guest workspace.</p>
        </div>
        <SourcingPreview />
      </section>
      <section className="value-strip" id="how-it-works" aria-label="How it works">
        <div><ListChecks aria-hidden="true" size={20} /><div><strong>Import your BOM</strong><small>Paste a list or drop in a file.</small></div></div>
        <div><Search aria-hidden="true" size={20} /><div><strong>Compare suppliers</strong><small>Review stock, lead time, and price.</small></div></div>
        <div><Boxes aria-hidden="true" size={20} /><div><strong>Save your parts</strong><small>Keep your list in one workspace.</small></div></div>
      </section>
      <section className="sandbox-section" id="bom-sandbox" aria-labelledby="sandbox-heading">
        <div className="sandbox-intro">
          <h2 id="sandbox-heading">BOM sandbox</h2>
          <p>Try a sample or bring your own CSV or TXT file. You can save the parts even when supplier lookup is unavailable.</p>
        </div>
        <div className="sandbox-workspace">
          <div className="sandbox-card">
            <div className="sandbox-card-head">
              <div><h3>Import a bill of materials</h3><p>One part number per line, or a CSV with MPN, Description, and Qty columns.</p></div>
              <span className="file-type-badge"><FileSpreadsheet size={16} />CSV / TXT</span>
            </div>
            <label className="field-label" htmlFor="bom-input">Paste your BOM</label>
            <div className={`bom-dropzone${dragging ? ' bom-dropzone-active' : ''}`}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(!progress) }
              }}
              onDragLeave={(event) => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
              }}
              onDrop={handleDrop}>
              <textarea id="bom-input" value={raw} onChange={(event) => changeInput(event.target.value)} disabled={!!progress}
                placeholder={samples[0].raw} aria-describedby="bom-hint" />
              <div className="drop-footer">
                <span id="bom-hint"><Upload size={16} />Drop a file or</span>
                <button type="button" className="text-button" disabled={!!progress} onClick={() => inputRef.current?.click()}>browse files</button>
                <input ref={inputRef} hidden type="file" accept=".csv,.txt" onChange={(event) => {
                  void loadFile(event.currentTarget.files?.[0])
                  event.currentTarget.value = ''
                }} />
                {filename !== 'BOM.txt' && <span className="mono file-name">{filename}</span>}
              </div>
            </div>
            {error && <p role="alert" className="form-error">{error}</p>}
            <div className="sample-picker">
              <span>Sample BOMs</span>
              {samples.map((sample) => <button key={sample.name} type="button" disabled={!!progress}
                onClick={() => changeInput(sample.raw, sample.name + '.csv')}>{sample.name}</button>)}
            </div>
            <button type="button" className="button button-primary process-button" onClick={() => void processBom()} disabled={!!progress || !raw.trim()}>
              {progress ? <><LoaderCircle className="spin" size={17} />Processing BOM…</> : <>Process BOM <ArrowRight size={17} /></>}
            </button>
            {progress && <p className="panel-message" role="status">{progress}</p>}
          </div>
          {(rows.length > 0 || !!progress) && (
            <section className="bom-results" aria-labelledby="results-title">
              <div className="results-heading">
                <div><h3 id="results-title">BOM results</h3>{rows.length > 0 && <p className="lookup-note">{rows.length} {rows.length === 1 ? 'part' : 'parts'}</p>}</div>
                {!!summary?.unchecked && <StatusPill>Supplier lookup skipped</StatusPill>}
              </div>
              <div className="table-scroll" tabIndex={0} role="region" aria-label="BOM results table">
                <table className="data-table bom-table">
                  <thead><tr><th scope="col">MPN</th><th scope="col">Description</th><th scope="col" className="align-right">Qty</th><th scope="col">Best supplier</th><th scope="col" className="align-right">Unit price</th><th scope="col">Lead time</th><th scope="col">Stock</th></tr></thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.mpn}>
                        <th scope="row" className="mono part-number">{row.mpn}</th><td>{row.part_name || '—'}</td><td className="mono align-right">{row.qty}</td>
                        <td>{row.best_supplier || '—'}</td><td className="mono align-right">{row.price === null ? '—' : unitPrice.format(row.price)}</td>
                        <td>{row.lead_time}</td><td><StatusPill tone={tones[row.stock_status]}>{row.stock_status}</StatusPill></td>
                      </tr>
                    ))}
                    {Array.from({ length: pendingRows }, (_, index) => (
                      <tr className="bom-skeleton-row" key={index} aria-hidden="true">
                        {Array.from({ length: 7 }, (_, column) => <td key={column}><Skeleton /></td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {summary && (
                <div className="results-footer">
                  <p>{summary.sourced > 0 ? <>Estimated total for sourced lines <strong className="mono">{usd.format(summary.estimatedCost)}</strong></> : 'No priced offers cover the requested quantities.'}</p>
                  <button type="button" className="button button-primary" onClick={saveAndChat}>Save to My Parts <ArrowRight size={17} /></button>
                </div>
              )}
            </section>
          )}
        </div>
      </section>
      <footer className="landing-footer"><BrandMark /><a href="#bom-sandbox" className="subtle-link">BOM sandbox</a></footer>
    </main>
  )
}
