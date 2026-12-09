import { alignBookParagraphs } from '../core/align-paragraphs'
import { checkParagraphCountDiffs } from '../core/checks'
import { detectTitles } from '../core/titles'
import type { Book, TitleAnchor, TitleExamples, Version } from '../core/types'

export interface AlignWorkerInputVersion {
  version: Version
  paragraphs: string[]
  tocAnchors?: TitleAnchor[]
  examples?: TitleExamples
}

export type AlignWorkerRequest =
  | {
      type: 'start'
      bookId: string
      title: string
      items: AlignWorkerInputVersion[]
      ignoreWarnings?: boolean
    }
  | {
      type: 'confirm-continue'
    }
  | {
      type: 'cancel'
    }

export type AlignWorkerResponse =
  | { type: 'progress'; stage: string; percent: number }
  | { type: 'warnings-confirm'; warnings: string[] }
  | { type: 'done'; book: Book }
  | { type: 'error'; message: string }

let pendingStart: Extract<AlignWorkerRequest, { type: 'start' }> | null = null

function executeAlignment(req: Extract<AlignWorkerRequest, { type: 'start' }>) {
  try {
    self.postMessage({
      type: 'progress',
      stage: '识别章节标题...',
      percent: 20
    } satisfies AlignWorkerResponse)

    const versions = req.items.map((it) => it.version)
    const versionParas = req.items.map((it) => it.paragraphs)

    const diffWarnings = checkParagraphCountDiffs(versions, versionParas)
    if (diffWarnings.length > 0 && !req.ignoreWarnings) {
      pendingStart = req
      self.postMessage({
        type: 'warnings-confirm',
        warnings: diffWarnings
      } satisfies AlignWorkerResponse)
      return
    }

    const titleAnchors = req.items.map((it) =>
      detectTitles(it.paragraphs, {
        tocAnchors: it.tocAnchors,
        examples: it.examples
      })
    )

    self.postMessage({
      type: 'progress',
      stage: '正在对齐段落与句子...',
      percent: 55
    } satisfies AlignWorkerResponse)

    const aligned = alignBookParagraphs(versions, versionParas, titleAnchors)

    const now = Date.now()
    const book: Book = {
      id: req.bookId,
      title: req.title,
      versions,
      defaultRefVersionId: versions[1]?.id ?? versions[0].id,
      segments: aligned.segments,
      chapters: aligned.chapters,
      warnings: [...diffWarnings, ...aligned.warnings],
      createdAt: now,
      updatedAt: now
    }

    self.postMessage({
      type: 'progress',
      stage: '完成对齐',
      percent: 100
    } satisfies AlignWorkerResponse)

    self.postMessage({
      type: 'done',
      book
    } satisfies AlignWorkerResponse)
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : '对齐过程中发生未知错误'
    } satisfies AlignWorkerResponse)
  }
}

self.onmessage = (e: MessageEvent<AlignWorkerRequest>) => {
  const msg = e.data
  if (msg.type === 'start') {
    pendingStart = null
    executeAlignment(msg)
  } else if (msg.type === 'confirm-continue') {
    if (pendingStart) {
      const next = { ...pendingStart, ignoreWarnings: true }
      pendingStart = null
      executeAlignment(next)
    }
  } else if (msg.type === 'cancel') {
    pendingStart = null
  }
}
