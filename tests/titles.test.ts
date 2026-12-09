import { describe, expect, it } from 'vitest'
import { DEFAULT_TITLE_PATTERNS, derivePatterns, detectTitles } from '../src/core/titles'

describe('titles (6.2)', () => {
  it('matches Chinese & English levels 1/2/3 accurately and ensures 第一小节 does not hit level 2', () => {
    const paras = [
      '第一章 启程',
      '第十二章：终局',
      '第一部 引子',
      'Chapter 1 Down the Rabbit-Hole',
      'PART IV',
      '第一节 概况',
      '第3節：细节',
      'Section 2 Methods',
      '第一小节 背景',
      '第２小節 方法',
      'Subsection 1 Details',
      'This is a normal paragraph mentioning Chapter 1 in passing.',
      '第一章 这是一个超过五十个字的超级长段落，不应该被当成章节标题识别出来，因为它明显就是一段很长的正文内容啊。'
    ]

    // Verify level 2 regex rejects 第一小节
    expect(DEFAULT_TITLE_PATTERNS[2].some((re) => re.test('第一小节 背景'))).toBe(false)
    expect(DEFAULT_TITLE_PATTERNS[3].some((re) => re.test('第一小节 背景'))).toBe(true)

    const anchors = detectTitles(paras)
    expect(anchors.map((a) => [a.paraIndex, a.level])).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 3],
      [9, 3],
      [10, 3]
    ])
  })

  it('derivePatterns covers Arabic, fullwidth, Chinese, and standalone Roman numerals with truncation and deduplication', () => {
    const patterns = derivePatterns([
      '第1章 开端',
      '第2章 重复模式应去重',
      '第１节 细节',
      '第十回 尾声',
      'Book IV The End',
      '1. Introduction'
    ])

    // Dedup: 第1章 & 第2章 produce the same pattern
    expect(patterns.length).toBe(5)

    expect(patterns[0].test('第99章 任何标题')).toBe(true)
    expect(patterns[0].test('第99节')).toBe(false)
    expect(patterns[1].test('第３节 概要')).toBe(true)
    expect(patterns[2].test('第二十回 结局')).toBe(true)
    expect(patterns[3].test('Book XII Epilogue')).toBe(true)
    expect(patterns[3].test('Book IVY')).toBe(false)
    expect(patterns[4].test('42. Conclusion')).toBe(true)
  })
})
