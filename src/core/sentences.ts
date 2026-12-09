import { isCjkLang } from './types'

const LATIN_ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'fig',
  'no',
  'vol',
  'ch',
  'p',
  'pp',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'inc',
  'ltd',
  'co',
  'corp',
  'rev',
  'gen',
  'col',
  'lt',
  'sgt',
  'capt',
  'gov',
  'pres',
  'ed',
  'eds',
  'trans',
  'approx',
  'dept',
  'est',
  'op',
  'al'
])

const MULTI_DOT_ABBR_RE = /(?:e\.g\.|i\.e\.|U\.S\.|U\.K\.|a\.m\.|p\.m\.)$/i

/**
 * Spec 6.6 sentence splitting returning `[start, end)` UTF-16 character offsets in `text`.
 */
export function splitSentences(text: string, lang: string): [number, number][] {
  if (!text || text.trim().length === 0) return []
  return isCjkLang(lang) ? splitCjkSentences(text) : splitLatinSentences(text)
}

function splitCjkSentences(text: string): [number, number][] {
  const ranges: [number, number][] = []
  const re = /[。！？!?…]+[」』”’）》"']*/g
  let lastStart = 0
  let match: RegExpExecArray | null

  while ((match = re.exec(text)) !== null) {
    const end = match.index + match[0].length
    // Do not split if ellipsis is immediately followed by lowercase Latin letter
    if (/^[…]+$/.test(match[0])) {
      const rest = text.slice(end).trimStart()
      if (/^[a-z]/.test(rest)) continue
    }
    const seg = text.slice(lastStart, end)
    const leadingWs = seg.length - seg.trimStart().length
    const s = lastStart + leadingWs
    if (end > s) {
      ranges.push([s, end])
    }
    lastStart = end
  }

  if (lastStart < text.length) {
    const tail = text.slice(lastStart)
    const trimmed = tail.trim()
    if (trimmed.length > 0) {
      const s = lastStart + (tail.length - tail.trimStart().length)
      const e = s + trimmed.length
      ranges.push([s, e])
    }
  }

  return ranges.length > 0 ? ranges : [[0, text.length]]
}

function splitLatinSentences(text: string): [number, number][] {
  const ranges: [number, number][] = []
  const re = /([.!?]+["'”’)\]]*)(\s+)(?=[A-Z0-9"'“‘(\[])/g
  let lastStart = 0
  let match: RegExpExecArray | null

  while ((match = re.exec(text)) !== null) {
    const punct = match[1]
    const dotPos = match.index
    const end = dotPos + punct.length

    if (punct.startsWith('.')) {
      // Decimal like 3.14 (actually wouldn't have space after, but guard anyway)
      const beforeChar = dotPos > 0 ? text[dotPos - 1] : ''
      const nextChar = text[end + match[2].length] ?? ''
      if (/\d/.test(beforeChar) && /\d/.test(nextChar)) continue

      // Ellipsis followed by lowercase
      if (punct.startsWith('...')) {
        const afterWs = text.slice(end + match[2].length)
        if (/^[a-z]/.test(afterWs)) continue
      }

      // Single-period checks: abbreviation or single capital initial (e.g., "J. K. Rowling")
      if (punct === '.') {
        const beforeSlice = text.slice(0, end)
        if (MULTI_DOT_ABBR_RE.test(beforeSlice)) continue

        const wordMatch = /([A-Za-z]+)\.$/.exec(beforeSlice)
        if (wordMatch) {
          const word = wordMatch[1]
          if (word.length === 1 && /^[A-Z]$/.test(word)) {
            continue
          }
          if (LATIN_ABBREVIATIONS.has(word.toLowerCase())) {
            continue
          }
        }
      }
    }

    const slice = text.slice(lastStart, end)
    const leadingWs = slice.length - slice.trimStart().length
    const s = lastStart + leadingWs
    if (end > s) {
      ranges.push([s, end])
    }
    lastStart = end + match[2].length
  }

  if (lastStart < text.length) {
    const tail = text.slice(lastStart)
    const trimmed = tail.trim()
    if (trimmed.length > 0) {
      const s = lastStart + (tail.length - tail.trimStart().length)
      const e = s + trimmed.length
      ranges.push([s, e])
    }
  }

  return ranges.length > 0 ? ranges : [[0, text.length]]
}
