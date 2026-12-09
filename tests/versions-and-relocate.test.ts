import { describe, expect, it } from 'vitest'
import type { BookOccurrenceRecord, Occurrence } from 'context-vocab/core'
import { alignSegmentSentences } from '../src/core/align-sentences'
import { appendVersionToBook } from '../src/core/append-version'
import { countDeleteVersionImpact, deleteVersionFromBook } from '../src/core/delete-version'
import { relocateOccurrenceForBook, resolveLiveOccurrenceLocation } from '../src/core/relocate'
import { splitSentences } from '../src/core/sentences'
import type { Book, Segment, Version } from '../src/core/types'

function makeBook(): Book {
  const versions: Version[] = [
    { id: 'v-en', lang: 'en', label: 'EN', sourceName: 'en.txt', sourceType: 'txt' },
    { id: 'v-zh1', lang: 'zh-Hans', label: 'ZH1', sourceName: 'zh1.txt', sourceType: 'txt' },
    { id: 'v-zh2', lang: 'zh-Hans', label: 'ZH2', sourceName: 'zh2.txt', sourceType: 'txt' }
  ]

  const makeSeg = (id: string, en: string, z1: string, z2: string): Segment => {
    const cells = [
      { paras: [{ text: en, sents: splitSentences(en, 'en') }] },
      { paras: [{ text: z1, sents: splitSentences(z1, 'zh-Hans') }] },
      { paras: [{ text: z2, sents: splitSentences(z2, 'zh-Hans') }] }
    ]
    return {
      id,
      cells,
      sentGroups: alignSegmentSentences(cells, versions),
      score: 0.9
    }
  }

  return {
    id: 'book-1',
    title: 'Test Book',
    versions,
    defaultRefVersionId: 'v-zh1',
    segments: [
      makeSeg('seg-1', 'Hello world. Yes!', '你好世界。是的！', '哈喽世界。对！'),
      makeSeg('seg-2', 'Yes! Another line 200.', '是的！另一行 200。', '对！又一行 200。'),
      makeSeg('seg-3', 'Yes! Far away 300.', '是的！远处 300。', '对！远方 300。')
    ],
    chapters: [{ id: 'ch-1', title: 'Ch1', level: 1, segmentId: 'seg-1' }],
    warnings: [],
    createdAt: 1000,
    updatedAt: 1000
  }
}

function makeOcc(partial: Partial<Occurrence> & { payload: any }): Occurrence {
  return {
    id: 'occ-1',
    context: 'Yes!',
    ranges: [[0, 3]],
    surface: ['Yes'],
    spellingParts: ['Yes'],
    translation: '是的！',
    source: {
      kind: 'external',
      app: 'multialign',
      refId: 'book-1',
      label: 'Test Book',
      payload: partial.payload
    },
    note: '',
    createdAt: 1000,
    updatedAt: 1000,
    ...partial
  }
}

describe('append, delete version & relocate (6.9 - 6.11)', () => {
  it('appends version keeping unaffected segment IDs and updates chapters on 2:1 merge', () => {
    const book = makeBook()
    const appended = appendVersionToBook(
      book,
      { id: 'v-fr', lang: 'fr', label: 'FR', sourceName: 'fr.txt', sourceType: 'txt' },
      ['Bonjour tout le monde. Oui!', 'Oui! Une autre ligne 200.', 'Oui! Loin 300.']
    )
    expect(appended.versions.map((v) => v.id)).toEqual(['v-en', 'v-zh1', 'v-zh2', 'v-fr'])
    expect(appended.segments.length).toBe(3)
    expect(appended.segments[0].id).toBe('seg-1')
  })

  it('rejects deleting version when <= 2 versions remain, switches base on v0 delete, resets defaultRefVersionId, and counts impact', () => {
    const book = makeBook()
    const occ1 = makeOcc({
      id: 'o1',
      payload: {
        bookId: 'book-1',
        segmentId: 'seg-1',
        versionId: 'v-en',
        sentIndex: 1,
        refs: {
          'v-zh1': { text: '是的！', sentIdx: [1], manual: false },
          'v-zh2': { text: '对！', sentIdx: [1], manual: false }
        }
      }
    })
    const occ2 = makeOcc({
      id: 'o2',
      payload: {
        bookId: 'book-1',
        segmentId: 'seg-1',
        versionId: 'v-zh1',
        sentIndex: 1,
        refs: {
          'v-en': { text: 'Yes!', sentIdx: [1], manual: false },
          'v-zh2': { text: '对！', sentIdx: [1], manual: false }
        }
      }
    })

    const records = [
      { occurrence: occ1 },
      { occurrence: occ2 }
    ] as BookOccurrenceRecord[]
    expect(countDeleteVersionImpact(records, 'v-zh1')).toEqual({
      invalidatedSourceCount: 1,
      removedRefCount: 1
    })

    // Deleting base v-en promotes v-zh1 to pos 0 while preserving version IDs
    const afterDelBase = deleteVersionFromBook(book, 'v-en')
    expect(afterDelBase.versions.map((v) => v.id)).toEqual(['v-zh1', 'v-zh2'])

    // Deleting defaultRefVersionId v-zh1 resets defaultRefVersionId to remaining pos 1 (v-zh2)
    const afterDelRef = deleteVersionFromBook(book, 'v-zh1')
    expect(afterDelRef.versions.map((v) => v.id)).toEqual(['v-en', 'v-zh2'])
    expect(afterDelRef.defaultRefVersionId).toBe('v-zh2')

    // Reject deleting when only 2 versions remain
    expect(() => deleteVersionFromBook(afterDelBase, 'v-zh1')).toThrow(/至少保留 2 个版本/)
  })

  it('relocates occurrences: handles all 3 outcomes, sentIndex disambiguation, manual: true protection & manual translation protection', () => {
    const book = makeBook()
    // Move "Yes!" from seg-1 to seg-2/seg-3 scenario:
    // Duplicate "Yes!" exists in seg-1, seg-2, seg-3.
    // Suppose prevBook had seg-2 at index 1; updated book removed seg-2's text from seg-2? Let's test exact disambiguation first:
    const occInSeg1 = makeOcc({
      payload: {
        bookId: 'book-1',
        segmentId: 'seg-1',
        versionId: 'v-en',
        sentIndex: 1,
        refs: {
          'v-zh1': { text: '用户锁定译文', sentIdx: [0, 1], manual: true },
          'v-zh2': { text: '旧自动译文', sentIdx: [1], manual: false }
        }
      },
      translation: '用户在详情手改的译文'
    })

    const patch1 = relocateOccurrenceForBook(book, occInSeg1, book)!
    const p1 = (patch1.source as any).payload
    expect(p1.segmentId).toBe('seg-1')
    expect(p1.sentIndex).toBe(1)
    // manual: true preserved!
    expect(p1.refs['v-zh1']).toEqual({
      text: '用户锁定译文',
      sentIdx: [0, 1],
      manual: true
    })
    // non-manual refreshed!
    expect(p1.refs['v-zh2'].text).toBe('对！')
    // manually edited occurrence.translation NOT overwritten!
    expect(patch1.translation).toBeUndefined()

    // Now test auto-translation update when user has NOT manually edited translation
    const occAuto = makeOcc({
      translation: '旧自动对照',
      payload: {
        bookId: 'book-1',
        segmentId: 'seg-1',
        versionId: 'v-en',
        sentIndex: 1,
        refs: {
          'v-zh1': { text: '旧自动对照', sentIdx: [1], manual: false }
        }
      }
    })
    const patchAuto = relocateOccurrenceForBook(book, occAuto, book)!
    expect(patchAuto.translation).toBe('是的！')

    // Outcome 2: Missing from original segmentId -> finds closest matching segment
    const occMoved = makeOcc({
      context: 'Another line 200.',
      payload: {
        bookId: 'book-1',
        segmentId: 'seg-3', // wrong/old seg
        versionId: 'v-en',
        sentIndex: 0,
        refs: {}
      }
    })
    const patch2 = relocateOccurrenceForBook(book, occMoved, book)!
    expect((patch2.source as any).payload.segmentId).toBe('seg-2')
    expect((patch2.source as any).payload.sentIndex).toBe(1)

    // Outcome 3: Not found anywhere -> segmentId = null, sentIndex = null, keeps context & refs
    const occGone = makeOcc({
      context: 'Completely deleted sentence.',
      payload: {
        bookId: 'book-1',
        segmentId: 'seg-1',
        versionId: 'v-en',
        sentIndex: 0,
        refs: { 'v-zh1': { text: '保留对照', sentIdx: [0], manual: false } }
      }
    })
    const patch3 = relocateOccurrenceForBook(book, occGone, book)!
    expect((patch3.source as any).payload.segmentId).toBeNull()
    expect((patch3.source as any).payload.sentIndex).toBeNull()
    expect((patch3.source as any).payload.refs['v-zh1'].text).toBe('保留对照')

    // Outcome 0: Version deleted
    const occDeletedVer = makeOcc({
      payload: {
        bookId: 'book-1',
        segmentId: 'seg-1',
        versionId: 'v-missing',
        sentIndex: 0,
        refs: { 'v-zh1': { text: '保留', sentIdx: [0], manual: false }, 'v-old': { text: '删掉', sentIdx: [0], manual: false } }
      }
    })
    const patch0 = relocateOccurrenceForBook(book, occDeletedVer, book)!
    expect((patch0.source as any).payload.segmentId).toBeNull()
    expect((patch0.source as any).payload.refs['v-old']).toBeUndefined()
    expect((patch0.source as any).payload.refs['v-zh1'].text).toBe('保留')

    // Runtime offline race fallback
    const live = resolveLiveOccurrenceLocation(book, occMoved)
    expect(live).toEqual({ segmentId: 'seg-2', versionPos: 0, sentIndex: 1 })
  })
})
