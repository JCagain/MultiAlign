import type { BookOccurrenceRecord } from 'context-vocab/core'
import { alignSegmentSentences } from './align-sentences'
import type { Book, BookOccurrencePayload, Chapter, Segment } from './types'

export interface DeleteVersionImpact {
  invalidatedSourceCount: number
  removedRefCount: number
}

/**
 * Spec 6.11: Count exact occurrence impact before deleting a version.
 */
export function countDeleteVersionImpact(
  records: BookOccurrenceRecord[],
  targetVersionId: string
): DeleteVersionImpact {
  let invalidatedSourceCount = 0
  let removedRefCount = 0

  for (const rec of records) {
    const occ = rec.occurrence
    if (occ.source.kind !== 'external') continue
    const payload = occ.source.payload as BookOccurrencePayload | undefined
    if (!payload) continue

    if (payload.versionId === targetVersionId) {
      invalidatedSourceCount++
    }
    if (payload.refs && Object.prototype.hasOwnProperty.call(payload.refs, targetVersionId)) {
      removedRefCount++
    }
  }

  return { invalidatedSourceCount, removedRefCount }
}

/**
 * Spec 6.11: Delete a version from a book.
 * - Rejects if `book.versions.length <= 2`.
 * - Keeps remaining version.ids unchanged.
 * - If position 0 was deleted, remaining position 1 becomes new base (pos 0).
 * - If `defaultRefVersionId === targetVersionId`, resets to remaining position 1's version.id.
 * - Cleans empty segments, transfers chapter pointers, and recomputes sentGroups.
 */
export function deleteVersionFromBook(
  book: Book,
  targetVersionId: string
): Book {
  if (book.versions.length <= 2) {
    throw new Error('至少保留 2 个版本，如需删除请删除整本书')
  }

  const delIndex = book.versions.findIndex((v) => v.id === targetVersionId)
  if (delIndex === -1) {
    throw new Error('未找到要删除的版本')
  }

  const nextVersions = book.versions.filter((_, idx) => idx !== delIndex)
  const nextDefaultRefVersionId =
    book.defaultRefVersionId === targetVersionId
      ? nextVersions[1]?.id ?? nextVersions[0].id
      : book.defaultRefVersionId

  const rawSegments: Segment[] = []
  const deletedSegToNext = new Map<string, string>()

  const filteredWithIds = book.segments.map((seg) => ({
    id: seg.id,
    cells: seg.cells.filter((_, idx) => idx !== delIndex),
    score: seg.score
  }))

  for (let i = 0; i < filteredWithIds.length; i++) {
    const item = filteredWithIds[i]
    const hasParas = item.cells.some((c) => c.paras.length > 0)
    if (hasParas) {
      rawSegments.push({
        id: item.id,
        cells: item.cells,
        sentGroups: alignSegmentSentences(item.cells, nextVersions),
        score: item.cells.every((c) => c.paras.length > 0) ? item.score : undefined
      })
    } else {
      let target: string | undefined
      for (let j = i + 1; j < filteredWithIds.length; j++) {
        if (filteredWithIds[j].cells.some((c) => c.paras.length > 0)) {
          target = filteredWithIds[j].id
          break
        }
      }
      if (!target && rawSegments.length > 0) {
        target = rawSegments[rawSegments.length - 1].id
      }
      if (target) deletedSegToNext.set(item.id, target)
    }
  }

  const keptIds = new Set(rawSegments.map((s) => s.id))
  const nextChapters: Chapter[] = []
  for (const ch of book.chapters) {
    if (keptIds.has(ch.segmentId)) {
      nextChapters.push(ch)
    } else {
      const mapped = deletedSegToNext.get(ch.segmentId)
      if (mapped && keptIds.has(mapped)) {
        nextChapters.push({ ...ch, segmentId: mapped })
      }
    }
  }

  return {
    ...book,
    versions: nextVersions,
    defaultRefVersionId: nextDefaultRefVersionId,
    segments: rawSegments,
    chapters: nextChapters,
    updatedAt: Date.now()
  }
}
