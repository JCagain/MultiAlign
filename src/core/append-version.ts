import { alignTwoSequences } from './align-paragraphs'
import { alignSegmentSentences } from './align-sentences'
import { splitSentences } from './sentences'
import type { Book, Cell, Chapter, Paragraph, Segment, Version } from './types'

function makeParas(texts: string[], lang: string): Paragraph[] {
  return texts.map((text) => ({
    text,
    sents: splitSentences(text, lang)
  }))
}

/**
 * Spec 6.9: Append a new version to an existing book.
 * - Aligns new version paragraphs against existing segments' base (version 0) cell texts.
 * - 2:1 merges on base segments generate a new segment.id and update related chapters.segmentId.
 * - Unchanged segments preserve their segment.id.
 * - Recomputes sentGroups for all segments.
 */
export function appendVersionToBook(
  book: Book,
  newVersion: Version,
  newParas: string[]
): Book {
  const baseTexts = book.segments.map((seg) =>
    seg.cells[0]?.paras.map((p) => p.text).join('\n') ?? ''
  )
  const pairs = alignTwoSequences(baseTexts, newParas)
  const nextVersions = [...book.versions, newVersion]
  const nextSegments: Segment[] = []
  const segIdRemap = new Map<string, string>()

  for (const pair of pairs) {
    const newCell: Cell = {
      paras: makeParas(
        pair.bIndices.map((bi) => newParas[bi]),
        newVersion.lang
      )
    }

    if (pair.aIndices.length === 0) {
      // 0:1 insertion of new version
      const cells: Cell[] = [
        ...book.versions.map(() => ({ paras: [] as Paragraph[] })),
        newCell
      ]
      nextSegments.push({
        id: crypto.randomUUID(),
        cells,
        sentGroups: alignSegmentSentences(cells, nextVersions)
      })
    } else if (pair.aIndices.length === 1) {
      const oldSeg = book.segments[pair.aIndices[0]]
      const cells: Cell[] = [...oldSeg.cells, newCell]
      nextSegments.push({
        id: oldSeg.id,
        cells,
        sentGroups: alignSegmentSentences(cells, nextVersions),
        score: pair.bIndices.length > 0 ? pair.score : undefined
      })
    } else {
      // 2:1 merge of existing segments -> new segment.id and remap chapters
      const mergedId = crypto.randomUUID()
      const cells: Cell[] = book.versions.map((_, v) => ({
        paras: pair.aIndices.flatMap((ai) => book.segments[ai].cells[v]?.paras ?? [])
      }))
      cells.push(newCell)

      for (const ai of pair.aIndices) {
        segIdRemap.set(book.segments[ai].id, mergedId)
      }

      nextSegments.push({
        id: mergedId,
        cells,
        sentGroups: alignSegmentSentences(cells, nextVersions),
        score: pair.bIndices.length > 0 ? pair.score : undefined
      })
    }
  }

  const nextChapters: Chapter[] = book.chapters.map((ch) => {
    const mapped = segIdRemap.get(ch.segmentId)
    return mapped ? { ...ch, segmentId: mapped } : ch
  })

  return {
    ...book,
    versions: nextVersions,
    segments: nextSegments,
    chapters: nextChapters,
    updatedAt: Date.now()
  }
}
