import { joinParagraphLines } from '../core/paragraphs'

interface PdfLine {
  y: number
  minX: number
  height: number
  text: string
  pageHeight: number
  indented: boolean
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0
  const sorted = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2
}

function normalizeHeaderFooter(text: string): string {
  return text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()
}

function isPurePageNumber(text: string): boolean {
  const t = text.trim()
  return (
    /^(?:[-—–]\s*)?\d+(?:\s*[-—–])?$/.test(t) ||
    /^Page\s+\d+(?:\s+of\s+\d+)?$/i.test(t) ||
    /^第\s*\d+\s*页$/.test(t)
  )
}

export async function extractPdf(buffer: ArrayBuffer): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist')
  const workerMod = await import('pdfjs-dist/build/pdf.worker.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default

  const base = import.meta.env.BASE_URL ?? '/'
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: `${base}pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}pdfjs/standard_fonts/`
  }).promise

  const numPages = doc.numPages
  const pageLinesList: PdfLine[][] = []
  const marginCounts = new Map<string, number>()

  for (let p = 1; p <= numPages; p++) {
    const page = await doc.getPage(p)
    const viewport = page.getViewport({ scale: 1 })
    const pageHeight = viewport.height
    const textContent = await page.getTextContent()

    interface RawItem {
      str: string
      x: number
      y: number
      h: number
      w: number
    }

    const items: RawItem[] = []
    for (const item of textContent.items) {
      if (!('str' in item)) continue
      const str = item.str
      if (!str || str.trim().length === 0) continue
      const tx = item.transform
      const x = tx[4]
      const y = tx[5]
      const h = Math.abs(item.height || tx[3] || 12)
      items.push({ str, x, y, h, w: item.width || 0 })
    }

    if (items.length === 0) {
      pageLinesList.push([])
      continue
    }

    const medHeight = median(items.map((i) => i.h)) || 12
    const halfLine = medHeight * 0.5

    // Sort top-to-bottom (y descending)
    items.sort((a, b) => b.y - a.y)

    const grouped: RawItem[][] = []
    for (const it of items) {
      const lastGroup = grouped[grouped.length - 1]
      if (lastGroup && Math.abs(lastGroup[0].y - it.y) < halfLine) {
        lastGroup.push(it)
      } else {
        grouped.push([it])
      }
    }

    const lines: PdfLine[] = []
    const marginXs: number[] = []

    for (const grp of grouped) {
      grp.sort((a, b) => a.x - b.x)
      let lineText = grp[0].str
      for (let k = 1; k < grp.length; k++) {
        const prev = grp[k - 1]
        const curr = grp[k]
        const gapX = curr.x - (prev.x + prev.w)
        if (gapX > medHeight * 0.2 && !lineText.endsWith(' ') && !curr.str.startsWith(' ')) {
          lineText += ' '
        }
        lineText += curr.str
      }
      const trimmed = lineText.trim()
      if (!trimmed) continue
      const minX = grp[0].x
      const y = grp[0].y
      const lineH = median(grp.map((g) => g.h)) || medHeight
      marginXs.push(minX)
      lines.push({
        y,
        minX,
        height: lineH,
        text: trimmed,
        pageHeight,
        indented: false
      })
    }

    const bodyLeftX = marginXs.length > 0 ? Math.min(...marginXs) : 0
    for (const line of lines) {
      line.indented = line.minX - bodyLeftX > line.height * 1.5
      const inMargin =
        line.y > pageHeight * 0.92 || line.y < pageHeight * 0.08
      if (inMargin) {
        const norm = normalizeHeaderFooter(line.text)
        marginCounts.set(norm, (marginCounts.get(norm) ?? 0) + 1)
      }
    }

    pageLinesList.push(lines)
  }

  // Filter repeated headers/footers and margin page numbers
  const filteredPages: PdfLine[][] = pageLinesList.map((lines) =>
    lines.filter((line) => {
      const inMargin =
        line.y > line.pageHeight * 0.92 || line.y < line.pageHeight * 0.08
      if (!inMargin) return true
      if (isPurePageNumber(line.text)) return false
      const norm = normalizeHeaderFooter(line.text)
      const count = marginCounts.get(norm) ?? 0
      if (numPages >= 3 && count / numPages >= 0.5) return false
      return true
    })
  )

  // Compute global median vertical line gap
  const gaps: number[] = []
  for (const lines of filteredPages) {
    for (let i = 1; i < lines.length; i++) {
      const g = lines[i - 1].y - lines[i].y
      if (g > 0) gaps.push(g)
    }
  }
  const medianGap = median(gaps) || 14

  // Build paragraphs per page, handling cross-page sentence continuation
  const paragraphs: string[] = []
  let currentParaLines: string[] = []

  for (let p = 0; p < filteredPages.length; p++) {
    const lines = filteredPages[p]
    if (lines.length === 0) continue

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (i === 0) {
        if (currentParaLines.length > 0) {
          const prevLast = currentParaLines[currentParaLines.length - 1].trim()
          const continues =
            !/[。！？.!?」”"]$/.test(prevLast) && !line.indented
          if (!continues) {
            const joined = joinParagraphLines(currentParaLines)
            if (joined) paragraphs.push(joined)
            currentParaLines = [line.text]
          } else {
            currentParaLines.push(line.text)
          }
        } else {
          currentParaLines = [line.text]
        }
        continue
      }

      const prevLine = lines[i - 1]
      const gap = prevLine.y - line.y
      const isNewPara = gap > medianGap * 1.5 || line.indented

      if (isNewPara && currentParaLines.length > 0) {
        const joined = joinParagraphLines(currentParaLines)
        if (joined) paragraphs.push(joined)
        currentParaLines = [line.text]
      } else {
        currentParaLines.push(line.text)
      }
    }
  }

  if (currentParaLines.length > 0) {
    const joined = joinParagraphLines(currentParaLines)
    if (joined) paragraphs.push(joined)
  }

  if (paragraphs.length === 0) {
    throw new Error('未提取到文字，可能是扫描版 PDF（暂不支持）')
  }

  return paragraphs
}
