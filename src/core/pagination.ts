import type { Book, Segment } from './types'

export interface ReaderPageSlice {
  pageIndex: number
  title: string
  level: 1 | 2 | 3
  startSegIndex: number
  endSegIndex: number // exclusive
  segments: Segment[]
}

const MAX_CHAPTER_SEGMENTS = 300
const CHUNK_SIZE = 100

/**
 * Spec 8.2 Pagination & TOC:
 * - When `book.chapters.length > 0`:
 *   - Preamble before first level-1 chapter gets its own page if non-empty.
 *   - Each level-1 chapter is a page; if > 300 segments, split by level-2 chapters inside it;
 *     if any sub-page still > 300 segments, split into chunks of 100 segments.
 * - When `book.chapters.length === 0`:
 *   - Paginate every 100 segments ("第 1–100 组", "第 101–200 组", ...).
 */
export function buildBookPages(book: Pick<Book, 'segments' | 'chapters'>): ReaderPageSlice[] {
  const { segments, chapters } = book
  if (segments.length === 0) return []

  const segIndexMap = new Map<string, number>()
  segments.forEach((s, i) => segIndexMap.set(s.id, i))

  if (chapters.length === 0) {
    return splitIntoChunks(segments, 0, segments.length, null, 1)
  }

  const l1Chapters = chapters
    .filter((c) => c.level === 1 && segIndexMap.has(c.segmentId))
    .map((c) => ({ ...c, segIndex: segIndexMap.get(c.segmentId)! }))
    .sort((a, b) => a.segIndex - b.segIndex)

  if (l1Chapters.length === 0) {
    return splitIntoChunks(segments, 0, segments.length, null, 1)
  }

  const pages: ReaderPageSlice[] = []

  // Preamble
  if (l1Chapters[0].segIndex > 0) {
    const end = l1Chapters[0].segIndex
    if (end > MAX_CHAPTER_SEGMENTS) {
      pages.push(...splitIntoChunks(segments, 0, end, '前言', 1))
    } else {
      pages.push({
        pageIndex: pages.length,
        title: '前言',
        level: 1,
        startSegIndex: 0,
        endSegIndex: end,
        segments: segments.slice(0, end)
      })
    }
  }

  const l2Chapters = chapters
    .filter((c) => c.level === 2 && segIndexMap.has(c.segmentId))
    .map((c) => ({ ...c, segIndex: segIndexMap.get(c.segmentId)! }))
    .sort((a, b) => a.segIndex - b.segIndex)

  for (let i = 0; i < l1Chapters.length; i++) {
    const ch = l1Chapters[i]
    const start = ch.segIndex
    const end = i + 1 < l1Chapters.length ? l1Chapters[i + 1].segIndex : segments.length
    const count = end - start
    if (count <= 0) continue

    if (count <= MAX_CHAPTER_SEGMENTS) {
      pages.push({
        pageIndex: pages.length,
        title: ch.title,
        level: 1,
        startSegIndex: start,
        endSegIndex: end,
        segments: segments.slice(start, end)
      })
      continue
    }

    // Split by level-2 chapters inside [start, end)
    const subL2 = l2Chapters.filter((c) => c.segIndex > start && c.segIndex < end)
    if (subL2.length === 0) {
      pages.push(...splitIntoChunks(segments, start, end, ch.title, 1))
    } else {
      // Part of L1 before first L2
      const firstL2Start = subL2[0].segIndex
      if (firstL2Start - start > MAX_CHAPTER_SEGMENTS) {
        pages.push(...splitIntoChunks(segments, start, firstL2Start, ch.title, 1))
      } else if (firstL2Start > start) {
        pages.push({
          pageIndex: pages.length,
          title: ch.title,
          level: 1,
          startSegIndex: start,
          endSegIndex: firstL2Start,
          segments: segments.slice(start, firstL2Start)
        })
      }

      for (let j = 0; j < subL2.length; j++) {
        const l2 = subL2[j]
        const s2 = l2.segIndex
        const e2 = j + 1 < subL2.length ? subL2[j + 1].segIndex : end
        if (e2 - s2 > MAX_CHAPTER_SEGMENTS) {
          pages.push(...splitIntoChunks(segments, s2, e2, l2.title, 2))
        } else {
          pages.push({
            pageIndex: pages.length,
            title: l2.title,
            level: 2,
            startSegIndex: s2,
            endSegIndex: e2,
            segments: segments.slice(s2, e2)
          })
        }
      }
    }
  }

  return pages.map((p, idx) => ({ ...p, pageIndex: idx }))
}

function splitIntoChunks(
  segments: Segment[],
  start: number,
  end: number,
  baseTitle: string | null,
  level: 1 | 2 | 3
): ReaderPageSlice[] {
  const out: ReaderPageSlice[] = []
  for (let s = start; s < end; s += CHUNK_SIZE) {
    const e = Math.min(s + CHUNK_SIZE, end)
    const rangeLabel = `第 ${s + 1}–${e} 组`
    out.push({
      pageIndex: out.length,
      title: baseTitle ? `${baseTitle}（${rangeLabel}）` : rangeLabel,
      level,
      startSegIndex: s,
      endSegIndex: e,
      segments: segments.slice(s, e)
    })
  }
  return out
}
