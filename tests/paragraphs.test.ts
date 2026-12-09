import { describe, expect, it } from 'vitest'
import { joinParagraphLines, splitParagraphs } from '../src/core/paragraphs'

describe('paragraphs (6.1 & 5.2)', () => {
  it('joins lines inside a paragraph with CJK direct join, English space, and hyphen restoration', () => {
    expect(joinParagraphLines(['Alice was begin-', 'ning to get tired.'])).toBe(
      'Alice was beginning to get tired.'
    )
    expect(joinParagraphLines(['Hello', 'world.'])).toBe('Hello world.')
    expect(joinParagraphLines(['你好', '世界。'])).toBe('你好世界。')
    expect(joinParagraphLines(['测试英文', 'Alice混合。'])).toBe('测试英文Alice混合。')
  })

  it('splits paragraphs by blank lines in primary mode', () => {
    const text = 'First para line 1\nline 2.\n\nSecond para.\n\n   \nThird para.'
    expect(splitParagraphs(text)).toEqual([
      'First para line 1 line 2.',
      'Second para.',
      'Third para.'
    ])
  })

  it('triggers fallback on indentation and short sentence-ending lines when no blank lines exist', () => {
    const lines = [
      '　　第一段第一行包含较长的正文内容以保证行长度中位数足够大，',
      '第一段结束。',
      '第二段内容同样比较长，用来确保全文非空行长度的中位数保持在二十五字左右，',
      '第二段结束。',
      '第三段开始有很多文字内容，用来拉高中位数长度以便精确识别短行分段规则。'
    ]
    const text = lines.join('\n')
    const paras = splitParagraphs(text)
    expect(paras).toHaveLength(3)
    expect(paras[0]).toContain('第一段第一行')
    expect(paras[1]).toContain('第二段内容')
    expect(paras[2]).toContain('第三段开始')
  })

  it('splits on half-width or tab indentation in fallback mode', () => {
    const text = [
      '  First paragraph line one',
      'line two.',
      '\tSecond paragraph starts here.'
    ].join('\n')
    expect(splitParagraphs(text)).toEqual([
      'First paragraph line one line two.',
      'Second paragraph starts here.'
    ])
  })
})
