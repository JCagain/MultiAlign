import { alignSegmentSentences } from './align-sentences'
import { splitSentences } from './sentences'
import type { Chapter, Paragraph, Segment, Version } from './types'
import { isCjkLang } from './types'

export interface EditState {
  segments: Segment[]
  chapters: Chapter[]
  dirtySegmentIds?: string[]
}

function cloneSegment(seg: Segment): Segment {
  return {
    id: seg.id,
    cells: seg.cells.map((c) => ({
      paras: c.paras.map((p) => ({
        text: p.text,
        sents: p.sents.map(([s, e]) => [s, e] as [number, number])
      }))
    })),
    sentGroups: seg.sentGroups.map((g) => g.map((arr) => [...arr])),
    score: seg.score
  }
}

function cleanupEmptySegments(
  segments: Segment[],
  chapters: Chapter[],
  remapFallback: Map<string, string>
): { segments: Segment[]; chapters: Chapter[] } {
  const kept: Segment[] = []
  const deletedToTarget = new Map<string, string>()

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    const isEmpty = seg.cells.every((c) => c.paras.length === 0)
    if (!isEmpty) {
      kept.push(seg)
    } else {
      const explicitTarget = remapFallback.get(seg.id)
      if (explicitTarget) {
        deletedToTarget.set(seg.id, explicitTarget)
      } else {
        // Fallback to next non-empty or previous kept
        let target: string | undefined
        for (let j = i + 1; j < segments.length; j++) {
          if (segments[j].cells.some((c) => c.paras.length > 0)) {
            target = segments[j].id
            break
          }
        }
        if (!target && kept.length > 0) {
          target = kept[kept.length - 1].id
        }
        if (target) deletedToTarget.set(seg.id, target)
      }
    }
  }

  // Follow chain if remap target was itself deleted
  const resolveTarget = (id: string): string | undefined => {
    let cur = id
    const seen = new Set<string>()
    while (deletedToTarget.has(cur)) {
      if (seen.has(cur)) break
      seen.add(cur)
      cur = deletedToTarget.get(cur)!
    }
    return kept.some((s) => s.id === cur) ? cur : undefined
  }

  const nextChapters: Chapter[] = []
  for (const ch of chapters) {
    if (kept.some((s) => s.id === ch.segmentId)) {
      nextChapters.push(ch)
    } else {
      const mapped = resolveTarget(ch.segmentId)
      if (mapped) {
        nextChapters.push({ ...ch, segmentId: mapped })
      }
    }
  }

  return { segments: kept, chapters: nextChapters }
}

/** 1. Merge segment[segIndex] with segment[segIndex + 1]. */
export function mergeWithNextSegment(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number
): EditState {
  if (segIndex < 0 || segIndex >= segments.length - 1) {
    return { segments, chapters }
  }
  const nextSegs = segments.map((s, idx) =>
    idx === segIndex || idx === segIndex + 1 ? cloneSegment(s) : s
  )
  const first = nextSegs[segIndex]
  const second = nextSegs[segIndex + 1]

  for (let v = 0; v < first.cells.length; v++) {
    first.cells[v].paras.push(...second.cells[v].paras)
  }
  first.score = undefined
  nextSegs.splice(segIndex + 1, 1)

  const nextChapters = chapters.map((ch) =>
    ch.segmentId === second.id ? { ...ch, segmentId: first.id } : ch
  )

  return {
    segments: nextSegs,
    chapters: nextChapters,
    dirtySegmentIds: [first.id]
  }
}

/** 2. Split segment[segIndex] into two segments at paragraph index `splitParaIndex` (>= 1). */
export function splitSegmentAtPara(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number,
  splitParaIndex = 1
): EditState {
  if (segIndex < 0 || segIndex >= segments.length || splitParaIndex < 1) {
    return { segments, chapters }
  }
  const src = segments[segIndex]
  const canSplit = src.cells.some((c) => c.paras.length > splitParaIndex)
  if (!canSplit) {
    return { segments, chapters }
  }

  const first = cloneSegment(src)
  const second: Segment = {
    id: crypto.randomUUID(),
    cells: src.cells.map((c) => ({
      paras: c.paras.slice(splitParaIndex).map((p) => ({
        text: p.text,
        sents: p.sents.map(([s, e]) => [s, e] as [number, number])
      }))
    })),
    sentGroups: []
  }
  for (let v = 0; v < first.cells.length; v++) {
    first.cells[v].paras = first.cells[v].paras.slice(0, splitParaIndex)
  }
  first.score = undefined

  const nextSegs = [...segments]
  nextSegs.splice(segIndex, 1, first, second)

  return {
    segments: nextSegs,
    chapters,
    dirtySegmentIds: [first.id, second.id]
  }
}

/** 3. Move first paragraph of cell[segIndex][versionIndex] to end of cell[segIndex - 1][versionIndex]. */
export function moveFirstParaUp(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number,
  versionIndex: number
): EditState {
  if (segIndex <= 0 || segIndex >= segments.length) {
    return { segments, chapters }
  }
  const srcCell = segments[segIndex].cells[versionIndex]
  if (!srcCell || srcCell.paras.length === 0) {
    return { segments, chapters }
  }

  const nextSegs = segments.map((s, idx) =>
    idx === segIndex - 1 || idx === segIndex ? cloneSegment(s) : s
  )
  const prevSeg = nextSegs[segIndex - 1]
  const currSeg = nextSegs[segIndex]
  const moved = currSeg.cells[versionIndex].paras.shift()!
  prevSeg.cells[versionIndex].paras.push(moved)
  prevSeg.score = undefined
  currSeg.score = undefined

  const remap = new Map<string, string>([[currSeg.id, prevSeg.id]])
  const cleaned = cleanupEmptySegments(nextSegs, chapters, remap)
  return {
    ...cleaned,
    dirtySegmentIds: [prevSeg.id, currSeg.id]
  }
}

/** 4. Move last paragraph of cell[segIndex][versionIndex] to start of cell[segIndex + 1][versionIndex] (or new segment). */
export function moveLastParaDown(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number,
  versionIndex: number
): EditState {
  if (segIndex < 0 || segIndex >= segments.length) {
    return { segments, chapters }
  }
  const srcCell = segments[segIndex].cells[versionIndex]
  if (!srcCell || srcCell.paras.length === 0) {
    return { segments, chapters }
  }

  const nextSegs = segments.map((s, idx) =>
    idx === segIndex || idx === segIndex + 1 ? cloneSegment(s) : s
  )
  const currSeg = nextSegs[segIndex]
  const moved = currSeg.cells[versionIndex].paras.pop()!
  currSeg.score = undefined

  let targetSeg: Segment
  if (segIndex + 1 < nextSegs.length) {
    targetSeg = nextSegs[segIndex + 1]
    targetSeg.cells[versionIndex].paras.unshift(moved)
    targetSeg.score = undefined
  } else {
    targetSeg = {
      id: crypto.randomUUID(),
      cells: currSeg.cells.map((_, v) => ({
        paras: v === versionIndex ? [moved] : []
      })),
      sentGroups: []
    }
    nextSegs.push(targetSeg)
  }

  const remap = new Map<string, string>([[currSeg.id, targetSeg.id]])
  const cleaned = cleanupEmptySegments(nextSegs, chapters, remap)
  return {
    ...cleaned,
    dirtySegmentIds: [currSeg.id, targetSeg.id]
  }
}

/** 5. Shift entire cell[segIndex][versionIndex] down into segment[segIndex + 1] (or new segment). */
export function shiftCellDown(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number,
  versionIndex: number
): EditState {
  if (segIndex < 0 || segIndex >= segments.length) {
    return { segments, chapters }
  }
  const srcCell = segments[segIndex].cells[versionIndex]
  if (!srcCell || srcCell.paras.length === 0) {
    return { segments, chapters }
  }

  const nextSegs = segments.map((s, idx) =>
    idx === segIndex || idx === segIndex + 1 ? cloneSegment(s) : s
  )
  const currSeg = nextSegs[segIndex]
  const movedParas = currSeg.cells[versionIndex].paras.splice(0)
  currSeg.score = undefined

  let targetSeg: Segment
  if (segIndex + 1 < nextSegs.length) {
    targetSeg = nextSegs[segIndex + 1]
    targetSeg.cells[versionIndex].paras.unshift(...movedParas)
    targetSeg.score = undefined
  } else {
    targetSeg = {
      id: crypto.randomUUID(),
      cells: currSeg.cells.map((_, v) => ({
        paras: v === versionIndex ? movedParas : []
      })),
      sentGroups: []
    }
    nextSegs.push(targetSeg)
  }

  const remap = new Map<string, string>([[currSeg.id, targetSeg.id]])
  const cleaned = cleanupEmptySegments(nextSegs, chapters, remap)
  return {
    ...cleaned,
    dirtySegmentIds: [currSeg.id, targetSeg.id]
  }
}

/** 6. Shift entire cell[segIndex][versionIndex] up into segment[segIndex - 1]. */
export function shiftCellUp(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number,
  versionIndex: number
): EditState {
  if (segIndex <= 0 || segIndex >= segments.length) {
    return { segments, chapters }
  }
  const srcCell = segments[segIndex].cells[versionIndex]
  if (!srcCell || srcCell.paras.length === 0) {
    return { segments, chapters }
  }

  const nextSegs = segments.map((s, idx) =>
    idx === segIndex - 1 || idx === segIndex ? cloneSegment(s) : s
  )
  const prevSeg = nextSegs[segIndex - 1]
  const currSeg = nextSegs[segIndex]
  const movedParas = currSeg.cells[versionIndex].paras.splice(0)
  prevSeg.cells[versionIndex].paras.push(...movedParas)
  prevSeg.score = undefined
  currSeg.score = undefined

  const remap = new Map<string, string>([[currSeg.id, prevSeg.id]])
  const cleaned = cleanupEmptySegments(nextSegs, chapters, remap)
  return {
    ...cleaned,
    dirtySegmentIds: [prevSeg.id, currSeg.id]
  }
}

/** 7. Split a paragraph at sentence boundary `splitSentIndex` (`1 <= splitSentIndex < para.sents.length`). */
export function splitParagraphAtSentence(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number,
  versionIndex: number,
  paraIndex: number,
  splitSentIndex: number,
  lang: string
): EditState {
  if (segIndex < 0 || segIndex >= segments.length) {
    return { segments, chapters }
  }
  const cell = segments[segIndex].cells[versionIndex]
  const para = cell?.paras[paraIndex]
  if (!para || splitSentIndex <= 0 || splitSentIndex >= para.sents.length) {
    return { segments, chapters }
  }

  const cutOffset = para.sents[splitSentIndex][0]
  const textA = para.text.slice(0, cutOffset).trim()
  const textB = para.text.slice(cutOffset).trim()
  if (!textA || !textB) {
    return { segments, chapters }
  }

  const nextSegs = segments.map((s, idx) =>
    idx === segIndex ? cloneSegment(s) : s
  )
  const targetSeg = nextSegs[segIndex]
  const newParaA: Paragraph = {
    text: textA,
    sents: splitSentences(textA, lang)
  }
  const newParaB: Paragraph = {
    text: textB,
    sents: splitSentences(textB, lang)
  }
  targetSeg.cells[versionIndex].paras.splice(paraIndex, 1, newParaA, newParaB)
  targetSeg.score = undefined

  return {
    segments: nextSegs,
    chapters,
    dirtySegmentIds: [targetSeg.id]
  }
}

/** 8. Merge paras[paraIndex] and paras[paraIndex + 1] inside cell[segIndex][versionIndex]. */
export function mergeParagraphWithNext(
  segments: Segment[],
  chapters: Chapter[],
  segIndex: number,
  versionIndex: number,
  paraIndex: number,
  lang: string
): EditState {
  if (segIndex < 0 || segIndex >= segments.length) {
    return { segments, chapters }
  }
  const cell = segments[segIndex].cells[versionIndex]
  if (!cell || paraIndex < 0 || paraIndex >= cell.paras.length - 1) {
    return { segments, chapters }
  }

  const nextSegs = segments.map((s, idx) =>
    idx === segIndex ? cloneSegment(s) : s
  )
  const targetSeg = nextSegs[segIndex]
  const paras = targetSeg.cells[versionIndex].paras
  const p1 = paras[paraIndex]
  const p2 = paras[paraIndex + 1]
  const joinedText = isCjkLang(lang)
    ? `${p1.text}${p2.text}`
    : `${p1.text} ${p2.text}`

  const mergedPara: Paragraph = {
    text: joinedText,
    sents: splitSentences(joinedText, lang)
  }
  paras.splice(paraIndex, 2, mergedPara)
  targetSeg.score = undefined

  return {
    segments: nextSegs,
    chapters,
    dirtySegmentIds: [targetSeg.id]
  }
}

/** Recompute sentGroups for dirty segments (or all segments if dirtyIds omitted). */
export function recomputeSentGroups(
  segments: Segment[],
  versions: Pick<Version, 'lang'>[],
  dirtyIds?: ReadonlySet<string>
): Segment[] {
  return segments.map((seg) => {
    if (dirtyIds && !dirtyIds.has(seg.id)) return seg
    return {
      ...seg,
      sentGroups: alignSegmentSentences(seg.cells, versions)
    }
  })
}
