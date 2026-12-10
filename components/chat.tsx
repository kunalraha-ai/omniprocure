'use client'

import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import Link from 'next/link'
import { Dialog } from 'radix-ui'
import { ArrowRight, ArrowUp, FileText, History, MessageSquareText, Paperclip, Plus, RotateCcw, X } from 'lucide-react'
import { api, jsonRequest } from '@/lib/api'
import { BOM_DRAFT_KEY, readBom, sourceBom, type BomDraft } from '@/lib/bom'
import { BrandGlyph, PageHeading, Skeleton, StatusPill } from './ui-shared'
import { useWorkspace } from './workspace-data'

type Message = { role: 'user' | 'assistant'; content: string }
type Session = { session_id: string; content: string; created_at: string }
type PendingUpload = { draft: BomDraft; session: string }
type Phase = 'loading' | 'sending' | 'uploading' | null

const starters = [
  'What’s the stock on ESP32-WROOM-32?',
  'Show my unread alerts',
  'Which parts have I saved?',
]

function MessageText({ value }: { value: string }) {
  return value.split(/(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('\x60') && part.endsWith('\x60') && part.length > 2) return <code key={index}>{part.slice(1, -1)}</code>
    return part
  })
}

function ConversationList({ sessions, selected, onSelect, error, retry }: {
  sessions: Session[] | null; selected: string | null; onSelect: (id: string) => void; error: string; retry: () => void
}) {
  if (error) return <div className="history-empty" role="alert">{error} <button type="button" className="text-button" onClick={retry}>Try again</button></div>
  if (!sessions) return (
    <div className="history-skeleton">
      <span className="sr-only" role="status">Loading conversations…</span>
      <Skeleton /><Skeleton /><Skeleton />
    </div>
  )
  return sessions.length ? (
    <ul className="history-list">{sessions.map((session) => (
      <li key={session.session_id}>
        <button type="button" onClick={() => onSelect(session.session_id)} aria-current={selected === session.session_id ? 'true' : undefined}
          className={`history-item${selected === session.session_id ? ' history-item-active' : ''}`}>
          <MessageSquareText size={17} aria-hidden="true" /><span>{session.content}</span>
        </button>
      </li>
    ))}</ul>
  ) : <p className="history-empty">Your conversations will appear here.</p>
}

function AssistantAvatar({ large = false }: { large?: boolean }) {
  return <span className={large ? 'assistant-mark' : 'message-avatar'}><BrandGlyph size={large ? 26 : 18} /></span>
}

function PendingReply() {
  return (
    <div className="chat-message message-assistant pending-reply" aria-hidden="true">
      <AssistantAvatar />
      <div className="message-content">
        <Skeleton />
        <Skeleton className="skeleton-label" />
      </div>
    </div>
  )
}

export function ChatPage() {
  const { refresh } = useWorkspace()
  const [messages, setMessages] = useState<Message[]>([])
  const [sessions, setSessions] = useState<Session[] | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [phase, setPhase] = useState<Phase>(null)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [retryUpload, setRetryUpload] = useState<PendingUpload | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const busy = useRef(false)
  const resumed = useRef(false)

  const loadHistory = useCallback(() => api<{ sessions: Session[] }>('/api/chat').then(
    (result) => {
      setSessions(result.sessions)
      setHistoryError('')
    },
    () => setHistoryError('Unable to load history.'),
  ), [])

  useEffect(() => { void loadHistory() }, [loadHistory])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [messages, phase])

  function newChat() {
    if (busy.current) return
    setSessionId(null)
    setMessages([])
    setDraft('')
    setError('')
    setRetryUpload(null)
    composer.current?.focus()
  }

  async function select(id: string) {
    if (busy.current) return
    busy.current = true
    setPhase('loading')
    setHistoryOpen(false)
    setError('')
    setRetryUpload(null)
    try {
      const result = await api<{ messages: Message[] }>('/api/chat?sessionId=' + encodeURIComponent(id))
      setMessages(result.messages)
      setSessionId(id)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Unable to load this conversation.')
    } finally {
      setPhase(null)
      busy.current = false
    }
  }

  async function send(text: string) {
    const message = text.trim()
    if (!message || busy.current) return
    busy.current = true
    setPhase('sending')
    setError('')
    setRetryUpload(null)
    setDraft('')
    setMessages((current) => [...current, { role: 'user', content: message }])
    try {
      const result = await api<{ sessionId: string; reply: string }>('/api/chat', jsonRequest('POST', { message, sessionId }))
      setSessionId(result.sessionId)
      setMessages((current) => [...current, { role: 'assistant', content: result.reply }])
      void loadHistory()
      void refresh().catch(() => undefined)
    } catch (problem) {
      setMessages((current) => current.slice(0, -1))
      setDraft(message)
      setError(problem instanceof Error ? problem.message : 'Unable to send your message.')
    } finally {
      setPhase(null)
      busy.current = false
      composer.current?.focus()
    }
  }

  const upload = useCallback(async ({ draft: uploadDraft, session }: PendingUpload, retry = false) => {
    if (busy.current) return
    busy.current = true
    setPhase('uploading')
    setProgress('Reading BOM…')
    setError('')
    setRetryUpload(null)
    if (!retry) setMessages((current) => [...current, { role: 'user', content: `Uploaded ${uploadDraft.filename}` }])

    try {
      const result = await sourceBom(uploadDraft, {
        sessionId: session,
        onEvent: (event) => { if (event.type === 'searching') setProgress(event.message) },
      })
      if (!result.saved) throw new Error('The BOM could not be saved.')
      setSessionId(session)
      try {
        const saved = sessionStorage.getItem(BOM_DRAFT_KEY)
        if (saved && JSON.parse(saved).uploadId === uploadDraft.uploadId) sessionStorage.removeItem(BOM_DRAFT_KEY)
      } catch {
        // The completed upload is already saved in the workspace.
      }
      try {
        const history = await api<{ messages: Message[] }>('/api/chat?sessionId=' + encodeURIComponent(session))
        setMessages(history.messages)
      } catch {
        setMessages((current) => [...current, {
          role: 'assistant',
          content: `**BOM saved.** ${result.totalItems} parts added to your list.` +
            (result.unchecked ? ' Stock and pricing were skipped.' : ''),
        }])
      }
      void loadHistory()
      void refresh().catch(() => undefined)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Unable to save this BOM.')
      setRetryUpload({ draft: uploadDraft, session })
    } finally {
      setPhase(null)
      setProgress('')
      busy.current = false
    }
  }, [loadHistory, refresh])

  useEffect(() => {
    if (resumed.current) return
    const resume = window.setTimeout(() => {
      resumed.current = true
      try {
        const pending = sessionStorage.getItem(BOM_DRAFT_KEY)
        if (!pending) return
        const uploadDraft: BomDraft = JSON.parse(pending)
        const session = uploadDraft.sessionId ?? `session-${crypto.randomUUID()}`
        sessionStorage.setItem(BOM_DRAFT_KEY, JSON.stringify({ ...uploadDraft, sessionId: session }))
        void upload({ draft: uploadDraft, session })
      } catch {
        setError('Unable to reopen the BOM draft. Attach the file to try again.')
      }
    }, 0)
    return () => window.clearTimeout(resume)
  }, [upload])

  async function handleFile(file?: File) {
    if (!file || busy.current) return
    try {
      const uploadDraft = await readBom(file)
      await upload({ draft: uploadDraft, session: sessionId ?? `session-${crypto.randomUUID()}` })
    } catch (problem) {
      setRetryUpload(null)
      setError(problem instanceof Error ? problem.message : 'Unable to read this file.')
    }
  }

  function drop(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    setDragging(false)
    void handleFile(event.dataTransfer.files[0])
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void send(draft)
  }

  const history = {
    sessions, selected: sessionId, onSelect: (id: string) => void select(id),
    error: historyError, retry: () => { setHistoryError(''); void loadHistory() },
  }

  return (
    <div className="page-stack chat-page">
      <PageHeading title="Chat" description="Ask about suppliers, stock, and the parts in your workspace."
        action={<button className="button button-secondary" type="button" onClick={newChat} disabled={!!phase}><Plus size={18} />New chat</button>} />
      <div className="chat-layout">
        <aside className="chat-history" aria-label="Conversation history">
          <div className="history-heading">Conversation history</div>
          <ConversationList {...history} />
        </aside>
        <section className={`chat-main${dragging ? ' chat-main-dragging' : ''}`} aria-label="Sourcing assistant"
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); if (!busy.current) setDragging(true) }
          }}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
          }}
          onDrop={drop}>
          <BrandGlyph size={360} className="chat-watermark" />
          <div className="chat-toolbar">
            <Dialog.Root open={historyOpen} onOpenChange={setHistoryOpen}>
              <Dialog.Trigger asChild>
                <button className="icon-button chat-history-toggle" type="button" aria-label="Open conversation history"><History size={20} /></button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="mobile-scrim" />
                <Dialog.Content className="mobile-drawer mobile-drawer-open chat-history-mobile">
                  <div className="mobile-drawer-top">
                    <Dialog.Title>Conversation history</Dialog.Title>
                    <Dialog.Description className="sr-only">Choose a saved conversation.</Dialog.Description>
                    <Dialog.Close asChild><button className="icon-button" type="button" aria-label="Close conversation history"><X size={20} /></button></Dialog.Close>
                  </div>
                  <ConversationList {...history} />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <span>Sourcing assistant</span>
          </div>
          {phase === 'loading' ? (
            <div className="message-list" aria-hidden="true">
              <Skeleton className="skeleton-bubble skeleton-bubble-user" />
              <PendingReply />
            </div>
          ) : messages.length === 0 ? (
            <div className="chat-empty">
              <AssistantAvatar large />
              <h2>What are you sourcing?</h2>
              <p className="chat-empty-copy">Check a specific part, review alerts, or attach a BOM to start a list.</p>
              <div className="starter-prompts">
                {starters.map((prompt) => <button key={prompt} type="button" onClick={() => void send(prompt)} disabled={!!phase}>{prompt}<ArrowUp size={16} /></button>)}
              </div>
            </div>
          ) : (
            <div className="message-list" role="log" aria-label="Conversation">
              {messages.map((message, index) => (
                <article className={`chat-message message-${message.role}`} key={index}>
                  {message.role === 'assistant' && <AssistantAvatar />}
                  <div className="message-content">
                    <span className="sr-only">{message.role === 'assistant' ? 'Assistant' : 'You'}</span>
                    <p><MessageText value={message.content} /></p>
                    {message.content.startsWith('**BOM saved.**') && (
                      <div className="message-meta"><StatusPill tone="success">Saved</StatusPill>
                        <Link href="/dashboard/monitor">View parts <ArrowRight size={16} /></Link>
                      </div>
                    )}
                  </div>
                </article>
              ))}
              {(phase === 'sending' || phase === 'uploading') && <PendingReply />}
              <div ref={end} />
            </div>
          )}
          {phase && <p className="upload-progress" role="status">{phase === 'uploading' ? progress : phase === 'loading' ? 'Loading conversation…' : 'Checking your request…'}</p>}
          {error && (
            <div className="upload-error" role="alert"><span>{error}</span>
              {retryUpload && <button type="button" onClick={() => void upload(retryUpload, true)}><RotateCcw size={16} />Retry upload</button>}
            </div>
          )}
          {dragging && <div className="drop-overlay"><FileText size={25} /><strong>Drop a CSV or TXT BOM</strong></div>}
          <form className="chat-composer" onSubmit={submit}>
            <label className="sr-only" htmlFor="chat-message">Message the sourcing assistant</label>
            <textarea ref={composer} id="chat-message" value={draft} onChange={(event) => setDraft(event.target.value)}
              placeholder="Ask about a part, supplier, or BOM…" rows={2} maxLength={16000}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void send(draft)
                }
              }} />
            <div className="composer-footer">
              <div className="composer-actions">
                <button type="button" className="icon-button attachment-button" aria-label="Attach a CSV or TXT BOM" onClick={() => fileInput.current?.click()} disabled={!!phase}><Paperclip size={19} /></button>
                <input ref={fileInput} type="file" accept=".csv,.txt" hidden onChange={(event) => {
                  void handleFile(event.currentTarget.files?.[0])
                  event.currentTarget.value = ''
                }} />
                <span>CSV or TXT</span>
              </div>
              <button type="submit" className="send-button" aria-label="Send message" disabled={!draft.trim() || !!phase}><ArrowUp size={19} /></button>
            </div>
          </form>
        </section>
      </div>
      <p className="chat-disclaimer">Confirm pricing and availability with your distributor before placing an order.</p>
    </div>
  )
}
