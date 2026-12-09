import { describe, expect, it } from 'vitest'
import {
  mergeParagraphWithNext,
  mergeWithNextSegment,
  moveFirstParaUp,
  moveLastParaDown,
  shiftCellDown,
  shiftCellUp,
  splitParagraphAtSentence,
  splitSegmentAtPara
} from '../src/core/edit-ops'
import { splitSentences } from '../src/core/sentences'
import type { Chapter, Paragraph, Segment } from '../src/core/types'

function p(text: string, lang = 'en'): Paragraph {
  return { text, sents: splitSentences(text, lang) }
}

function makeSeg(id: string, p0: string[], p1: string[]): Segment {
  return {
    id,
    cells: [
      { paras: p0.map((t) => p(t, 'en')) },
      { paras: p1.map((t) => p(t, 'zh-Hans')) }
    ],
    sentGroups: []
  }
}

describe('edit-ops (7.2)', () => {
  it('supports all 8 edit operations, preserves unaffected segment IDs, and transfers chapter pointers', () => {
    const segs: Segment[] = [
      makeSeg('seg-1', ['P1.'], ['段1。']),
      makeSeg('seg-2', ['P2. Extra.', 'P3.'], ['段2。', '段3。']),
      makeSeg('seg-3', ['P4.'], ['段4。'])
    ]
    const chapters: Chapter[] = [
      { id: 'ch-1', title: 'Ch1', level: 1, segmentId: 'seg-2' },
      { id: 'ch-2', title: 'Ch2', level: 1, segmentId: 'seg-3' }
    ]

    // 1. mergeWithNextSegment (seg-2 + seg-3) -> chapter ch-2 transfers to seg-2, seg-1 ID untouched
    const merged = mergeWithNextSegment(segs, chapters, 1)
    expect(merged.segments.map((s) => s.id)).toEqual(['seg-1', 'seg-2'])
    expect(merged.segments[1].cells[0].paras.map((x) => x.text)).toEqual([
      'P2. Extra.',
      'P3.',
      'P4.'
    ])
    expect(merged.chapters.find((c) => c.id === 'ch-2')?.segmentId).toBe('seg-2')

    // 2. splitSegmentAtPara
    const splitSeg = splitSegmentAtPara(segs, chapters, 1, 1)
    expect(splitSeg.segments.length).toBe(4)
    expect(splitSeg.segments[0].id).toBe('seg-1')
    expect(splitSeg.segments[3].id).toBe('seg-3')
    expect(splitSeg.segments[1].cells[0].paras.map((x) => x.text)).toEqual(['P2. Extra.'])
    expect(splitSeg.segments[2].cells[0].paras.map((x) => x.text)).toEqual(['P3.'])

    // 3. moveFirstParaUp
    const movedUp = moveFirstParaUp(segs, chapters, 1, 0)
    expect(movedUp.segments[0].cells[0].paras.map((x) => x.text)).toEqual([
      'P1.',
      'P2. Extra.'
    ])
    expect(movedUp.segments[1].cells[0].paras.map((x) => x.text)).toEqual(['P3.'])

    // 4. moveLastParaDown
    const movedDown = moveLastParaDown(segs, chapters, 1, 0)
    expect(movedDown.segments[1].cells[0].paras.map((x) => x.text)).toEqual(['P2. Extra.'])
    expect(movedDown.segments[2].cells[0].paras.map((x) => x.text)).toEqual(['P3.', 'P4.'])

    // 5 & 6. shiftCellDown and shiftCellUp (with empty segment cleanup + chapter transfer)
    const twoSegs = [
      makeSeg('a', ['A.'], []),
      makeSeg('b', [], ['B。'])
    ]
    const chB: Chapter[] = [{ id: 'cb', title: 'B', level: 1, segmentId: 'b' }]
    const shiftedUp = shiftCellUp(twoSegs, chB, 1, 1)
    expect(shiftedUp.segments).toHaveLength(1)
    expect(shiftedUp.segments[0].id).toBe('a')
    expect(shiftedUp.chapters[0].segmentId).toBe('a')

    const shiftedDown = shiftCellDown(
      [makeSeg('a', ['A.'], []), makeSeg('b', ['B.'], ['乙。'])],
      [{ id: 'ca', title: 'A', level: 1, segmentId: 'a' }],
      0,
      0
    )
    expect(shiftedDown.segments).toHaveLength(1)
    expect(shiftedDown.segments[0].id).toBe('b')
    expect(shiftedDown.chapters[0].segmentId).toBe('b')

    // 7. splitParagraphAtSentence
    const splitPara = splitParagraphAtSentence(segs, chapters, 1, 0, 0, 1, 'en')
    expect(splitPara.segments[1].cells[0].paras.map((x) => x.text)).toEqual([
      'P2.',
      'Extra.',
      'P3.'
    ])

    // 8. mergeParagraphWithNext
    const mergedPara = mergeParagraphWithNext(
      splitPara.segments,
      splitPara.chapters,
      1,
      0,
      0,
      'en'
    )
    expect(mergedPara.segments[1].cells[0].paras.map((x) => x.text)).toEqual([
      'P2. Extra.',
      'P3.'
    ])
  })
})
