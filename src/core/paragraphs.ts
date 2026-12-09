const CJK_OR_FULLWIDTH_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF]/u

function endsWithCjkOrFullwidth(s: string): boolean {
  if (!s) return false
  const chars = Array.from(s)
  const last = chars[chars.length - 1]
  return CJK_OR_FULLWIDTH_RE.test(last)
}

function startsWithCjkOrFullwidth(s: string): boolean {
  if (!s) return false
  const chars = Array.from(s)
  const first = chars[0]
  return CJK_OR_FULLWIDTH_RE.test(first)
}

/**
 * Merge lines inside a single paragraph according to spec 5.2:
 * - `[A-Za-z]-` at end of line + `[a-z]` at start of next line -> strip hyphen and join directly
 * - CJK/fullwidth character at end of prev or start of next -> join directly
 * - Otherwise -> join with single space
 */
export function joinParagraphLines(lines: string[]): string {
  const cleaned = lines.map((l) => l.trim()).filter((l) => l.length > 0)
  if (cleaned.length === 0) return ''

  let acc = cleaned[0]
  for (let i = 1; i < cleaned.length; i++) {
    const next = cleaned[i]
    if (/[A-Za-z]-$/.test(acc) && /^[a-z]/.test(next)) {
      acc = acc.slice(0, -1) + next
    } else if (endsWithCjkOrFullwidth(acc) || startsWithCjkOrFullwidth(next)) {
      acc = acc + next
    } else {
      acc = acc + ' ' + next
    }
  }
  return acc.trim()
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]
  return (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Spec 6.1 Paragraph splitting:
 * - Primary: split on blank lines `/\n(?:[ \t]*\n)+/`
 * - Fallback: when paragraph count <= 1 or average lines per paragraph > 10,
 *   split by leading indent (space/tab/fullwidth space) or previous short line ending with sentence punctuation.
 */
export function splitParagraphs(
  rawText: string,
  options: { skipFallback?: boolean } = {}
): string[] {
  const normalized = rawText.replace(/\r\n?/g, '\n')
  const rawBlocks = normalized.split(/\n(?:[ \t]*\n)+/)

  const nonEmptyBlocks = rawBlocks
    .map((b) => b.trim())
    .filter((b) => b.length > 0)

  if (nonEmptyBlocks.length === 0) return []

  if (!options.skipFallback) {
    const totalLines = nonEmptyBlocks.reduce(
      (sum, b) => sum + b.split('\n').filter((l) => l.trim().length > 0).length,
      0
    )
    const avgLines = totalLines / nonEmptyBlocks.length
    if (nonEmptyBlocks.length <= 1 || avgLines > 10) {
      return splitParagraphsFallback(normalized)
    }
  }

  return nonEmptyBlocks
    .map((block) => joinParagraphLines(block.split('\n')))
    .filter((p) => p.length > 0)
}

function splitParagraphsFallback(normalizedText: string): string[] {
  const allLines = normalizedText.split('\n')
  const nonEmptyLines = allLines.filter((l) => l.trim().length > 0)
  if (nonEmptyLines.length === 0) return []

  const medianLen = computeMedian(nonEmptyLines.map((l) => l.trim().length))
  const paras: string[][] = []
  let current: string[] = []

  for (const rawLine of allLines) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      if (current.length > 0) {
        paras.push(current)
        current = []
      }
      continue
    }

    const hasIndent = /^[ \t\u3000]/.test(rawLine)
    const prevLine = current.length > 0 ? current[current.length - 1].trim() : ''
    const prevEndsShortSentence =
      current.length > 0 &&
      /[。！？.!?」”"]$/.test(prevLine) &&
      prevLine.length < medianLen * 0.8

    if (current.length > 0 && (hasIndent || prevEndsShortSentence)) {
      paras.push(current)
      current = [trimmed]
    } else {
      current.push(trimmed)
    }
  }

  if (current.length > 0) {
    paras.push(current)
  }

  return paras.map((lines) => joinParagraphLines(lines)).filter((p) => p.length > 0)
}
