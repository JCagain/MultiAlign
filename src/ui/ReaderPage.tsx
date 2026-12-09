import type { ComponentChildren, VNode } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  applyAppearanceVars,
  buildSelectionFromTokens,
  DEFAULT_FONT_SIZE,
  DEFAULT_LINE_HEIGHT,
  entriesSignal,
  extractTokens,
  getSyncedSettings,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MAX_SELECTED_TOKENS,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  openLookupModal,
  saveSyncedSettings,
  selectOccurrencesByBook,
  settingsSignal,
  showToast,
  tokenizeContext,
  wordbooksSignal,
  type BookOccurrenceRecord,
  type TokenSegment
} from 'context-vocab'
import {
  buildInitialRefsForSentence,
  flattenCellSentences
} from '../core/align-sentences'
import { buildBookPages } from '../core/pagination'
import { resolveLiveOccurrenceLocation } from '../core/relocate'
import {
  isEnLang,
  resolveEffectiveRefVersionId,
  type Book,
  type BookOccurrencePayload,
  type BookPrefs,
  type Paragraph,
  type Segment
} from '../core/types'
import {
  highlightedSegmentIdSignal,
  progressMapSignal
} from '../vocab-integration/state'
import {
  getBook,
  saveReadingProgress,
  updateBookPrefsLocal
} from '../vocab-integration/storage-ext'
import { LookupParallelRefsSlot } from '../vocab-integration/ui-ext'
import { navigateReader } from './router'

const DEFAULT_PALETTE: { fg: string; bg: string }[] = [
  { fg: 'var(--text)', bg: 'transparent' },
  { fg: '#1e3a5f', bg: '#f0f7ff' },
  { fg: '#3b2f1e', bg: '#fdf6ec' },
  { fg: '#1f3b2c', bg: '#eefaf3' },
  { fg: '#3e2347', bg: '#f8f0fc' }
]

interface SelectionState {
  segmentId: string
  versionId: string
  versionPos: number
  sentIndex: number
  sentenceText: string
  tokens: TokenSegment[]
  selectedIndices: number[]
}

interface UnderlineHighlight {
  startInPara: number
  endInPara: number
  records: BookOccurrenceRecord[]
}

export function ReaderPage({
  bookId,
  initialSegId,
  isDesktop
}: {
  bookId: string
  initialSegId?: string
  isDesktop: boolean
}): VNode {
  const [book, setBook] = useState<Book | null>(null)
  const [loading, setLoading] = useState(true)
  const [pageIdx, setPageIdx] = useState(0)
  const [tocOpen, setTocOpen] = useState(false)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [printAllMode, setPrintAllMode] = useState(false)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selection, setSelection] = useState<SelectionState | null>(null)
  const [expandedTapSegs, setExpandedTapSegs] = useState<Record<string, boolean>>({})
  const [activePopover, setActivePopover] = useState<{
    records: BookOccurrenceRecord[]
  } | null>(null)
  const [flashSegId, setFlashSegId] = useState<string | null>(null)

  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    void getBook(bookId).then((b) => {
      if (!active) return
      setBook(b ?? null)
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [bookId])

  const pages = useMemo(() => (book ? buildBookPages(book) : []), [book])

  // Initial page location: ?seg= or saved reading progress
  useEffect(() => {
    if (!book || pages.length === 0) return
    const targetSeg =
      initialSegId ??
      highlightedSegmentIdSignal.value ??
      progressMapSignal.value[book.id]?.segmentId

    if (!targetSeg) {
      setPageIdx(0)
      return
    }

    let segIdx = book.segments.findIndex((s) => s.id === targetSeg)
    let resolvedSegId = targetSeg

    // If ?seg= missing due to cross-device sync race, attempt live lookup from entries
    if (segIdx === -1 && initialSegId) {
      const bookOccs = selectOccurrencesByBook(entriesSignal.value, book.id, {
        app: 'multialign'
      })
      const hitOcc = bookOccs.find(
        (r) => (r.occurrence.source as any)?.payload?.segmentId === initialSegId
      )
      if (hitOcc) {
        const live = resolveLiveOccurrenceLocation(book, hitOcc.occurrence)
        if (live) {
          resolvedSegId = live.segmentId
          segIdx = book.segments.findIndex((s) => s.id === live.segmentId)
        }
      }
      if (segIdx === -1) {
        showToast('原文位置已失效')
        return
      }
    }

    if (segIdx >= 0) {
      const targetPage = pages.findIndex(
        (p) => segIdx >= p.startSegIndex && segIdx < p.endSegIndex
      )
      if (targetPage >= 0) {
        setPageIdx(targetPage)
      }
      if (initialSegId || highlightedSegmentIdSignal.value) {
        setFlashSegId(resolvedSegId)
        highlightedSegmentIdSignal.value = null
      }
      setTimeout(() => {
        document
          .getElementById(`seg-${resolvedSegId}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }, 60)
    }
  }, [book, pages, initialSegId])

  // IntersectionObserver for 2s debounced reading progress
  useEffect(() => {
    if (!book || pages.length === 0 || printAllMode) return
    const currentPage = pages[pageIdx]
    if (!currentPage) return

    const visibleSet = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = e.target.getAttribute('data-seg-id')
          if (!id) continue
          if (e.isIntersecting) visibleSet.add(id)
          else visibleSet.delete(id)
        }
        const firstVisible = currentPage.segments.find((s) => visibleSet.has(s.id))
        if (firstVisible) {
          if (progressTimerRef.current) clearTimeout(progressTimerRef.current)
          const segId = firstVisible.id
          progressTimerRef.current = setTimeout(() => {
            void saveReadingProgress(book.id, segId)
          }, 2000)
        }
      },
      { threshold: 0.1 }
    )

    for (const seg of currentPage.segments) {
      const el = document.getElementById(`seg-${seg.id}`)
      if (el) observer.observe(el)
    }

    return () => {
      observer.disconnect()
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current)
    }
  }, [book, pages, pageIdx, printAllMode])

  const activeWordbookIds = useMemo(
    () => new Set(wordbooksSignal.value.filter((w) => !w.deleted).map((w) => w.id)),
    [wordbooksSignal.value]
  )

  const bookOccurrences = useMemo(() => {
    if (!book) return []
    return selectOccurrencesByBook(entriesSignal.value, book.id, {
      app: 'multialign',
      activeWordbookIds
    })
  }, [entriesSignal.value, book, activeWordbookIds])

  // Map segmentId -> versionId -> flattened sentIndex -> records
  const occurrenceIndex = useMemo(() => {
    const map = new Map<string, Map<string, Map<number, BookOccurrenceRecord[]>>>()
    if (!book) return map

    for (const rec of bookOccurrences) {
      const loc = resolveLiveOccurrenceLocation(book, rec.occurrence)
      if (!loc) continue
      const ver = book.versions[loc.versionPos]
      if (!ver) continue

      let segMap = map.get(loc.segmentId)
      if (!segMap) {
        segMap = new Map()
        map.set(loc.segmentId, segMap)
      }
      let verMap = segMap.get(ver.id)
      if (!verMap) {
        verMap = new Map()
        segMap.set(ver.id, verMap)
      }
      const list = verMap.get(loc.sentIndex) ?? []
      list.push(rec)
      verMap.set(loc.sentIndex, list)
    }
    return map
  }, [book, bookOccurrences])

  if (loading) {
    return (
      <div className="ma-page">
        <div className="cv-card">正在打开书籍...</div>
      </div>
    )
  }

  if (!book) {
    return (
      <div className="ma-page">
        <div className="cv-card ma-empty-card">
          <h2>未找到书籍</h2>
          <p className="ma-muted">该书可能已被删除或尚未同步到本机。</p>
          <button type="button" className="cv-btn" onClick={() => navigateReader('/books')}>
            返回书架
          </button>
        </div>
      </div>
    )
  }

  const allBookPrefs = (settingsSignal.value.bookPrefs ?? {}) as Record<string, BookPrefs>
  const prefs: BookPrefs = allBookPrefs[book.id] ?? {
    visibility: {},
    colors: {},
    updatedAt: 0
  }

  const getVisibility = (verId: string): 'show' | 'hide' | 'tap' =>
    prefs.visibility[verId] ?? 'show'

  const getColors = (verId: string, pos: number): { fg: string; bg: string } =>
    prefs.colors[verId] ?? DEFAULT_PALETTE[pos % DEFAULT_PALETTE.length]

  const hasEnglishVersion = book.versions.some((v) => isEnLang(v.lang))
  const currentPage = pages[pageIdx]
  const renderedSegments = printAllMode ? book.segments : currentPage?.segments ?? []

  const curFontSize = settingsSignal.value.appearance?.fontSize ?? DEFAULT_FONT_SIZE
  const curLineHeight =
    settingsSignal.value.appearance?.lineHeight ??
    settingsSignal.value.lineHeight ??
    DEFAULT_LINE_HEIGHT

  async function saveQuickAppearance(nextFontSize: number, nextLineHeight: number) {
    const current = await getSyncedSettings()
    const next = {
      ...current,
      appearance: {
        ...current.appearance,
        fontSize: nextFontSize,
        lineHeight: nextLineHeight,
        updatedAt: Date.now()
      }
    }
    await saveSyncedSettings(next, true)
    settingsSignal.value = next
    applyAppearanceVars(next)
  }

  function toggleTapSegment(segId: string) {
    setExpandedTapSegs((prev) => ({ ...prev, [segId]: !prev[segId] }))
  }

  function handleTokenClick(
    seg: Segment,
    verId: string,
    vPos: number,
    sentIndex: number,
    sentenceText: string,
    allTokens: TokenSegment[],
    token: TokenSegment
  ) {
    if (!selectionMode) return
    if (
      selection &&
      (selection.segmentId !== seg.id ||
        selection.versionId !== verId ||
        selection.sentIndex !== sentIndex)
    ) {
      showToast('只能在同一句内选择')
      setSelection({
        segmentId: seg.id,
        versionId: verId,
        versionPos: vPos,
        sentIndex,
        sentenceText,
        tokens: allTokens,
        selectedIndices: [token.index]
      })
      return
    }

    if (!selection) {
      setSelection({
        segmentId: seg.id,
        versionId: verId,
        versionPos: vPos,
        sentIndex,
        sentenceText,
        tokens: allTokens,
        selectedIndices: [token.index]
      })
      return
    }

    const exists = selection.selectedIndices.includes(token.index)
    if (exists) {
      const remaining = selection.selectedIndices.filter((idx) => idx !== token.index)
      setSelection(
        remaining.length > 0 ? { ...selection, selectedIndices: remaining } : null
      )
      return
    }

    if (selection.selectedIndices.length >= MAX_SELECTED_TOKENS) {
      showToast('最多选择 20 个词')
      return
    }

    setSelection({
      ...selection,
      selectedIndices: [...selection.selectedIndices, token.index]
    })
  }

  function openLookupForSelection() {
    if (!selection || !book) return
    const seg = book.segments.find((s) => s.id === selection.segmentId)
    if (!seg) return

    const built = buildSelectionFromTokens(
      selection.sentenceText,
      selection.tokens,
      selection.selectedIndices,
      'en'
    )
    const effRefId = resolveEffectiveRefVersionId(book, selection.versionId)
    const initialRefs = buildInitialRefsForSentence(
      book,
      seg,
      selection.versionPos,
      selection.sentIndex
    )
    const initialTranslation = effRefId ? initialRefs[effRefId]?.text : undefined

    const payload: BookOccurrencePayload = {
      bookId: book.id,
      segmentId: seg.id,
      versionId: selection.versionId,
      sentIndex: selection.sentIndex,
      refs: initialRefs
    }

    openLookupModal({
      lang: 'en',
      context: selection.sentenceText,
      ranges: built.ranges,
      surface: built.surface,
      spellingParts: built.spellingParts,
      query: built.query,
      translation: initialTranslation,
      source: {
        kind: 'external',
        app: 'multialign',
        refId: book.id,
        label: book.title,
        payload
      },
      renderSlot: (slotCtx) => (
        <LookupParallelRefsSlot
          book={book}
          segment={seg}
          sourceVersionId={selection.versionId}
          effRefId={effRefId}
          slotCtx={slotCtx}
        />
      ),
      onSaved: (result) => {
        setSelection(null)
        showToast(`已存入《${result.wordbookName}》`)
      }
    })
  }

  function renderParagraphBody(
    seg: Segment,
    verId: string,
    vPos: number,
    lang: string,
    para: Paragraph,
    paraFlatBaseIndex: number,
    isTapHidden: boolean
  ): ComponentChildren {
    const canSelectHere = selectionMode && !isTapHidden && isEnLang(lang)
    const verOccMap = occurrenceIndex.get(seg.id)?.get(verId)

    // Render sentence by sentence inside paragraph so both selection & underline highlights compose cleanly
    const nodes: ComponentChildren[] = []
    let cursor = 0

    for (let sIdx = 0; sIdx < para.sents.length; sIdx++) {
      const [sStart, sEnd] = para.sents[sIdx]
      const flatSentIdx = paraFlatBaseIndex + sIdx
      if (sStart > cursor) {
        nodes.push(para.text.slice(cursor, sStart))
      }

      const sentText = para.text.slice(sStart, sEnd)
      const sentOccs = verOccMap?.get(flatSentIdx) ?? []

      if (canSelectHere) {
        const segments = tokenizeContext(sentText)
        const wordTokens = extractTokens(segments)
        const isCurrentSent =
          selection?.segmentId === seg.id &&
          selection.versionId === verId &&
          selection.sentIndex === flatSentIdx

        nodes.push(
          <span key={`s-${sIdx}`}>
            {segments.map((tok, ti) => {
              if (tok.type === 'text') return tok.text
              const selected =
                isCurrentSent &&
                selection!.selectedIndices.includes(tok.index)
              const matchedRecs = sentOccs.filter((rec) =>
                rec.occurrence.ranges.some(
                  ([rs, re]) => tok.start < re && tok.end > rs
                )
              )
              return (
                <span
                  key={ti}
                  className={`ma-tok ${selected ? 'is-selected' : ''} ${matchedRecs.length > 0 ? 'ma-vocab-underline' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    handleTokenClick(
                      seg,
                      verId,
                      vPos,
                      flatSentIdx,
                      sentText,
                      wordTokens,
                      tok
                    )
                  }}
                >
                  {tok.text}
                </span>
              )
            })}
          </span>
        )
      } else if (sentOccs.length > 0) {
        // Merge character intervals within sentence
        const boundaries = new Set<number>([0, sentText.length])
        for (const rec of sentOccs) {
          for (const [rs, re] of rec.occurrence.ranges) {
            boundaries.add(Math.max(0, Math.min(sentText.length, rs)))
            boundaries.add(Math.max(0, Math.min(sentText.length, re)))
          }
        }
        const sortedPts = [...boundaries].sort((a, b) => a - b)
        const sentParts: ComponentChildren[] = []
        for (let b = 0; b < sortedPts.length - 1; b++) {
          const ps = sortedPts[b]
          const pe = sortedPts[b + 1]
          if (pe <= ps) continue
          const chunk = sentText.slice(ps, pe)
          const hits = sentOccs.filter((rec) =>
            rec.occurrence.ranges.some(([rs, re]) => ps >= rs && pe <= re)
          )
          if (hits.length > 0) {
            sentParts.push(
              <span
                key={`u-${b}`}
                className="ma-vocab-underline"
                onClick={(e) => {
                  e.stopPropagation()
                  setActivePopover({ records: hits })
                }}
              >
                {chunk}
              </span>
            )
          } else {
            sentParts.push(chunk)
          }
        }
        nodes.push(<span key={`s-${sIdx}`}>{sentParts}</span>)
      } else {
        nodes.push(sentText)
      }

      cursor = sEnd
    }

    if (cursor < para.text.length) {
      nodes.push(para.text.slice(cursor))
    }

    return nodes
  }

  function handlePrint(fullBook: boolean) {
    if (fullBook && book && book.segments.length > 300) {
      if (
        !window.confirm(
          `本书共 ${book.segments.length} 组，渲染全书打印可能较慢，是否继续？`
        )
      ) {
        return
      }
    }
    if (fullBook) {
      setPrintAllMode(true)
      setTimeout(() => {
        window.print()
        setPrintAllMode(false)
      }, 150)
    } else {
      window.print()
    }
  }

  const selectionPreview = selection
    ? buildSelectionFromTokens(
        selection.sentenceText,
        selection.tokens,
        selection.selectedIndices,
        'en'
      )
    : null

  return (
    <div className="ma-reader-wrap">
      <div className="ma-reader-toolbar ma-no-print">
        <div className="ma-reader-toolbar-left">
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            onClick={() => navigateReader('/books')}
          >
            ← 书架
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            onClick={() => setTocOpen((v) => !v)}
          >
            目录 ({pages.length} 页)
          </button>
          <strong className="ma-reader-book-title">{book.title}</strong>
        </div>

        <div className="ma-reader-toolbar-right">
          <button
            type="button"
            className={`cv-btn cv-btn-sm ${selectionMode ? 'cv-btn-primary' : ''}`}
            disabled={!hasEnglishVersion}
            title={hasEnglishVersion ? '进入/退出划词查词模式' : '本书无英文版本，暂不支持划词'}
            onClick={() => {
              setSelectionMode((v) => !v)
              setSelection(null)
            }}
          >
            {selectionMode ? '退出划词' : '划词'}
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            onClick={() => setPrefsOpen((v) => !v)}
          >
            显示与排版
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            onClick={() => handlePrint(false)}
          >
            打印本页
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            onClick={() => handlePrint(true)}
          >
            打印全书
          </button>
          {isDesktop && (
            <button
              type="button"
              className="cv-btn cv-btn-sm"
              onClick={() =>
                navigateReader(`/books/${encodeURIComponent(book.id)}/review`)
              }
            >
              编辑对齐
            </button>
          )}
        </div>
      </div>

      {!hasEnglishVersion && (
        <div className="ma-muted ma-no-print" style={{ fontSize: '12px', marginBottom: '8px' }}>
          提示：本书没有英文版本，第一版暂不支持划词查词。
        </div>
      )}

      {selectionMode && selection && selectionPreview && (
        <div className="ma-selection-bar ma-no-print">
          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            已选（{selection.selectedIndices.length}/{MAX_SELECTED_TOKENS}）：
            <strong>{selectionPreview.preview}</strong>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
            <button
              type="button"
              className="cv-btn cv-btn-sm cv-btn-primary"
              onClick={openLookupForSelection}
            >
              查词
            </button>
            <button
              type="button"
              className="cv-btn cv-btn-sm"
              onClick={() => setSelection(null)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {prefsOpen && (
        <div className="cv-card ma-prefs-panel ma-no-print">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>版本显隐、配色与排版</strong>
            <button type="button" className="cv-btn cv-btn-sm" onClick={() => setPrefsOpen(false)}>
              收起
            </button>
          </div>

          <div className="ma-prefs-grid">
            <label style={{ fontSize: '13px' }}>
              正文字号：{curFontSize}px
              <input
                type="range"
                min={MIN_FONT_SIZE}
                max={MAX_FONT_SIZE}
                step={1}
                value={curFontSize}
                onInput={(e) =>
                  void saveQuickAppearance(
                    Number((e.target as HTMLInputElement).value),
                    curLineHeight
                  )
                }
              />
            </label>
            <label style={{ fontSize: '13px' }}>
              行距：{curLineHeight.toFixed(2)}
              <input
                type="range"
                min={MIN_LINE_HEIGHT}
                max={MAX_LINE_HEIGHT}
                step={0.05}
                value={curLineHeight}
                onInput={(e) =>
                  void saveQuickAppearance(
                    curFontSize,
                    Number((e.target as HTMLInputElement).value)
                  )
                }
              />
            </label>
          </div>

          <div style={{ display: 'grid', gap: '8px', marginTop: '10px' }}>
            {book.versions.map((ver, idx) => {
              const vis = getVisibility(ver.id)
              const col = getColors(ver.id, idx)
              return (
                <div key={ver.id} className="ma-prefs-ver-row">
                  <span>
                    版本 {idx + 1}：{ver.label}（{ver.lang}）
                  </span>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      className="cv-input"
                      style={{ width: 'auto' }}
                      value={vis}
                      onChange={(e) => {
                        const nextVis = (e.target as HTMLSelectElement).value as
                          | 'show'
                          | 'hide'
                          | 'tap'
                        void updateBookPrefsLocal(book.id, (prev) => ({
                          ...prev,
                          visibility: { ...prev.visibility, [ver.id]: nextVis }
                        }))
                      }}
                    >
                      <option value="show">常显</option>
                      <option value="tap">点击展开</option>
                      <option value="hide">隐藏</option>
                    </select>
                    <label style={{ fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      字色
                      <input
                        type="color"
                        value={col.fg.startsWith('#') ? col.fg : '#1e293b'}
                        onChange={(e) => {
                          const fg = (e.target as HTMLInputElement).value
                          void updateBookPrefsLocal(book.id, (prev) => ({
                            ...prev,
                            colors: {
                              ...prev.colors,
                              [ver.id]: { ...col, fg }
                            }
                          }))
                        }}
                      />
                    </label>
                    <label style={{ fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      背景
                      <input
                        type="color"
                        value={col.bg.startsWith('#') ? col.bg : '#ffffff'}
                        onChange={(e) => {
                          const bg = (e.target as HTMLInputElement).value
                          void updateBookPrefsLocal(book.id, (prev) => ({
                            ...prev,
                            colors: {
                              ...prev.colors,
                              [ver.id]: { ...col, bg }
                            }
                          }))
                        }}
                      />
                    </label>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="ma-muted" style={{ fontSize: '12px', marginTop: '8px' }}>
            打印提示：浏览器打印对话框需勾选「背景图形」方能印出版本背景底色。
          </div>
        </div>
      )}

      {tocOpen && (
        <div className="cv-modal-backdrop ma-no-print" onClick={() => setTocOpen(false)}>
          <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h3 style={{ margin: 0 }}>
                {book.chapters.length > 0 ? '目录' : '分段导航（每 100 组）'}
              </h3>
              <button type="button" className="cv-btn cv-btn-sm" onClick={() => setTocOpen(false)}>
                关闭
              </button>
            </div>
            <div className="ma-toc-list">
              {pages.map((p) => (
                <button
                  key={p.pageIndex}
                  type="button"
                  className={`ma-toc-item level-${p.level} ${p.pageIndex === pageIdx ? 'is-active' : ''}`}
                  onClick={() => {
                    setPageIdx(p.pageIndex)
                    setTocOpen(false)
                    window.scrollTo({ top: 0, behavior: 'smooth' })
                  }}
                >
                  <span>{p.title}</span>
                  <span className="ma-muted" style={{ fontSize: '12px' }}>
                    {p.startSegIndex + 1}–{p.endSegIndex}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="ma-reader-body">
        {renderedSegments.map((seg) => {
          const isTapExpanded = Boolean(expandedTapSegs[seg.id])
          const hasAnyTap = book.versions.some((v) => getVisibility(v.id) === 'tap')

          return (
            <article
              key={seg.id}
              id={`seg-${seg.id}`}
              data-seg-id={seg.id}
              className={`ma-segment ${flashSegId === seg.id ? 'is-highlighted' : ''}`}
              onClick={() => {
                if (hasAnyTap && !selectionMode) {
                  toggleTapSegment(seg.id)
                }
              }}
            >
              {book.versions.map((ver, vPos) => {
                const vis = getVisibility(ver.id)
                const col = getColors(ver.id, vPos)
                const cell = seg.cells[vPos]
                const isTapCollapsed = vis === 'tap' && !isTapExpanded

                // Flatten base offset per paragraph in this cell
                let runningSentCount = 0
                const styleVars: Record<string, string> = {
                  [`--fg-${vPos}`]: col.fg,
                  [`--bg-${vPos}`]: col.bg
                }

                return (
                  <div
                    key={ver.id}
                    lang={ver.lang}
                    style={styleVars}
                    className={`ma-ver-block v${vPos} vis-${vis} ${isTapCollapsed ? 'is-tap-collapsed' : ''}`}
                  >
                    {isTapCollapsed ? (
                      <div className="ma-tap-placeholder ma-no-print">
                        点击本组展开「{ver.label}」
                      </div>
                    ) : null}

                    <div className={isTapCollapsed ? 'ma-tap-content-hidden' : ''}>
                      {cell.paras.length === 0 ? (
                        <p className="ma-para ma-empty-cell">—</p>
                      ) : (
                        cell.paras.map((para, pIdx) => {
                          const baseIdx = runningSentCount
                          runningSentCount += para.sents.length
                          return (
                            <p key={pIdx} className="ma-para">
                              {renderParagraphBody(
                                seg,
                                ver.id,
                                vPos,
                                ver.lang,
                                para,
                                baseIdx,
                                isTapCollapsed
                              )}
                            </p>
                          )
                        })
                      )}
                    </div>
                  </div>
                )
              })}
            </article>
          )
        })}
      </div>

      {!printAllMode && pages.length > 1 && (
        <div className="ma-page-nav ma-no-print">
          <button
            type="button"
            className="cv-btn"
            disabled={pageIdx <= 0}
            onClick={() => {
              setPageIdx((i) => Math.max(0, i - 1))
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            ← 上一页
          </button>
          <span className="ma-muted">
            第 {pageIdx + 1} / {pages.length} 页 · {currentPage?.title}
          </span>
          <button
            type="button"
            className="cv-btn"
            disabled={pageIdx >= pages.length - 1}
            onClick={() => {
              setPageIdx((i) => Math.min(pages.length - 1, i + 1))
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            下一页 →
          </button>
        </div>
      )}

      {hasEnglishVersion && (
        <button
          type="button"
          className={`ma-fab-select ma-no-print ${selectionMode ? 'is-active' : ''}`}
          onClick={() => {
            setSelectionMode((v) => !v)
            setSelection(null)
          }}
        >
          {selectionMode ? '完成划词' : '划词'}
        </button>
      )}

      {activePopover && (
        <div className="cv-modal-backdrop ma-no-print" onClick={() => setActivePopover(null)}>
          <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h3 style={{ margin: 0 }}>生词记录 ({activePopover.records.length})</h3>
              <button type="button" className="cv-btn cv-btn-sm" onClick={() => setActivePopover(null)}>
                关闭
              </button>
            </div>
            <div style={{ display: 'grid', gap: '10px' }}>
              {activePopover.records.map((rec) => {
                const firstDefs = rec.entry.dict?.items[0]?.defs.slice(0, 2).join('；')
                return (
                  <div key={`${rec.entryId}-${rec.occurrence.id}`} className="cv-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{rec.key}</strong>
                      <button
                        type="button"
                        className="cv-btn cv-btn-sm cv-btn-primary"
                        onClick={() => {
                          setActivePopover(null)
                          navigateReader(`/entries/${encodeURIComponent(rec.entryId)}`)
                        }}
                      >
                        查看详情
                      </button>
                    </div>
                    {firstDefs && (
                      <div style={{ fontSize: '13px', marginTop: '4px' }}>{firstDefs}</div>
                    )}
                    {rec.occurrence.note && (
                      <div className="ma-muted" style={{ fontSize: '12px', marginTop: '4px' }}>
                        笔记：{rec.occurrence.note}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
