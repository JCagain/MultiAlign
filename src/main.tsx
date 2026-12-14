import { render } from 'preact'
import {
  bootstrapVocab,
  configureDatabase,
  onAppStateRefresh,
  registerStorageExtension
} from 'context-vocab'
import './styles/reader.css'
import { initRouterListener, mapVocabPathToReaderRoute, navigateReader } from './ui/router'
import { Shell } from './ui/Shell'
import { refreshReaderState } from './vocab-integration/state'
import { multialignStorageExt } from './vocab-integration/storage-ext'
import { registerReaderSyncExtensions } from './vocab-integration/sync-ext'
import {
  ExternalBookRefs,
  getBookJumpState,
  jumpToBookOccurrence,
  ReaderLineHeightControl
} from './vocab-integration/ui-ext'

// Strict synchronous registration order before first getDB() / bootstrapVocab() (Spec 2.2):
// 1. Database name isolation
configureDatabase({ name: 'multialign-vocab' })

// 2. Storage extension (books / bookIndex / progress)
registerStorageExtension(multialignStorageExt)

// 3. Sync file extensions (books/index.json, books/<id>.json, progress.json)
// 4. Settings merger (per-book bookPrefs LWW)
registerReaderSyncExtensions()

// 5. Subscribe to app state refresh (startup, sync, import, clear)
onAppStateRefresh(() => refreshReaderState())

// Initialize hash router listener
initRouterListener()

// 6. Render Shell (with <LookupModalHost /> & <Toast />) and bootstrapVocab
const root = document.getElementById('app')
if (root) {
  render(<Shell loading />, root)
}

void bootstrapVocab({
  ensureDefaultWordbook: true,
  startSync: true,
  autoBackfill: true,
  dictBaseUrl: '/ContextVocab/dict/',
  customNavigate: mapVocabPathToReaderRoute,
  ui: {
    lockUiLang: 'zh',
    supportedTargetLangs: ['en'],
    emptyWelcomeAction: {
      title: '还没有生词',
      description: '去书架打开一本书或导入对照文本，在英文正文里划词即可收词。',
      buttonLabel: '前往书架',
      onClick: () => navigateReader('/books')
    },
    renderExtraRefs: (occ) => <ExternalBookRefs occ={occ} />,
    getJumpToSourceState: (occ) => getBookJumpState(occ),
    onJumpToSource: (occ) => jumpToBookOccurrence(occ),
    renderExtraAppearance: () => <ReaderLineHeightControl />
  }
}).finally(() => {
  if (root) {
    render(<Shell />, root)
  }
})
