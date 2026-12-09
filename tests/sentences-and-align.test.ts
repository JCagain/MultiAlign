import { describe, expect, it } from 'vitest'
import {
  alignSegmentSentences,
  buildInitialRefsForSentence
} from '../src/core/align-sentences'
import { splitSentences } from '../src/core/sentences'
import { resolveEffectiveRefVersionId, type Book, type Segment, type Version } from '../src/core/types'

describe('sentences & sentence alignment (6.6, 6.7, resolveEffectiveRefVersionId)', () => {
  it('splits CJK and Latin sentences accurately with abbreviation & decimal guards', () => {
    const en = 'Dr. Smith paid $3.50 at St. Jude. Wait... is it true? Yes!'
    const enSents = splitSentences(en, 'en').map(([s, e]) => en.slice(s, e))
    expect(enSents).toEqual([
      'Dr. Smith paid $3.50 at St. Jude.',
      'Wait... is it true?',
      'Yes!'
    ])

    const zh = '她说：“你好！”然后转身离开了。没有停顿；继续走？'
    const zhSents = splitSentences(zh, 'zh-Hans').map(([s, e]) => zh.slice(s, e))
    expect(zhSents).toEqual([
      '她说：“你好！”',
      '然后转身离开了。',
      '没有停顿；继续走？'
    ])
  })

  it('aligns sentences inside a segment and looks up exact sentIndex refs', () => {
    const versions: Version[] = [
      { id: 'v0', lang: 'en', label: 'EN', sourceName: 'a', sourceType: 'txt' },
      { id: 'v1', lang: 'zh-Hans', label: 'ZH', sourceName: 'b', sourceType: 'txt' }
    ]
    const enText = 'First sentence 1. Second sentence 2.'
    const zhText = '第一句 1。第二句 2。'
    const cells = [
      { paras: [{ text: enText, sents: splitSentences(enText, 'en') }] },
      { paras: [{ text: zhText, sents: splitSentences(zhText, 'zh-Hans') }] }
    ]
    const sentGroups = alignSegmentSentences(cells, versions)
    const seg: Segment = { id: 's1', cells, sentGroups }
    const refs0 = buildInitialRefsForSentence({ versions }, seg, 0, 0)
    const refs1 = buildInitialRefsForSentence({ versions }, seg, 0, 1)

    expect(refs0['v1'].text).toBe('第一句 1。')
    expect(refs0['v1'].sentIdx).toEqual([0])
    expect(refs0['v1'].manual).toBe(false)
    expect(refs1['v1'].text).toBe('第二句 2。')
    expect(refs1['v1'].sentIdx).toEqual([1])
  })

  it('prevents self-reference in resolveEffectiveRefVersionId when selecting on defaultRefVersionId', () => {
    const book: Pick<Book, 'versions' | 'defaultRefVersionId'> = {
      versions: [
        { id: 'v0', lang: 'en', label: 'EN', sourceName: 'a', sourceType: 'txt' },
        { id: 'v1', lang: 'zh-Hans', label: 'ZH', sourceName: 'b', sourceType: 'txt' },
        { id: 'v2', lang: 'en', label: 'EN2', sourceName: 'c', sourceType: 'txt' }
      ],
      defaultRefVersionId: 'v1'
    }

    expect(resolveEffectiveRefVersionId(book, 'v0')).toBe('v1')
    expect(resolveEffectiveRefVersionId(book, 'v2')).toBe('v1')
    // Selecting on defaultRefVersionId v1 itself falls back to first non-v1 version
    expect(resolveEffectiveRefVersionId(book, 'v1')).toBe('v0')
  })
})
