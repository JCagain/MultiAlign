import type { Occurrence, OccurrencePatch } from 'context-vocab/core'
import {
  buildInitialRefsForSentence,
  flattenCellSentences
} from './align-sentences'
import type { Book, BookOccurrencePayload, RefSentence, Segment } from './types'
import { resolveEffectiveRefVersionId } from './types'

function pruneRefsToActiveVersions(
  refs: Record<string, RefSentence> | undefined,
  activeVersionIds: Set<string>,
  sourceVersionId: string
): Record<string, RefSentence> {
  const out: Record<string, RefSentence> = {}
  if (!refs) return out
  for (const [verId, ref] of Object.entries(refs)) {
    if (verId === sourceVersionId) continue
    if (activeVersionIds.has(verId)) {
      out[verId] = { ...ref, sentIdx: [...ref.sentIdx] }
    }
  }
  return out
}

/**
 * Spec 6.10: Relocate a single occurrence against the current `book`.
 * Protects `manual: true` entries in `payload.refs` and user-edited `occurrence.translation`.
 */
export function relocateOccurrenceForBook(
  book: Book,
  occurrence: Occurrence,
  prevBook?: Book
): OccurrencePatch | null {
  if (occurrence.source.kind !== 'external') return null
  const rawPayload = occurrence.source.payload as BookOccurrencePayload | undefined
  if (!rawPayload || rawPayload.bookId !== book.id) return null

  const activeVersionIds = new Set(book.versions.map((v) => v.id))
  const vPos = book.versions.findIndex((v) => v.id === rawPayload.versionId)

  // Step 0: Source version itself was deleted
  if (vPos === -1) {
    const prunedRefs = pruneRefsToActiveVersions(
      rawPayload.refs,
      activeVersionIds,
      rawPayload.versionId
    )
    const nextPayload: BookOccurrencePayload = {
      ...rawPayload,
      segmentId: null,
      sentIndex: null,
      refs: prunedRefs
    }
    return {
      source: {
        ...occurrence.source,
        label: book.title,
        payload: nextPayload
      }
    }
  }

  // Record prevAutoTranslation before relocation
  const prevBookForEff = prevBook ?? book
  const prevEffRefId = resolveEffectiveRefVersionId(
    prevBookForEff,
    rawPayload.versionId
  )
  const prevAutoTranslation =
    prevEffRefId && rawPayload.refs?.[prevEffRefId]
      ? rawPayload.refs[prevEffRefId].text
      : undefined

  let matchedSeg: Segment | undefined
  let matchedSentIndex: number | null = null

  // Step 1: Check existing segmentId
  if (rawPayload.segmentId) {
    const seg = book.segments.find((s) => s.id === rawPayload.segmentId)
    if (seg) {
      const flattened = flattenCellSentences(seg.cells[vPos])
      if (
        rawPayload.sentIndex !== null &&
        rawPayload.sentIndex !== undefined &&
        flattened[rawPayload.sentIndex]?.text === occurrence.context
      ) {
        matchedSeg = seg
        matchedSentIndex = rawPayload.sentIndex
      } else {
        const hit = flattened.find((s) => s.text === occurrence.context)
        if (hit) {
          matchedSeg = seg
          matchedSentIndex = hit.sentIndex
        }
      }
    }
  }

  // Step 2: Search entire book in version vPos if Step 1 missed
  if (!matchedSeg) {
    const candidates: { segIndex: number; seg: Segment; sentIndex: number }[] = []
    for (let si = 0; si < book.segments.length; si++) {
      const seg = book.segments[si]
      const flattened = flattenCellSentences(seg.cells[vPos])
      for (const s of flattened) {
        if (s.text === occurrence.context) {
          candidates.push({ segIndex: si, seg, sentIndex: s.sentIndex })
          break
        }
      }
    }

    if (candidates.length === 1) {
      matchedSeg = candidates[0].seg
      matchedSentIndex = candidates[0].sentIndex
    } else if (candidates.length > 1) {
      let origSegIndex = -1
      if (prevBook && rawPayload.segmentId) {
        origSegIndex = prevBook.segments.findIndex(
          (s) => s.id === rawPayload.segmentId
        )
      }
      if (origSegIndex >= 0) {
        candidates.sort(
          (a, b) =>
            Math.abs(a.segIndex - origSegIndex) -
            Math.abs(b.segIndex - origSegIndex)
        )
      }
      matchedSeg = candidates[0].seg
      matchedSentIndex = candidates[0].sentIndex
    }
  }

  // Step 3: Not found anywhere -> invalidate segmentId & sentIndex, preserve context & remaining refs
  if (!matchedSeg || matchedSentIndex === null) {
    const prunedRefs = pruneRefsToActiveVersions(
      rawPayload.refs,
      activeVersionIds,
      rawPayload.versionId
    )
    const nextPayload: BookOccurrencePayload = {
      ...rawPayload,
      segmentId: null,
      sentIndex: null,
      refs: prunedRefs
    }
    return {
      source: {
        ...occurrence.source,
        label: book.title,
        payload: nextPayload
      }
    }
  }

  // Step 4: Located successfully -> update refs protecting manual: true & manual translation
  const autoRefs = buildInitialRefsForSentence(
    book,
    matchedSeg,
    vPos,
    matchedSentIndex
  )
  const nextRefs: Record<string, RefSentence> = {}

  for (const ver of book.versions) {
    if (ver.id === rawPayload.versionId) continue
    const existingRef = rawPayload.refs?.[ver.id]
    if (existingRef?.manual === true) {
      nextRefs[ver.id] = {
        text: existingRef.text,
        sentIdx: [...existingRef.sentIdx],
        manual: true
      }
    } else if (autoRefs[ver.id]) {
      nextRefs[ver.id] = autoRefs[ver.id]
    }
  }

  const nextEffRefId = resolveEffectiveRefVersionId(book, rawPayload.versionId)
  const nextAutoTranslation = nextEffRefId
    ? nextRefs[nextEffRefId]?.text
    : undefined

  const existingTrans = occurrence.translation?.trim() || undefined
  const shouldSyncTranslation =
    existingTrans === undefined || existingTrans === prevAutoTranslation

  const nextPayload: BookOccurrencePayload = {
    bookId: book.id,
    segmentId: matchedSeg.id,
    versionId: rawPayload.versionId,
    sentIndex: matchedSentIndex,
    refs: nextRefs
  }

  const patch: OccurrencePatch = {
    source: {
      ...occurrence.source,
      label: book.title,
      payload: nextPayload
    }
  }

  if (shouldSyncTranslation) {
    patch.translation = nextAutoTranslation
  }

  return patch
}

export interface LiveLocationResult {
  segmentId: string
  versionPos: number
  sentIndex: number
}

/**
 * Runtime reader fallback (Spec 8.6 & 10.2) when cross-device sync left payload slightly stale.
 */
export function resolveLiveOccurrenceLocation(
  book: Book,
  occurrence: Occurrence
): LiveLocationResult | null {
  if (occurrence.source.kind !== 'external') return null
  const payload = occurrence.source.payload as BookOccurrencePayload | undefined
  if (!payload || !payload.segmentId) return null

  const vPos = book.versions.findIndex((v) => v.id === payload.versionId)
  if (vPos === -1) return null

  const seg = book.segments.find((s) => s.id === payload.segmentId)
  if (seg) {
    const flattened = flattenCellSentences(seg.cells[vPos])
    if (
      payload.sentIndex !== null &&
      payload.sentIndex !== undefined &&
      flattened[payload.sentIndex]?.text === occurrence.context
    ) {
      return {
        segmentId: seg.id,
        versionPos: vPos,
        sentIndex: payload.sentIndex
      }
    }
    const inSeg = flattened.find((s) => s.text === occurrence.context)
    if (inSeg) {
      return {
        segmentId: seg.id,
        versionPos: vPos,
        sentIndex: inSeg.sentIndex
      }
    }
  }

  // Fallback search across book
  for (const candidateSeg of book.segments) {
    const flattened = flattenCellSentences(candidateSeg.cells[vPos])
    const hit = flattened.find((s) => s.text === occurrence.context)
    if (hit) {
      return {
        segmentId: candidateSeg.id,
        versionPos: vPos,
        sentIndex: hit.sentIndex
      }
    }
  }

  return null
}
