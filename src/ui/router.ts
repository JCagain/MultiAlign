import { signal } from '@preact/signals'
import {
  currentRoute as vocabCurrentRoute,
  parseHash as parseVocabHash,
  type Route as VocabRoute
} from 'context-vocab'

export type ReaderRoute =
  | { name: 'books' }
  | { name: 'import' }
  | { name: 'reader'; bookId: string; segId?: string }
  | { name: 'reviewAlign'; bookId: string }
  | { name: 'wordbooks' }
  | { name: 'wordbook'; wordbookId: string }
  | { name: 'entry'; entryId: string }
  | { name: 'review'; wordbookId?: string; mode?: 'new' | 'due' }
  | { name: 'settings' }

export function parseHashRoute(hash: string): ReaderRoute {
  const cleaned = hash.replace(/^#/, '') || '/'
  const [pathPart, queryPart] = cleaned.split('?')
  const params = new URLSearchParams(queryPart ?? '')
  const path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`

  if (path === '/' || path === '/books' || path === '/add') {
    return { name: 'books' }
  }
  if (path === '/import') {
    return { name: 'import' }
  }
  const reviewAlignMatch = /^\/books\/([^/]+)\/review$/.exec(path)
  if (reviewAlignMatch) {
    return { name: 'reviewAlign', bookId: decodeURIComponent(reviewAlignMatch[1]) }
  }
  const bookMatch = /^\/books\/([^/]+)$/.exec(path)
  if (bookMatch) {
    return {
      name: 'reader',
      bookId: decodeURIComponent(bookMatch[1]),
      segId: params.get('seg') ?? undefined
    }
  }
  if (path === '/wordbooks') {
    return { name: 'wordbooks' }
  }
  const wbMatch = /^\/wordbooks\/([^/]+)$/.exec(path)
  if (wbMatch) {
    return { name: 'wordbook', wordbookId: decodeURIComponent(wbMatch[1]) }
  }
  const entryMatch = /^\/entries\/([^/]+)$/.exec(path)
  if (entryMatch) {
    return { name: 'entry', entryId: decodeURIComponent(entryMatch[1]) }
  }
  if (path === '/review') {
    const mode = params.get('mode')
    return {
      name: 'review',
      wordbookId: params.get('wordbook') ?? undefined,
      ...(mode === 'new' || mode === 'due' ? { mode } : {})
    }
  }
  if (path === '/settings') {
    return { name: 'settings' }
  }
  return { name: 'books' }
}

export const currentRouteSignal = signal<ReaderRoute>(
  typeof window !== 'undefined' ? parseHashRoute(window.location.hash) : { name: 'books' }
)

let listenerAttached = false

export function initRouterListener(): void {
  if (typeof window === 'undefined' || listenerAttached) return
  listenerAttached = true
  vocabCurrentRoute.value = parseVocabHash(window.location.hash)
  window.addEventListener('hashchange', () => {
    const parsed = parseHashRoute(window.location.hash)
    if (window.location.hash === '#/add') {
      window.location.hash = '#/books'
      return
    }
    currentRouteSignal.value = parsed
    vocabCurrentRoute.value = parseVocabHash(window.location.hash)
  })
}

export function navigateReader(path: string): void {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (typeof window !== 'undefined') {
    const targetHash = `#${normalized}`
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash
    }
    currentRouteSignal.value = parseHashRoute(targetHash)
    vocabCurrentRoute.value = parseVocabHash(targetHash)
  }
}

export function mapVocabPathToReaderRoute(
  vocabPath: string,
  _route: VocabRoute
): void {
  if (vocabPath === '/add') {
    navigateReader('/books')
    return
  }
  navigateReader(vocabPath)
}
