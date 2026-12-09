import type { TitleAnchor, TitleExamples } from './types'

export const MAX_TITLE_LENGTH = 50

export const DEFAULT_TITLE_PATTERNS: Record<1 | 2 | 3, RegExp[]> = {
  1: [
    /^第[0-9０-９一二三四五六七八九十百千零〇]+[章部篇卷回](?:\s|$|[：:、.\-—])/,
    /^(?:Chapter|Part)\s+(?:[0-9]+|[IVXLC]+)\b/i
  ],
  2: [
    /^第[0-9０-９一二三四五六七八九十百千零〇]+[節节](?:\s|$|[：:、.\-—])/,
    /^Section\s+(?:[0-9]+|[IVXLC]+)\b/i
  ],
  3: [
    /^第[0-9０-９一二三四五六七八九十百千零〇]+小[節节](?:\s|$|[：:、.\-—])/,
    /^Subsection\s+(?:[0-9]+|[IVXLC]+)\b/i
  ]
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface NumeralMatch {
  index: number
  length: number
  charClass: string
  isAsciiWord: boolean
}

function findFirstNumeral(sample: string): NumeralMatch | null {
  const candidates: NumeralMatch[] = []

  const arabic = /[0-9]+/.exec(sample)
  if (arabic) {
    candidates.push({
      index: arabic.index,
      length: arabic[0].length,
      charClass: '[0-9]+',
      isAsciiWord: true
    })
  }

  const fullwidth = /[０-９]+/.exec(sample)
  if (fullwidth) {
    candidates.push({
      index: fullwidth.index,
      length: fullwidth[0].length,
      charClass: '[０-９]+',
      isAsciiWord: false
    })
  }

  const chinese = /[一二三四五六七八九十百千零〇]+/.exec(sample)
  if (chinese) {
    candidates.push({
      index: chinese.index,
      length: chinese[0].length,
      charClass: '[一二三四五六七八九十百千零〇]+',
      isAsciiWord: false
    })
  }

  const roman = /(?:^|[^A-Za-z])([IVXLC]+)(?=$|[^A-Za-z])/.exec(sample)
  if (roman) {
    const offset = roman[0].indexOf(roman[1])
    candidates.push({
      index: roman.index + offset,
      length: roman[1].length,
      charClass: '[IVXLC]+',
      isAsciiWord: true
    })
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.index - b.index)
  return candidates[0]
}

const QUANTIFIER_OR_PUNCT = new Set([
  '章',
  '节',
  '節',
  '部',
  '篇',
  '卷',
  '回',
  '.',
  ':',
  '：',
  '、'
])

/**
 * Derive anchored RegExp patterns from user-supplied example titles (Spec 6.2.2).
 */
export function derivePatterns(examples: string[]): RegExp[] {
  const seen = new Set<string>()
  const result: RegExp[] = []

  for (const raw of examples) {
    const trimmed = raw.trim()
    if (!trimmed) continue

    const num = findFirstNumeral(trimmed)
    let source: string
    if (!num) {
      source = `^${escapeRegex(trimmed)}`
    } else {
      const prefix = escapeRegex(trimmed.slice(0, num.index))
      const after = trimmed.slice(num.index + num.length)
      const nextChar = after.length > 0 ? after[0] : ''

      if (nextChar && QUANTIFIER_OR_PUNCT.has(nextChar)) {
        source = `^${prefix}${num.charClass}${escapeRegex(nextChar)}`
      } else if (nextChar === '' || /\s/.test(nextChar)) {
        const boundary = num.isAsciiWord ? '\\b' : '(?:\\s|$)'
        source = `^${prefix}${num.charClass}${boundary}`
      } else {
        source = `^${prefix}${num.charClass}${escapeRegex(after)}`
      }
    }

    if (!seen.has(source)) {
      seen.add(source)
      result.push(new RegExp(source))
    }
  }

  return result
}

export function matchesTitlePatterns(text: string, patterns: RegExp[]): boolean {
  if (text.length === 0 || text.length > MAX_TITLE_LENGTH) return false
  return patterns.some((re) => re.test(text))
}

export interface DetectTitlesOptions {
  tocAnchors?: TitleAnchor[]
  examples?: TitleExamples
}

export function detectTitles(
  paragraphs: string[],
  options: DetectTitlesOptions = {}
): TitleAnchor[] {
  if (options.tocAnchors && options.tocAnchors.length >= 2) {
    return options.tocAnchors
  }

  const levelPatterns: Record<1 | 2 | 3, RegExp[]> = {
    1:
      options.examples?.[1] && options.examples[1].some((s) => s.trim().length > 0)
        ? derivePatterns(options.examples[1])
        : DEFAULT_TITLE_PATTERNS[1],
    2:
      options.examples?.[2] && options.examples[2].some((s) => s.trim().length > 0)
        ? derivePatterns(options.examples[2])
        : DEFAULT_TITLE_PATTERNS[2],
    3:
      options.examples?.[3] && options.examples[3].some((s) => s.trim().length > 0)
        ? derivePatterns(options.examples[3])
        : DEFAULT_TITLE_PATTERNS[3]
  }

  const anchors: TitleAnchor[] = []
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i].trim()
    if (!p || p.length > MAX_TITLE_LENGTH) continue

    if (matchesTitlePatterns(p, levelPatterns[3])) {
      anchors.push({ paraIndex: i, level: 3, title: p })
    } else if (matchesTitlePatterns(p, levelPatterns[2])) {
      anchors.push({ paraIndex: i, level: 2, title: p })
    } else if (matchesTitlePatterns(p, levelPatterns[1])) {
      anchors.push({ paraIndex: i, level: 1, title: p })
    }
  }
  return anchors
}
