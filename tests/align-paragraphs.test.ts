import { describe, expect, it } from 'vitest'
import {
  alignBookParagraphs,
  alignMultiVersionParagraphs,
  alignTwoSequences,
  MATCH_BASE
} from '../src/core/align-paragraphs'
import { detectTitles } from '../src/core/titles'
import type { Version } from '../src/core/types'

describe('align-paragraphs (6.3 - 6.5)', () => {
  it('uses MATCH_BASE = 0.35 and handles >2x paragraph count diff with gaps', () => {
    expect(MATCH_BASE).toBe(0.35)
    const seqA = [
      'Opening paragraph with matching numbers 123 456 789 and substantial text length exceeding two hundred characters so that normalized length aligns cleanly with its counterpart in the second sequence without being skewed by short filler paragraphs.',
      'Extra filler 911 912 913 914.',
      'Extra filler 921 922 923 924.',
      'Extra filler 931 932 933 934.',
      'Closing paragraph with matching numbers 101 202 303 and substantial text length exceeding two hundred characters so that normalized length aligns cleanly with its counterpart in the second sequence without being skewed by short filler paragraphs.'
    ]
    const seqB = [
      'Opening para 123 456 789 with substantial matching text length exceeding two hundred characters so that normalized length aligns cleanly with its counterpart in the first sequence without being skewed by short filler paragraphs!',
      'Closing para 101 202 303 with substantial matching text length exceeding two hundred characters so that normalized length aligns cleanly with its counterpart in the first sequence without being skewed by short filler paragraphs!'
    ]
    const pairs = alignTwoSequences(seqA, seqB)
    const matched = pairs.filter((p) => p.aIndices.length > 0 && p.bIndices.length > 0)
    const gaps = pairs.filter((p) => p.bIndices.length === 0)
    expect(matched.length).toBe(2)
    expect(gaps.length).toBe(3)
    expect(matched[0].aIndices).toEqual([0])
    expect(matched[0].bIndices).toEqual([0])
    expect(matched[1].aIndices).toEqual([4])
    expect(matched[1].bIndices).toEqual([1])
  })

  it('supports 1:2 and 2:1 merges and prefers 1:1 on equal scores', () => {
    // 2:1 merge test: two half-length paras in A match one full-length para in B
    const seqA = [
      'First half of the paragraph with 101.',
      'Second half of the paragraph with 202.'
    ]
    const seqB = [
      'Combined full paragraph containing both 101 and 202 in one piece.'
    ]
    const pairs2to1 = alignTwoSequences(seqA, seqB)
    expect(pairs2to1).toHaveLength(1)
    expect(pairs2to1[0].aIndices).toEqual([0, 1])
    expect(pairs2to1[0].bIndices).toEqual([0])

    // Tie-break test: identical sequences should strictly choose 1:1
    const sameA = ['Alpha 1', 'Beta 2']
    const sameB = ['Alpha 1', 'Beta 2']
    const pairs1to1 = alignTwoSequences(sameA, sameB)
    expect(pairs1to1.every((p) => p.aIndices.length === 1 && p.bIndices.length === 1)).toBe(true)
  })

  it('automatically enables Banded DP for > 500 segments and matches exact alignment', () => {
    const count = 520
    const seqA = Array.from({ length: count }, (_, i) => `Paragraph number ${i + 1} with text.`)
    const seqB = Array.from({ length: count }, (_, i) => `段落编号 ${i + 1} 的文本内容。`)

    const banded = alignTwoSequences(seqA, seqB)
    const exact = alignTwoSequences(seqA, seqB, { disableBanding: true })

    expect(banded.length).toBe(count)
    expect(banded.map((p) => [p.aIndices, p.bIndices])).toEqual(
      exact.map((p) => [p.aIndices, p.bIndices])
    )
  })

  it('merges overlapping 2:1 base groups across 3+ versions and orders 0:1 gaps by version', () => {
    // Craft 3 versions where (0,1) merges base {2,3} and (0,2) merges base {3,4} -> {2,3,4}
    const v0 = [
      'Intro 10',
      'Second 20',
      'Part A 30',
      'Part B 40',
      'Part C 50',
      'End 60'
    ]
    const v1 = [
      'Intro 10',
      'Extra in v1 999', // 0:1 gap after pos 1
      'Second 20',
      'Part AB combined 30 40 with extra length to match both.',
      'Part C 50',
      'End 60'
    ]
    const v2 = [
      'Intro 10',
      'Extra in v2 888', // 0:1 gap after pos 1 (should appear after v1's gap)
      'Second 20',
      'Part A 30',
      'Part BC combined 40 50 with extra length to match both.',
      'End 60'
    ]

    const groups = alignMultiVersionParagraphs([v0, v1, v2])
    const merged234 = groups.find((g) => g.indicesByVersion[0].includes(3))
    expect(merged234?.indicesByVersion[0]).toEqual([2, 3, 4])

    const gapV1Idx = groups.findIndex(
      (g) => g.indicesByVersion[0].length === 0 && g.indicesByVersion[1].length > 0
    )
    const gapV2Idx = groups.findIndex(
      (g) => g.indicesByVersion[0].length === 0 && g.indicesByVersion[2].length > 0
    )
    expect(gapV1Idx).toBeGreaterThan(-1)
    expect(gapV2Idx).toBeGreaterThan(gapV1Idx)
  })

  it('handles multi-level chapter anchoring, unequal chapter truncation warning, and <2 L1 fallback', () => {
    const versions: Version[] = [
      { id: 'v0', lang: 'en', label: 'EN', sourceName: 'a.txt', sourceType: 'txt' },
      { id: 'v1', lang: 'zh-Hans', label: 'ZH', sourceName: 'b.txt', sourceType: 'txt' }
    ]

    // 1) Success with unequal L1 chapter count (3 vs 2 -> truncated to 2 with warning)
    const pEn = [
      'Preamble text.',
      'Chapter 1 Start',
      'Section 1 Sub',
      'Body one.',
      'Chapter 2 Middle',
      'Body two.',
      'Chapter 3 Extra'
    ]
    const pZh = [
      '前言。',
      '第一章 开始',
      '第一节 子节',
      '正文一。',
      '第二章 中间',
      '正文二。'
    ]
    const res = alignBookParagraphs(versions, [pEn, pZh], [
      detectTitles(pEn),
      detectTitles(pZh)
    ])
    expect(res.chapters.map((c) => c.level)).toEqual([1, 2, 1])
    expect(res.warnings.length).toBeGreaterThan(0)

    // 2) Fallback when L1 < 2
    const pEnSmall = ['Chapter 1 Only', 'Body one.']
    const pZhSmall = ['第一章 唯一', '正文一。']
    const fallbackRes = alignBookParagraphs(versions, [pEnSmall, pZhSmall], [
      detectTitles(pEnSmall),
      detectTitles(pZhSmall)
    ])
    expect(fallbackRes.chapters).toEqual([])
    expect(fallbackRes.warnings).toContain('章节识别失败，已改用智能对齐')
  })
})
