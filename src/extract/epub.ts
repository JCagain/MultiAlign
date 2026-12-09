import JSZip from 'jszip'
import { joinParagraphLines } from '../core/paragraphs'
import type { TitleAnchor } from '../core/types'

export interface EpubExtractResult {
  paragraphs: string[]
  tocAnchors?: TitleAnchor[]
}

const BLOCK_TAGS = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'DT',
  'DD'
])

function resolveRelativePath(baseDir: string, rel: string): string {
  const cleanRel = rel.split('#')[0]
  if (!baseDir) return normalizeZipPath(cleanRel)
  const parts = `${baseDir}/${cleanRel}`.split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') stack.pop()
    else stack.push(part)
  }
  return stack.join('/')
}

function normalizeZipPath(p: string): string {
  return p.replace(/^\/+/, '')
}

function dirname(p: string): string {
  const idx = p.lastIndexOf('/')
  return idx === -1 ? '' : p.slice(0, idx)
}

function parseXmlOrHtml(content: string): Document {
  const parser = new DOMParser()
  const xmlDoc = parser.parseFromString(content, 'application/xhtml+xml')
  if (!xmlDoc.querySelector('parsererror')) return xmlDoc
  return parser.parseFromString(content, 'text/html')
}

function extractTextWithBr(el: Element): string {
  const lines: string[] = ['']
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      lines[lines.length - 1] += node.textContent ?? ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const child = node as Element
    const tag = child.tagName.toUpperCase()
    if (tag === 'BR') {
      lines.push('')
      return
    }
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NAV' || tag === 'IMG' || tag === 'SVG') {
      return
    }
    for (const c of Array.from(child.childNodes)) {
      walk(c)
    }
  }
  for (const c of Array.from(el.childNodes)) walk(c)
  return joinParagraphLines(lines)
}

function hasNestedBlock(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    const tag = child.tagName.toUpperCase()
    if (BLOCK_TAGS.has(tag) || tag === 'DIV') {
      if (BLOCK_TAGS.has(tag) || hasNestedBlock(child)) return true
    }
  }
  return false
}

export async function extractEpub(buffer: ArrayBuffer): Promise<EpubExtractResult> {
  const zip = await JSZip.loadAsync(buffer)

  const containerFile = zip.file('META-INF/container.xml')
  if (!containerFile) {
    throw new Error('无效的 EPUB 文件：缺少 META-INF/container.xml')
  }
  const containerXml = await containerFile.async('text')
  const containerDoc = new DOMParser().parseFromString(containerXml, 'application/xml')
  const rootfile = containerDoc.querySelector('rootfile')
  const opfPath = rootfile?.getAttribute('full-path')
  if (!opfPath) {
    throw new Error('无效的 EPUB 文件：未找到 OPF 路径')
  }

  const opfFile = zip.file(normalizeZipPath(opfPath))
  if (!opfFile) {
    throw new Error(`无效的 EPUB 文件：缺少 ${opfPath}`)
  }
  const opfText = await opfFile.async('text')
  const opfDoc = new DOMParser().parseFromString(opfText, 'application/xml')
  const opfDir = dirname(normalizeZipPath(opfPath))

  interface ManifestItem {
    id: string
    href: string
    fullPath: string
    mediaType: string
    properties: string
  }

  const manifestById = new Map<string, ManifestItem>()
  let navItem: ManifestItem | undefined
  let ncxItem: ManifestItem | undefined

  for (const item of Array.from(opfDoc.querySelectorAll('manifest > item'))) {
    const id = item.getAttribute('id') ?? ''
    const href = item.getAttribute('href') ?? ''
    const mediaType = item.getAttribute('media-type') ?? ''
    const properties = item.getAttribute('properties') ?? ''
    const entry: ManifestItem = {
      id,
      href,
      fullPath: resolveRelativePath(opfDir, href),
      mediaType,
      properties
    }
    manifestById.set(id, entry)
    if (properties.split(/\s+/).includes('nav')) navItem = entry
    if (mediaType === 'application/x-dtbncx+xml') ncxItem = entry
  }

  const spineEl = opfDoc.querySelector('spine')
  const tocId = spineEl?.getAttribute('toc')
  if (!ncxItem && tocId) {
    ncxItem = manifestById.get(tocId)
  }

  const spineItems: ManifestItem[] = []
  for (const itemref of Array.from(opfDoc.querySelectorAll('spine > itemref'))) {
    const idref = itemref.getAttribute('idref')
    if (!idref) continue
    const m = manifestById.get(idref)
    if (m) spineItems.push(m)
  }

  // Extract paragraphs and track file+fragment -> first paragraph index
  const paragraphs: string[] = []
  const fileFirstParaIndex = new Map<string, number>()
  const fragmentParaIndex = new Map<string, number>()

  for (const item of spineItems) {
    const zf = zip.file(item.fullPath)
    if (!zf) continue
    const html = await zf.async('text')
    const doc = parseXmlOrHtml(html)

    const body = doc.body ?? doc.documentElement
    if (!body) continue

    const startParaOfFile = paragraphs.length
    const collectBlocks = (root: Element) => {
      for (const child of Array.from(root.children)) {
        const tag = child.tagName.toUpperCase()
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NAV' || tag === 'IMG' || tag === 'SVG') {
          continue
        }
        const id = child.getAttribute('id')
        if (BLOCK_TAGS.has(tag) || (tag === 'DIV' && !hasNestedBlock(child))) {
          const text = extractTextWithBr(child)
          if (text) {
            const pIdx = paragraphs.length
            paragraphs.push(text)
            if (id) fragmentParaIndex.set(`${item.fullPath}#${id}`, pIdx)
          }
        } else {
          if (id) fragmentParaIndex.set(`${item.fullPath}#${id}`, paragraphs.length)
          collectBlocks(child)
        }
      }
    }

    collectBlocks(body)
    if (paragraphs.length > startParaOfFile) {
      fileFirstParaIndex.set(item.fullPath, startParaOfFile)
    }
  }

  // Parse TOC (EPUB3 nav first, else EPUB2 NCX)
  interface RawTocItem {
    title: string
    targetPath: string
    fragment?: string
    level: 1 | 2 | 3
  }
  const rawToc: RawTocItem[] = []

  if (navItem) {
    const zf = zip.file(navItem.fullPath)
    if (zf) {
      const navHtml = await zf.async('text')
      const navDoc = parseXmlOrHtml(navHtml)
      const navDir = dirname(navItem.fullPath)
      const tocNav =
        navDoc.querySelector('nav[epub\\:type="toc"], nav[type="toc"], nav') ?? null
      const walkOl = (ol: Element | null, depth: number) => {
        if (!ol || depth > 3) return
        for (const li of Array.from(ol.children)) {
          if (li.tagName.toUpperCase() !== 'LI') continue
          const link = Array.from(li.children).find(
            (c) => c.tagName.toUpperCase() === 'A'
          )
          const href = link?.getAttribute('href')
          const title = link?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
          if (href && title) {
            const [relPath, frag] = href.split('#')
            rawToc.push({
              title,
              targetPath: resolveRelativePath(navDir, relPath || navItem!.href),
              fragment: frag,
              level: depth as 1 | 2 | 3
            })
          }
          const subOl = Array.from(li.children).find(
            (c) => c.tagName.toUpperCase() === 'OL'
          )
          if (subOl) walkOl(subOl, depth + 1)
        }
      }
      walkOl(tocNav?.querySelector('ol') ?? null, 1)
    }
  } else if (ncxItem) {
    const zf = zip.file(ncxItem.fullPath)
    if (zf) {
      const ncxXml = await zf.async('text')
      const ncxDoc = new DOMParser().parseFromString(ncxXml, 'application/xml')
      const ncxDir = dirname(ncxItem.fullPath)
      const walkNavPoints = (parent: Element, depth: number) => {
        if (depth > 3) return
        for (const np of Array.from(parent.children)) {
          if (np.tagName !== 'navPoint') continue
          const label = np.querySelector(':scope > navLabel > text')?.textContent?.trim() ?? ''
          const src = np.querySelector(':scope > content')?.getAttribute('src') ?? ''
          if (label && src) {
            const [relPath, frag] = src.split('#')
            rawToc.push({
              title: label,
              targetPath: resolveRelativePath(ncxDir, relPath),
              fragment: frag,
              level: depth as 1 | 2 | 3
            })
          }
          walkNavPoints(np, depth + 1)
        }
      }
      const navMap = ncxDoc.querySelector('navMap')
      if (navMap) walkNavPoints(navMap, 1)
    }
  }

  const tocAnchors: TitleAnchor[] = []
  const usedParaIdx = new Set<number>()
  for (const item of rawToc) {
    let paraIdx: number | undefined
    if (item.fragment) {
      paraIdx = fragmentParaIndex.get(`${item.targetPath}#${item.fragment}`)
    }
    if (paraIdx === undefined) {
      paraIdx = fileFirstParaIndex.get(item.targetPath)
    }
    if (paraIdx !== undefined && paraIdx < paragraphs.length && !usedParaIdx.has(paraIdx)) {
      usedParaIdx.add(paraIdx)
      tocAnchors.push({
        paraIndex: paraIdx,
        level: item.level,
        title: item.title
      })
    }
  }

  return {
    paragraphs,
    tocAnchors: tocAnchors.length >= 2 ? tocAnchors : undefined
  }
}
