import type { IDBPDatabase } from 'idb'
import {
  enqueueOutbox,
  getDB,
  getSyncedSettings,
  saveSyncedSettings,
  settingsSignal,
  updateOccurrencesByBook,
  type StorageExtension
} from 'context-vocab'
import {
  isBookTombstoneActive,
  mergeBook,
  mergeBookIndex,
  mergeReadingProgress,
  toBookIndexItem
} from '../core/merge-books'
import { relocateOccurrenceForBook } from '../core/relocate'
import {
  resolveEffectiveRefVersionId,
  type Book,
  type BookIndexItem,
  type BookOccurrencePayload,
  type BookPrefs,
  type ReadingProgress
} from '../core/types'
import { progressMapSignal, refreshReaderState } from './state'

export async function getExtDB(): Promise<IDBPDatabase<any>> {
  return (await getDB()) as unknown as IDBPDatabase<any>
}

export const multialignStorageExt: StorageExtension = {
  id: 'multialign',
  version: 2,
  stores: [
    { name: 'books', options: { keyPath: 'id' } },
    { name: 'bookIndex', options: { keyPath: 'id' } },
    { name: 'progress', options: { keyPath: 'bookId' } }
  ],
  async onExport(db: IDBPDatabase<any>) {
    const [books, bookIndex, progress] = await Promise.all([
      db.getAll('books') as Promise<Book[]>,
      db.getAll('bookIndex') as Promise<BookIndexItem[]>,
      db.getAll('progress') as Promise<ReadingProgress[]>
    ])
    return { books, bookIndex, progress }
  },
  async onImport(extData, _bundle, db) {
    if (!extData) return
    const outboxPaths = new Set<string>()

    const remoteIndex = Array.isArray(extData.bookIndex)
      ? (extData.bookIndex as BookIndexItem[])
      : []
    const remoteBooks = Array.isArray(extData.books) ? (extData.books as Book[]) : []
    const remoteProgress = Array.isArray(extData.progress)
      ? (extData.progress as ReadingProgress[])
      : []

    const localIndex = (await db.getAll('bookIndex')) as BookIndexItem[]
    const mergedIndex = mergeBookIndex(localIndex, remoteIndex)
    if (remoteIndex.length > 0 || mergedIndex.length !== localIndex.length) {
      await db.clear('bookIndex')
      for (const item of mergedIndex) {
        await db.put('bookIndex', item)
      }
      outboxPaths.add('books/index.json')
    }

    const indexById = new Map(mergedIndex.map((i) => [i.id, i]))
    const localBooks = (await db.getAll('books')) as Book[]
    const localBookById = new Map(localBooks.map((b) => [b.id, b]))
    const remoteBookById = new Map(remoteBooks.map((b) => [b.id, b]))
    const allBookIds = new Set([...localBookById.keys(), ...remoteBookById.keys()])

    for (const bookId of allBookIds) {
      const idxItem = indexById.get(bookId)
      const winner = mergeBook(
        localBookById.get(bookId),
        remoteBookById.get(bookId),
        idxItem
      )
      if (!winner) {
        if (localBookById.has(bookId)) {
          await db.delete('books', bookId)
          outboxPaths.add(`books/${bookId}.json`)
        }
      } else {
        const prev = localBookById.get(bookId)
        if (!prev || winner.updatedAt > prev.updatedAt) {
          await db.put('books', winner)
          outboxPaths.add(`books/${bookId}.json`)
        }
      }
    }

    if (remoteProgress.length > 0) {
      const localProg = (await db.getAll('progress')) as ReadingProgress[]
      const mergedProg = mergeReadingProgress(localProg, remoteProgress)
      for (const p of mergedProg) {
        await db.put('progress', p)
      }
      outboxPaths.add('progress.json')
    }

    return { outboxPaths: [...outboxPaths] }
  },
  async onClear(db: IDBPDatabase<any>) {
    await Promise.all([
      db.clear('books'),
      db.clear('bookIndex'),
      db.clear('progress')
    ])
  }
}

export async function getAllBookIndex(includeDeleted = false): Promise<BookIndexItem[]> {
  const db = await getExtDB()
  const items = (await db.getAll('bookIndex')) as BookIndexItem[]
  return includeDeleted ? items : items.filter((it) => !it.deleted)
}

export async function getBook(bookId: string): Promise<Book | undefined> {
  const db = await getExtDB()
  const idx = (await db.get('bookIndex', bookId)) as BookIndexItem | undefined
  const book = (await db.get('books', bookId)) as Book | undefined
  if (!book) return undefined
  if (isBookTombstoneActive(idx, book.updatedAt)) return undefined
  return book
}

export async function saveBook(
  book: Book,
  options: { prevBook?: Book; relocateOccurrences?: boolean } = {}
): Promise<void> {
  const db = await getExtDB()
  const nextBook: Book = { ...book, updatedAt: Math.max(Date.now(), book.updatedAt) }
  await db.put('books', nextBook)
  await db.put('bookIndex', toBookIndexItem(nextBook))

  if (options.relocateOccurrences) {
    await updateOccurrencesByBook(
      nextBook.id,
      (occ) => relocateOccurrenceForBook(nextBook, occ, options.prevBook),
      { app: 'multialign' }
    )
  }

  await enqueueOutbox(['books/index.json', `books/${nextBook.id}.json`])
  await refreshReaderState()
}

export async function renameBookLocal(bookId: string, newTitle: string): Promise<void> {
  const trimmed = newTitle.trim()
  if (!trimmed) return
  const book = await getBook(bookId)
  if (!book) return

  const db = await getExtDB()
  const now = Date.now()
  const nextBook: Book = { ...book, title: trimmed, updatedAt: now }
  await db.put('books', nextBook)
  await db.put('bookIndex', toBookIndexItem(nextBook))

  await updateOccurrencesByBook(
    bookId,
    (occ) => {
      if (occ.source.kind !== 'external') return null
      return {
        source: {
          ...occ.source,
          label: trimmed
        }
      }
    },
    { app: 'multialign' }
  )

  await enqueueOutbox(['books/index.json', `books/${bookId}.json`])
  await refreshReaderState()
}

export async function renameVersionLocal(
  bookId: string,
  versionId: string,
  newLabel: string
): Promise<void> {
  const trimmed = newLabel.trim()
  if (!trimmed) return
  const book = await getBook(bookId)
  if (!book) return

  const nextVersions = book.versions.map((v) =>
    v.id === versionId ? { ...v, label: trimmed } : v
  )
  const nextBook: Book = { ...book, versions: nextVersions, updatedAt: Date.now() }
  const db = await getExtDB()
  await db.put('books', nextBook)
  await db.put('bookIndex', toBookIndexItem(nextBook))

  await enqueueOutbox(['books/index.json', `books/${bookId}.json`])
  await refreshReaderState()
}

export async function updateDefaultRefVersionLocal(
  bookId: string,
  nextDefaultRefVersionId: string
): Promise<void> {
  const book = await getBook(bookId)
  if (!book) return
  if (!book.versions.some((v) => v.id === nextDefaultRefVersionId)) return

  const prevBook = book
  const nextBook: Book = {
    ...book,
    defaultRefVersionId: nextDefaultRefVersionId,
    updatedAt: Date.now()
  }
  const db = await getExtDB()
  await db.put('books', nextBook)
  await db.put('bookIndex', toBookIndexItem(nextBook))

  await updateOccurrencesByBook(
    bookId,
    (occ) => {
      if (occ.source.kind !== 'external') return null
      const payload = occ.source.payload as BookOccurrencePayload | undefined
      if (!payload) return null

      const prevEff = resolveEffectiveRefVersionId(prevBook, payload.versionId)
      const prevAuto = prevEff ? payload.refs?.[prevEff]?.text : undefined

      const nextEff = resolveEffectiveRefVersionId(nextBook, payload.versionId)
      const nextAuto = nextEff ? payload.refs?.[nextEff]?.text : undefined

      const existingTrans = occ.translation?.trim() || undefined
      if (existingTrans === undefined || existingTrans === prevAuto) {
        return { translation: nextAuto }
      }
      return null
    },
    { app: 'multialign' }
  )

  await enqueueOutbox(['books/index.json', `books/${bookId}.json`])
  await refreshReaderState()
}

export async function deleteBookLocal(bookId: string): Promise<void> {
  const db = await getExtDB()
  const now = Date.now()
  const existingIdx = (await db.get('bookIndex', bookId)) as BookIndexItem | undefined
  const existingBook = (await db.get('books', bookId)) as Book | undefined

  const baseIdx: BookIndexItem = existingIdx ??
    (existingBook ? toBookIndexItem(existingBook) : {
      id: bookId,
      title: '已删除书籍',
      versions: [],
      defaultRefVersionId: '',
      updatedAt: now
    })

  await db.put('bookIndex', {
    ...baseIdx,
    deleted: true,
    deletedAt: now,
    updatedAt: now
  } satisfies BookIndexItem)

  await db.delete('books', bookId)
  await db.delete('progress', bookId)

  await updateOccurrencesByBook(
    bookId,
    (occ) => {
      if (occ.source.kind !== 'external') return null
      const payload = occ.source.payload as BookOccurrencePayload | undefined
      if (!payload) return null
      return {
        source: {
          ...occ.source,
          payload: {
            ...payload,
            segmentId: null,
            sentIndex: null
          }
        }
      }
    },
    { app: 'multialign' }
  )

  await enqueueOutbox(['books/index.json', `books/${bookId}.json`, 'progress.json'])
  await refreshReaderState()
}

export async function saveReadingProgress(
  bookId: string,
  segmentId: string
): Promise<void> {
  const db = await getExtDB()
  const record: ReadingProgress = {
    bookId,
    segmentId,
    updatedAt: Date.now()
  }
  await db.put('progress', record)
  progressMapSignal.value = {
    ...progressMapSignal.value,
    [bookId]: record
  }
  await enqueueOutbox(['progress.json'])
}

export async function updateBookPrefsLocal(
  bookId: string,
  updater: (prev: BookPrefs) => BookPrefs
): Promise<void> {
  const current = await getSyncedSettings()
  const allPrefs = (current.bookPrefs ?? {}) as Record<string, BookPrefs>
  const prev: BookPrefs = allPrefs[bookId] ?? {
    visibility: {},
    colors: {},
    updatedAt: 0
  }
  const nextBookPrefs = updater(prev)
  const nextSettings = {
    ...current,
    bookPrefs: {
      ...allPrefs,
      [bookId]: {
        ...nextBookPrefs,
        updatedAt: Date.now()
      }
    }
  }
  await saveSyncedSettings(nextSettings, true)
  settingsSignal.value = nextSettings
}
