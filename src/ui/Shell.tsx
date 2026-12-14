import type { VNode } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import {
  EntryDetailPage,
  fatalStorageErrorSignal,
  HomePage,
  LookupModalHost,
  PageErrorBoundary,
  ReviewPage,
  SettingsPage,
  syncStatusSignal,
  Toast,
  WordbookPage
} from 'context-vocab'
import {
  ExternalBookRefs,
  getBookJumpState,
  jumpToBookOccurrence,
  ReaderLineHeightControl
} from '../vocab-integration/ui-ext'
import { BookshelfPage } from './BookshelfPage'
import { ImportPage } from './ImportPage'
import { ReaderPage } from './ReaderPage'
import { ReviewAlignPage } from './ReviewAlignPage'
import { currentRouteSignal, navigateReader } from './router'

export function Shell({ loading }: { loading?: boolean } = {}): VNode {
  const route = currentRouteSignal.value
  const syncStatus = syncStatusSignal.value
  const fatalErr = fatalStorageErrorSignal.value
  const [isDesktop, setIsDesktop] = useState(
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setIsDesktop(window.innerWidth >= 1024)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const isBooksActive =
    route.name === 'books' ||
    route.name === 'import' ||
    route.name === 'reader' ||
    route.name === 'reviewAlign'
  const isWordbooksActive =
    route.name === 'wordbooks' ||
    route.name === 'wordbook' ||
    route.name === 'entry' ||
    route.name === 'review'
  const isSettingsActive = route.name === 'settings'

  const syncBadgeText =
    syncStatus.kind === 'syncing'
      ? '同步中...'
      : syncStatus.kind === 'error'
        ? '同步异常'
        : syncStatus.kind === 'offline'
          ? '离线'
          : syncStatus.kind === 'pending'
            ? syncStatus.lastSyncAt === 0 && syncStatus.pendingCount === 0
              ? '等待首次同步'
              : `待同步 (${syncStatus.pendingCount})`
            : syncStatus.kind === 'synced'
              ? '已同步'
              : '未配置同步'

  if (fatalErr) {
    return (
      <div className="ma-shell">
        <main className="ma-main">
          <div className="card stack">
            <h2 style={{ margin: 0 }}>本地存储不可用</h2>
            <p className="muted" style={{ margin: 0 }}>{fatalErr.message}</p>
            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => window.location.reload()}
              >
                刷新页面
              </button>
            </div>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="ma-shell">
      <header className="ma-topbar ma-no-print">
        <div className="ma-topbar-inner">
          <div className="ma-brand" onClick={() => navigateReader('/books')}>
            MultiAlign
          </div>
          <nav className="ma-nav">
            <button
              type="button"
              className={`ma-nav-btn ${isBooksActive ? 'is-active' : ''}`}
              onClick={() => navigateReader('/books')}
            >
              书架
            </button>
            <button
              type="button"
              className={`ma-nav-btn ${isWordbooksActive ? 'is-active' : ''}`}
              onClick={() => navigateReader('/wordbooks')}
            >
              生词本
            </button>
            <button
              type="button"
              className={`ma-nav-btn ${isSettingsActive ? 'is-active' : ''}`}
              onClick={() => navigateReader('/settings')}
            >
              设置
            </button>
          </nav>
          <div
            className={`ma-sync-badge status-${syncStatus.kind}`}
            title={syncStatus.errorMessage}
          >
            {syncBadgeText}
          </div>
        </div>
      </header>

      <main className="ma-main">
        {loading ? (
          <p role="status">加载中...</p>
        ) : (
          <PageErrorBoundary key={JSON.stringify(route)}>
            {route.name === 'books' && <BookshelfPage isDesktop={isDesktop} />}
            {route.name === 'import' && <ImportPage isDesktop={isDesktop} />}
            {route.name === 'reader' && (
              <ReaderPage
                bookId={route.bookId}
                initialSegId={route.segId}
                isDesktop={isDesktop}
              />
            )}
            {route.name === 'reviewAlign' && (
              <ReviewAlignPage bookId={route.bookId} isDesktop={isDesktop} />
            )}
            {route.name === 'wordbooks' && <HomePage />}
            {route.name === 'wordbook' && <WordbookPage wordbookId={route.wordbookId} />}
            {route.name === 'entry' && (
              <EntryDetailPage
                entryId={route.entryId}
                renderExtraRefs={(occ) => <ExternalBookRefs occ={occ} />}
                getJumpToSourceState={getBookJumpState}
                onJumpToSource={jumpToBookOccurrence}
              />
            )}
            {route.name === 'review' && (
              <ReviewPage
                initialWordbookId={route.wordbookId}
                renderExtraRefs={(occ) => <ExternalBookRefs occ={occ} />}
                getJumpToSourceState={getBookJumpState}
                onJumpToSource={jumpToBookOccurrence}
              />
            )}
            {route.name === 'settings' && (
              <SettingsPage
                renderExtraAppearance={() => <ReaderLineHeightControl />}
              />
            )}
          </PageErrorBoundary>
        )}
      </main>

      <LookupModalHost />
      <Toast />
    </div>
  )
}
