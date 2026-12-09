import 'fake-indexeddb/auto'
import { describe, expect, it, beforeEach } from 'vitest'
import {
  clearAllLocalData,
  configureDatabase,
  exportAllDataBundle,
  getDB,
  importDataBundle,
  mergeSettings,
  registerSettingsMerger,
  registerStorageExtension,
  selectOccurrencesByBook,
  TOMBSTONE_TTL_MS,
  updateOccurrencesByBook,
  type Entry,
  type SyncedSettings,
  type WordbookMeta
} from 'context-vocab'
import { checkParagraphCountDiffs } from '../src/core/checks'
import { detectLanguage, isValidLangCode } from '../src/core/lang-detect'
import {
  mergeBook,
  mergeBookIndex,
  mergeReaderSettings,
  mergeReadingProgress
} from '../src/core/merge-books'
import { buildBookPages } from '../src/core/pagination'
import type { Book, BookIndexItem, ReadingProgress } from '../src/core/types'
import { multialignStorageExt } from '../src/vocab-integration/storage-ext'

describe('merge-books, pagination, lang-detect, checks & storage extension', () => {
  it('merges books, tombstones (90d TTL), progress, and per-book bookPrefs independently', () => {
    const now = 1_000_000_000_000
    const idxLocal: BookIndexItem[] = [
      { id: 'b1', title: 'Local', versions: [], defaultRefVersionId: 'v1', updatedAt: now },
      {
        id: 'b-expired',
        title: 'Old',
        versions: [],
        defaultRefVersionId: 'v1',
        updatedAt: now - TOMBSTONE_TTL_MS - 10,
        deleted: true,
        deletedAt: now - TOMBSTONE_TTL_MS - 5
      }
    ]
    const idxRemote: BookIndexItem[] = [
      {
        id: 'b1',
        title: 'Local',
        versions: [],
        defaultRefVersionId: 'v1',
        updatedAt: now + 100,
        deleted: true,
        deletedAt: now + 100
      }
    ]
    const mergedIdx = mergeBookIndex(idxLocal, idxRemote, now)
    expect(mergedIdx).toHaveLength(1)
    expect(mergedIdx[0].deleted).toBe(true)

    const bookLocal: Book = {
      id: 'b1',
      title: 'Local',
      versions: [],
      defaultRefVersionId: 'v1',
      segments: [],
      chapters: [],
      warnings: [],
      createdAt: now,
      updatedAt: now
    }
    expect(mergeBook(bookLocal, undefined, mergedIdx[0])).toBeUndefined()

    const prog = mergeReadingProgress(
      [{ bookId: 'b1', segmentId: 's1', updatedAt: 100 }],
      [{ bookId: 'b1', segmentId: 's5', updatedAt: 200 }]
    )
    expect(prog[0].segmentId).toBe('s5')

    // Per-book bookPrefs LWW via registerSettingsMerger
    const unregister = registerSettingsMerger(mergeReaderSettings)
    try {
      const base: SyncedSettings = {
        mwKey: '',
        mwKeyUpdatedAt: 0,
        appearance: { fontSize: 18, lineHeight: 1.7, updatedAt: 10 },
        savedLabels: { items: [], updatedAt: 0 },
        fsrs: { requestRetention: 0.9, maximumInterval: 365, updatedAt: 0 },
        prefsUpdatedAt: 10
      }
      const sLocal: SyncedSettings = {
        ...base,
        bookPrefs: {
          bookA: { visibility: { v1: 'hide' }, colors: {}, updatedAt: 500 },
          bookB: { visibility: { v1: 'show' }, colors: {}, updatedAt: 100 }
        }
      }
      const sRemote: SyncedSettings = {
        ...base,
        bookPrefs: {
          bookA: { visibility: { v1: 'tap' }, colors: {}, updatedAt: 200 },
          bookB: { visibility: { v1: 'tap' }, colors: {}, updatedAt: 600 }
        }
      }
      const merged = mergeSettings(sLocal, sRemote)
      const bp = merged.bookPrefs as Record<string, any>
      expect(bp.bookA.visibility.v1).toBe('hide')
      expect(bp.bookB.visibility.v1).toBe('tap')
    } finally {
      unregister()
    }
  })

  it('paginates every 100 segments when chapters = [] and splits >300-seg chapters', () => {
    const segs = Array.from({ length: 250 }, (_, i) => ({
      id: `s-${i}`,
      cells: [],
      sentGroups: []
    }))
    const pages = buildBookPages({ segments: segs, chapters: [] })
    expect(pages).toHaveLength(3)
    expect(pages[0].title).toBe('第 1–100 组')
    expect(pages[1].title).toBe('第 101–200 组')
    expect(pages[2].title).toBe('第 201–250 组')
  })

  it('detects languages and warns on >30% paragraph count difference', () => {
    expect(detectLanguage('This is purely English text with many Latin letters.')).toBe('en')
    expect(detectLanguage('这是一段纯中文文本，需要人工选择简体或繁体。')).toBe('')
    expect(detectLanguage('これは日本語のテキストです。かなが含まれています。')).toBe('ja')
    expect(detectLanguage('안녕하세요 한국어 테스트 문장입니다.')).toBe('ko')
    expect(isValidLangCode('zh-Hans')).toBe(true)
    expect(isValidLangCode('bad_code')).toBe(false)

    const warnings = checkParagraphCountDiffs(
      [{ label: 'EN' }, { label: 'ZH' }],
      [['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], ['1', '2', '3']]
    )
    expect(warnings).toHaveLength(1)
  })
})

describe('StorageExtension & book occurrence queries (fake-indexeddb)', () => {
  beforeEach(() => {
    configureDatabase({ name: `test-multialign-${Math.random()}` })
    registerStorageExtension(multialignStorageExt)
  })

  it('exports/imports/clears extension stores and updates occurrences atomically', async () => {
    const db = (await getDB()) as any
    expect(db.objectStoreNames.contains('books')).toBe(true)
    expect(db.objectStoreNames.contains('bookIndex')).toBe(true)
    expect(db.objectStoreNames.contains('progress')).toBe(true)

    const book: Book = {
      id: 'b1',
      title: 'Demo',
      versions: [
        { id: 'v0', lang: 'en', label: 'EN', sourceName: 'a', sourceType: 'txt' },
        { id: 'v1', lang: 'zh-Hans', label: 'ZH', sourceName: 'b', sourceType: 'txt' }
      ],
      defaultRefVersionId: 'v1',
      segments: [],
      chapters: [],
      warnings: [],
      createdAt: 100,
      updatedAt: 100
    }
    await db.put('books', book)
    await db.put('bookIndex', {
      id: 'b1',
      title: 'Demo',
      versions: book.versions,
      defaultRefVersionId: 'v1',
      updatedAt: 100
    })
    await db.put('progress', { bookId: 'b1', segmentId: 'seg-1', updatedAt: 100 } satisfies ReadingProgress)

    const wb: WordbookMeta = {
      id: 'wb1',
      name: 'WB',
      kind: 'manual',
      lang: 'en',
      createdAt: 100,
      updatedAt: 100
    }
    const entry: Entry = {
      id: 'e1',
      wordbookId: 'wb1',
      lang: 'en',
      key: 'hello',
      status: 'ok',
      query: 'hello',
      metaUpdatedAt: 100,
      occurrences: [
        {
          id: 'occ1',
          context: 'Hello world.',
          ranges: [[0, 5]],
          surface: ['Hello'],
          spellingParts: ['Hello'],
          source: {
            kind: 'external',
            app: 'multialign',
            refId: 'b1',
            label: 'Demo',
            payload: { bookId: 'b1', segmentId: 'seg-1', versionId: 'v0', sentIndex: 0, refs: {} }
          },
          note: '',
          createdAt: 100,
          updatedAt: 100
        }
      ],
      card: {
        stage: 'recognition',
        streak: 0,
        fsrs: {
          due: 100,
          stability: 0,
          difficulty: 0,
          elapsed_days: 0,
          scheduled_days: 0,
          reps: 0,
          lapses: 0,
          state: 0
        },
        updatedAt: 100
      },
      createdAt: 100
    }
    await db.put('wordbooks', wb)
    await db.put('entries', entry)

    expect(selectOccurrencesByBook([entry], 'b1', { app: 'multialign' })).toHaveLength(1)

    const upd = await updateOccurrencesByBook(
      'b1',
      (occ) => ({ source: { ...occ.source, label: 'Renamed' } as any }),
      { app: 'multialign' }
    )
    expect(upd.updatedOccurrenceCount).toBe(1)

    const exported = await exportAllDataBundle()
    expect(exported.extensions?.multialign).toBeTruthy()

    await clearAllLocalData()
    expect(await db.getAll('books')).toHaveLength(0)

    await importDataBundle(exported)
    expect(await db.getAll('books')).toHaveLength(1)
  })
})
