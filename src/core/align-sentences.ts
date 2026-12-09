import { alignMultiVersionParagraphs } from './align-paragraphs'
import type {
  Book,
  Cell,
  RefSentence,
  Segment,
  SentGroup,
  Version
} from './types'
import { isCjkLang } from './types'

export interface FlattenedSentence {
  sentIndex: number
  paraIndex: number
  start: number
  end: number
  text: string
}

export function flattenCellSentences(cell: Cell): FlattenedSentence[] {
  const out: FlattenedSentence[] = []
  let idx = 0
  for (let p = 0; p < cell.paras.length; p++) {
    const para = cell.paras[p]
    for (const [start, end] of para.sents) {
      out.push({
        sentIndex: idx++,
        paraIndex: p,
        start,
        end,
        text: para.text.slice(start, end)
      })
    }
  }
  return out
}

export function joinRefSentences(texts: string[], lang: string): string {
  if (texts.length === 0) return ''
  return isCjkLang(lang) ? texts.join('') : texts.join(' ')
}

/**
 * Spec 6.7: Sentence-level alignment inside a segment.
 * Reuses 6.4/6.5 DP without banding (`disableBanding: true`).
 * When version 0 has 0 sentences in this segment, uses first non-empty version as base.
 */
export function alignSegmentSentences(
  cells: Cell[],
  versions: Pick<Version, 'lang'>[]
): SentGroup[] {
  const numVersions = cells.length
  if (numVersions === 0) return []

  const sentTextsByVer = cells.map((c) =>
    flattenCellSentences(c).map((s) => s.text)
  )

  if (sentTextsByVer.every((list) => list.length === 0)) {
    return []
  }

  const baseVerIdx = sentTextsByVer.findIndex((list) => list.length > 0)
  if (baseVerIdx === -1) return []

  if (baseVerIdx === 0) {
    const groups = alignMultiVersionParagraphs(sentTextsByVer, {
      disableBanding: true
    })
    return groups.map((g) => g.indicesByVersion)
  }

  // Reorder so baseVerIdx is position 0, run multi-version DP, then map indices back
  const order = [baseVerIdx]
  for (let v = 0; v < numVersions; v++) {
    if (v !== baseVerIdx) order.push(v)
  }
  const reordered = order.map((v) => sentTextsByVer[v])
  const groups = alignMultiVersionParagraphs(reordered, {
    disableBanding: true
  })

  return groups.map((g) => {
    const mapped: number[][] = Array.from({ length: numVersions }, () => [])
    for (let pos = 0; pos < order.length; pos++) {
      mapped[order[pos]] = g.indicesByVersion[pos]
    }
    return mapped
  })
}

export function buildInitialRefsForSentence(
  book: Pick<Book, 'versions'>,
  segment: Segment,
  sourceVersionPos: number,
  sentIndex: number
): Record<string, RefSentence> {
  const refs: Record<string, RefSentence> = {}
  const group = segment.sentGroups.find((g) =>
    g[sourceVersionPos]?.includes(sentIndex)
  )
  if (!group) return refs

  for (let u = 0; u < book.versions.length; u++) {
    if (u === sourceVersionPos) continue
    const ver = book.versions[u]
    const targetIndices = group[u] ?? []
    if (targetIndices.length === 0) continue

    const flattened = flattenCellSentences(segment.cells[u])
    const texts = targetIndices
      .map((idx) => flattened[idx]?.text)
      .filter((t): t is string => t !== undefined)
    if (texts.length === 0) continue

    refs[ver.id] = {
      text: joinRefSentences(texts, ver.lang),
      sentIdx: [...targetIndices],
      manual: false
    }
  }

  return refs
}
