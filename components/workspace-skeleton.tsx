import { BrandGlyph, Skeleton } from './ui-shared'

function PanelSkeleton({ rows }: { rows: number }) {
  return (
    <div className="panel">
      <div className="panel-heading"><Skeleton className="skeleton-heading" /></div>
      {Array.from({ length: rows }, (_, index) => (
        <div className="skeleton-panel-row" key={index}>
          <Skeleton className="skeleton-label" />
          <Skeleton className="skeleton-number" />
        </div>
      ))}
    </div>
  )
}

function ChatSkeleton() {
  return (
    <div className="chat-layout">
      <div className="chat-history">
        <div className="history-heading"><Skeleton className="skeleton-heading" /></div>
        <div className="history-skeleton"><Skeleton /><Skeleton /><Skeleton /></div>
      </div>
      <div className="chat-main">
        <BrandGlyph size={360} className="chat-watermark" />
        <div className="chat-toolbar"><Skeleton className="skeleton-heading" /></div>
        <div className="message-list">
          <Skeleton className="skeleton-bubble skeleton-bubble-user" />
          <Skeleton className="skeleton-bubble" />
        </div>
        <div className="chat-composer skeleton-composer"><Skeleton className="skeleton-label" /></div>
      </div>
    </div>
  )
}

export function WorkspaceSkeleton({ pathname, title }: { pathname: string; title: string }) {
  return (
    <>
      <p className="sr-only" role="status">Loading {title.toLowerCase()}…</p>
      <div className={`page-stack workspace-skeleton${pathname === '/dashboard/chat' ? ' chat-page' : ''}`} aria-hidden="true">
        <div className="page-heading">
          <div className="skeleton-page-heading">
            <Skeleton className="skeleton-title" />
            <Skeleton />
          </div>
        </div>
        {pathname === '/dashboard' ? (
          <>
            <div className="metric-grid">
              {Array.from({ length: 3 }, (_, index) => (
                <div className="metric-card" key={index}>
                  <Skeleton className="metric-icon" />
                  <Skeleton className="metric-label skeleton-label" />
                  <Skeleton className="metric-value skeleton-number" />
                </div>
              ))}
            </div>
            <div className="overview-columns"><PanelSkeleton rows={3} /><PanelSkeleton rows={3} /></div>
            <PanelSkeleton rows={2} />
          </>
        ) : pathname === '/dashboard/chat' ? <ChatSkeleton /> : pathname === '/dashboard/settings' ? (
          <div className="settings-content"><PanelSkeleton rows={1} /><PanelSkeleton rows={2} /></div>
        ) : <PanelSkeleton rows={5} />}
      </div>
    </>
  )
}
