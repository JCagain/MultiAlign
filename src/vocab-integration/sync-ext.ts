import {
  prettyJson,
  registerSettingsMerger,
  registerSyncFileExtension,
  updateOccurrencesByBook
} from 'context-vocab'
import {
  isBookTombstoneActive,
  mergeBook,
  mergeBookIndex,
  mergeReaderSettings,
  mergeReadingProgress,
  toBookIndexItem
} from '../core/merge-books'
import { relocateOccurrenceForBook } from '../core/relocate'
import type {
  Book,
  BookIndexItem,
  BookOccurrencePayload,
  ReadingProgress
} from '../core/types'
import { refreshReaderState } from './state'
import { getExtDB } from './storage-ext'

function parseBookIdFromPath(path: string): string | null {
  const m = /^books\/([^/]+)\.json$/.exec(path)
  if (!m || m[1] === 'index') return null
  return m[1]
}

export function registerReaderSyncExtensions(): void {
  // 1. books/index.json (priority: 10)
  registerSyncFileExtension({
    id: 'multialign-book-index',
    priority: 10,
    match: (path) => path === 'books/index.json',
    async getInitialPaths() {
      const db = await getExtDB()
      const idx = (await db.getAll('bookIndex')) as BookIndexItem[]
      return idx.length > 0 ? ['books/index.json'] : []
    },
    async pullAndMerge(_path, remoteData, now) {
      const remoteObj = remoteData as { books?: BookIndexItem[] } | null
      const remoteItems = Array.isArray(remoteObj?.books) ? remoteObj!.books : []
      const db = await getExtDB()
      const localItems = (await db.getAll('bookIndex')) as BookIndexItem[]
      const merged = mergeBookIndex(localItems, remoteItems, now)

      await db.clear('bookIndex')
      for (const item of merged) {
        await db.put('bookIndex', item)
        if (item.deleted) {
          const existingBook = (await db.get('books', item.id)) as Book | undefined
          if (existingBook && isBookTombstoneActive(item, existingBook.updatedAt)) {
            await db.delete('books', item.id)
            await updateOccurrencesByBook(
              item.id,
              (occ) => {
                if (occ.source.kind !== 'external') return null
                const p = occ.source.payload as BookOccurrencePayload | undefined
                if (!p || p.segmentId === null) return null
                return {
                  source: {
                    ...occ.source,
                    payload: { ...p, segmentId: null, sentIndex: null }
                  }
                }
              },
              { app: 'multialign', syncOutbox: false }
            )
          }
        }
      }
      await refreshReaderState()
    },
    async serializeForPush() {
      const db = await getExtDB()
      const all = (await db.getAll('bookIndex')) as BookIndexItem[]
      return {
        content: prettyJson({ books: all }),
        summaryLabel: 'sync-book-index'
      }
    }
  })

  // 2. books/<id>.json (priority: 20)
  registerSyncFileExtension({
    id: 'multialign-books',
    priority: 20,
    match: (path) => /^books\/[^/]+\.json$/.test(path) && path !== 'books/index.json',
    async getInitialPaths() {
      const db = await getExtDB()
      const idx = (await db.getAll('bookIndex')) as BookIndexItem[]
      return idx.filter((b) => !b.deleted).map((b) => `books/${b.id}.json`)
    },
    async pullAndMerge(path, remoteData) {
      const bookId = parseBookIdFromPath(path)
      if (!bookId || !remoteData) return
      const remoteBook = remoteData as Book
      const db = await getExtDB()
      const idxItem = (await db.get('bookIndex', bookId)) as BookIndexItem | undefined
      const localBook = (await db.get('books', bookId)) as Book | undefined

      const winner = mergeBook(localBook, remoteBook, idxItem)
      if (!winner) {
        if (localBook) await db.delete('books', bookId)
        await refreshReaderState()
        return
      }

      if (!localBook || winner.updatedAt > localBook.updatedAt) {
        await db.put('books', winner)
        if (!idxItem || winner.updatedAt > idxItem.updatedAt) {
          await db.put('bookIndex', toBookIndexItem(winner))
        }
        if (localBook) {
          await updateOccurrencesByBook(
            bookId,
            (occ) => relocateOccurrenceForBook(winner, occ, localBook),
            { app: 'multialign' }
          )
        }
      }
      await refreshReaderState()
    },
    async onRemoteDelete(path, now) {
      const bookId = parseBookIdFromPath(path)
      if (!bookId) return
      const db = await getExtDB()
      const existingIdx = (await db.get('bookIndex', bookId)) as BookIndexItem | undefined
      const existingBook = (await db.get('books', bookId)) as Book | undefined
      await db.delete('books', bookId)

      const baseIdx: BookIndexItem = existingIdx ??
        (existingBook
          ? toBookIndexItem(existingBook)
          : {
              id: bookId,
              title: '已删除书籍',
              versions: [],
              defaultRefVersionId: '',
              updatedAt: now
            })

      await db.put('bookIndex', {
        ...baseIdx,
        deleted: true,
        deletedAt: Math.max(now, baseIdx.deletedAt ?? 0),
        updatedAt: Math.max(now, baseIdx.updatedAt)
      })

      await updateOccurrencesByBook(
        bookId,
        (occ) => {
          if (occ.source.kind !== 'external') return null
          const p = occ.source.payload as BookOccurrencePayload | undefined
          if (!p || p.segmentId === null) return null
          return {
            source: {
              ...occ.source,
              payload: { ...p, segmentId: null, sentIndex: null }
            }
          }
        },
        { app: 'multialign', syncOutbox: false }
      )
      await refreshReaderState()
    },
    async serializeForPush(path, ctx) {
      const bookId = parseBookIdFromPath(path)
      if (!bookId) return undefined
      const db = await getExtDB()
      const idxItem = (await db.get('bookIndex', bookId)) as BookIndexItem | undefined
      const book = (await db.get('books', bookId)) as Book | undefined

      if (!book || isBookTombstoneActive(idxItem, book.updatedAt)) {
        if (ctx.remoteExists) {
          return { content: null, summaryLabel: `delete-book-${bookId}` }
        }
        return undefined
      }

      return {
        content: prettyJson(book),
        summaryLabel: `sync-book-${bookId}`
      }
    }
  })

  // 3. progress.json (priority: 30)
  registerSyncFileExtension({
    id: 'multialign-progress',
    priority: 30,
    match: (path) => path === 'progress.json',
    getInitialPaths: () => ['progress.json'],
    async pullAndMerge(_path, remoteData) {
      const remoteObj = remoteData as { items?: ReadingProgress[] } | null
      const remoteItems = Array.isArray(remoteObj?.items) ? remoteObj!.items : []
      const db = await getExtDB()
      const localItems = (await db.getAll('progress')) as ReadingProgress[]
      const merged = mergeReadingProgress(localItems, remoteItems)
      for (const item of merged) {
        await db.put('progress', item)
      }
      await refreshReaderState()
    },
    async serializeForPush() {
      const db = await getExtDB()
      const items = (await db.getAll('progress')) as ReadingProgress[]
      return {
        content: prettyJson({ items }),
        summaryLabel: 'sync-progress'
      }
    }
  })

  // 4. Settings merger for per-book bookPrefs
  registerSettingsMerger(mergeReaderSettings)
}
