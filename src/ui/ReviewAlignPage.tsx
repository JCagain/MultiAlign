import type { VNode } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { showToast, syncEngine } from 'context-vocab'
import {
  mergeParagraphWithNext,
  mergeWithNextSegment,
  moveFirstParaUp,
  moveLastParaDown,
  recomputeSentGroups,
  shiftCellDown,
  shiftCellUp,
  splitParagraphAtSentence,
  splitSegmentAtPara,
  type EditState
} from '../core/edit-ops'
import type { Book, Chapter, Segment } from '../core/types'
import { getBook, saveBook } from '../vocab-integration/storage-ext'
import { navigateReader } from './router'

interface HistorySnapshot {
  segments: Segment[]
  chapters: Chapter[]
}

const MAX_UNDO_STEPS = 80

function isSuspiciousSegment(seg: Segment): boolean {
  if (seg.score !== undefined && seg.score < 0.5) return true
  return seg.cells.some((c) => c.paras.length === 0)
}

export function ReviewAlignPage({
  bookId,
  isDesktop
}: {
  bookId: string
  isDesktop: boolean
}): VNode {
  if (!isDesktop) {
    return (
      <div className="ma-page">
        <div className="cv-card ma-empty-card">
          <h2>请在电脑上操作</h2>
          <p className="ma-muted">对齐审阅与人工修正需要在视口宽 ≥ 1024px 的电脑端进行。</p>
          <button type="button" className="cv-btn" onClick={() => navigateReader('/books')}>
            返回书架
          </button>
        </div>
      </div>
    )
  }

  const [originalBook, setOriginalBook] = useState<Book | null>(null)
  const [segments, setSegments] = useState<Segment[]>([])
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set())
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([])
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([])
  const [onlySuspicious, setOnlySuspicious] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editingChapterSegId, setEditingChapterSegId] = useState<string | null>(null)
  const [chapTitleInput, setChapTitleInput] = useState('')
  const [chapLevelInput, setChapLevelInput] = useState<1 | 2 | 3>(1)

  useEffect(() => {
    let active = true
    setLoading(true)
    void getBook(bookId).then((b) => {
      if (!active) return
      if (b) {
        setOriginalBook(b)
        setSegments(b.segments)
        setChapters(b.chapters)
        setDirtyIds(new Set())
        setUndoStack([])
        setRedoStack([])
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [bookId])

  if (loading) {
    return (
      <div className="ma-page">
        <div className="cv-card">加载中...</div>
      </div>
    )
  }

  if (!originalBook) {
    return (
      <div className="ma-page">
        <div className="cv-card">
          <p>未找到该书籍</p>
          <button type="button" className="cv-btn" onClick={() => navigateReader('/books')}>
            返回书架
          </button>
        </div>
      </div>
    )
  }

  function applyEdit(next: EditState) {
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STEPS - 1)), { segments, chapters }])
    setRedoStack([])
    setSegments(next.segments)
    setChapters(next.chapters)
    if (next.dirtySegmentIds) {
      setDirtyIds((prev) => {
        const s = new Set(prev)
        for (const id of next.dirtySegmentIds!) s.add(id)
        return s
      })
    }
  }

  function handleUndo() {
    if (undoStack.length === 0) return
    const last = undoStack[undoStack.length - 1]
    setUndoStack((prev) => prev.slice(0, -1))
    setRedoStack((prev) => [...prev, { segments, chapters }])
    setSegments(last.segments)
    setChapters(last.chapters)
  }

  function handleRedo() {
    if (redoStack.length === 0) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack((prev) => prev.slice(0, -1))
    setUndoStack((prev) => [...prev, { segments, chapters }])
    setSegments(next.segments)
    setChapters(next.chapters)
  }

  function jumpSuspicious(dir: 1 | -1) {
    const indices = segments
      .map((s, idx) => (isSuspiciousSegment(s) ? idx : -1))
      .filter((idx) => idx >= 0)
    if (indices.length === 0) {
      showToast('没有可疑组')
      return
    }
    const targetIdx = dir === 1 ? indices[0] : indices[indices.length - 1]
    const el = document.getElementById(`rev-seg-${segments[targetIdx].id}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  function openChapterEditor(segId: string) {
    const existing = chapters.find((c) => c.segmentId === segId)
    setEditingChapterSegId(segId)
    setChapTitleInput(existing?.title ?? '')
    setChapLevelInput(existing?.level ?? 1)
  }

  function saveChapterBinding(segId: string) {
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STEPS - 1)), { segments, chapters }])
    setRedoStack([])
    const title = chapTitleInput.trim()
    if (!title) {
      setChapters((prev) => prev.filter((c) => c.segmentId !== segId))
    } else {
      const existing = chapters.find((c) => c.segmentId === segId)
      if (existing) {
        setChapters((prev) =>
          prev.map((c) =>
            c.segmentId === segId ? { ...c, title, level: chapLevelInput } : c
          )
        )
      } else {
        setChapters((prev) => [
          ...prev,
          { id: crypto.randomUUID(), title, level: chapLevelInput, segmentId: segId }
        ])
      }
    }
    setEditingChapterSegId(null)
  }

  async function handleSave() {
    if (!originalBook) return
    setSaving(true)
    try {
      const nextSegs =
        dirtyIds.size > 0
          ? recomputeSentGroups(segments, originalBook.versions, dirtyIds)
          : segments
      const nextBook: Book = {
        ...originalBook,
        segments: nextSegs,
        chapters,
        updatedAt: Date.now()
      }
      await saveBook(nextBook, {
        prevBook: originalBook,
        relocateOccurrences: true
      })
      void syncEngine.syncNow()
      showToast('修正已保存并重定位生词出处')
      navigateReader(`/books/${encodeURIComponent(nextBook.id)}`)
    } finally {
      setSaving(false)
    }
  }

  const chapterBySegId = new Map(chapters.map((c) => [c.segmentId, c]))
  const suspiciousCount = segments.filter(isSuspiciousSegment).length
  const displayedSegments = segments
    .map((seg, idx) => ({ seg, idx }))
    .filter((item) => !onlySuspicious || isSuspiciousSegment(item.seg))

  return (
    <div className="ma-page">
      <div className="ma-review-toolbar">
        <div>
          <h1 className="ma-page-title" style={{ margin: 0 }}>
            对齐审阅：{originalBook.title}
          </h1>
          <div className="ma-muted" style={{ fontSize: '13px' }}>
            共 {segments.length} 组 · 可疑 {suspiciousCount} 组
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '13px' }}>
            <input
              type="checkbox"
              checked={onlySuspicious}
              onChange={(e) => setOnlySuspicious((e.target as HTMLInputElement).checked)}
            />
            只看可疑 ({suspiciousCount})
          </label>
          <button type="button" className="cv-btn cv-btn-sm" onClick={() => jumpSuspicious(-1)}>
            末个可疑
          </button>
          <button type="button" className="cv-btn cv-btn-sm" onClick={() => jumpSuspicious(1)}>
            首个可疑
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
          >
            撤销 ({undoStack.length})
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
          >
            重做 ({redoStack.length})
          </button>
          <button
            type="button"
            className="cv-btn"
            onClick={() => navigateReader(`/books/${encodeURIComponent(originalBook.id)}`)}
          >
            进入阅读
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-primary"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {saving ? '保存中...' : '保存修正'}
          </button>
        </div>
      </div>

      {originalBook.warnings.length > 0 && (
        <div className="ma-warning-banner" style={{ marginBottom: '12px' }}>
          <strong>对齐提示：</strong>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
            {originalBook.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div style={{ display: 'grid', gap: '12px' }}>
        {displayedSegments.map(({ seg, idx }) => {
          const suspicious = isSuspiciousSegment(seg)
          const boundChap = chapterBySegId.get(seg.id)
          const maxParas = Math.max(...seg.cells.map((c) => c.paras.length))

          return (
            <div
              key={seg.id}
              id={`rev-seg-${seg.id}`}
              className={`cv-card ma-review-card ${suspicious ? 'is-suspicious' : ''}`}
            >
              <div className="ma-review-card-side">
                <div className="ma-review-seg-num">#{idx + 1}</div>
                {suspicious && <span className="ma-badge-warn">可疑</span>}
                {seg.score !== undefined && (
                  <div className="ma-muted" style={{ fontSize: '12px' }}>
                    {(seg.score * 100).toFixed(0)}%
                  </div>
                )}
              </div>

              <div className="ma-review-card-body">
                <div className="ma-review-card-head">
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    {boundChap ? (
                      <span className="ma-tag">
                        L{boundChap.level} 章节：{boundChap.title}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm"
                      onClick={() => openChapterEditor(seg.id)}
                    >
                      {boundChap ? '编辑章节' : '+ 设为章节'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm"
                      disabled={idx >= segments.length - 1}
                      onClick={() =>
                        applyEdit(mergeWithNextSegment(segments, chapters, idx))
                      }
                    >
                      与下一组合并
                    </button>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm"
                      disabled={maxParas <= 1}
                      onClick={() =>
                        applyEdit(splitSegmentAtPara(segments, chapters, idx, 1))
                      }
                    >
                      按段拆分组
                    </button>
                  </div>
                </div>

                {editingChapterSegId === seg.id && (
                  <div className="ma-chapter-editor">
                    <select
                      className="cv-input"
                      style={{ width: 'auto' }}
                      value={chapLevelInput}
                      onChange={(e) =>
                        setChapLevelInput(Number((e.target as HTMLSelectElement).value) as 1 | 2 | 3)
                      }
                    >
                      <option value={1}>一级章</option>
                      <option value={2}>二级节</option>
                      <option value={3}>三级小节</option>
                    </select>
                    <input
                      className="cv-input"
                      placeholder="输入章节标题（留空则移除）"
                      value={chapTitleInput}
                      onInput={(e) => setChapTitleInput((e.target as HTMLInputElement).value)}
                    />
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm cv-btn-primary"
                      onClick={() => saveChapterBinding(seg.id)}
                    >
                      确定
                    </button>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm"
                      onClick={() => setEditingChapterSegId(null)}
                    >
                      取消
                    </button>
                  </div>
                )}

                <div className="ma-review-cells">
                  {originalBook.versions.map((ver, vIdx) => {
                    const cell = seg.cells[vIdx]
                    return (
                      <div key={ver.id} className={`ma-review-cell v${vIdx}`}>
                        <div className="ma-review-cell-bar">
                          <strong>{ver.label}</strong>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="cv-btn cv-btn-sm"
                              disabled={idx === 0 || cell.paras.length === 0}
                              onClick={() =>
                                applyEdit(moveFirstParaUp(segments, chapters, idx, vIdx))
                              }
                            >
                              首段上移
                            </button>
                            <button
                              type="button"
                              className="cv-btn cv-btn-sm"
                              disabled={cell.paras.length === 0}
                              onClick={() =>
                                applyEdit(moveLastParaDown(segments, chapters, idx, vIdx))
                              }
                            >
                              末段下移
                            </button>
                            <button
                              type="button"
                              className="cv-btn cv-btn-sm"
                              disabled={idx === 0 || cell.paras.length === 0}
                              onClick={() =>
                                applyEdit(shiftCellUp(segments, chapters, idx, vIdx))
                              }
                            >
                              整格上移
                            </button>
                            <button
                              type="button"
                              className="cv-btn cv-btn-sm"
                              disabled={cell.paras.length === 0}
                              onClick={() =>
                                applyEdit(shiftCellDown(segments, chapters, idx, vIdx))
                              }
                            >
                              整格下移
                            </button>
                          </div>
                        </div>

                        {cell.paras.length === 0 ? (
                          <div className="ma-muted" style={{ padding: '6px 0' }}>
                            —（空位）
                          </div>
                        ) : (
                          <div style={{ display: 'grid', gap: '6px' }}>
                            {cell.paras.map((para, pIdx) => (
                              <div key={pIdx} className="ma-review-para">
                                <div lang={ver.lang}>{para.text}</div>
                                <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
                                  {para.sents.length > 1 && (
                                    <button
                                      type="button"
                                      className="cv-btn cv-btn-sm"
                                      onClick={() =>
                                        applyEdit(
                                          splitParagraphAtSentence(
                                            segments,
                                            chapters,
                                            idx,
                                            vIdx,
                                            pIdx,
                                            Math.floor(para.sents.length / 2) || 1,
                                            ver.lang
                                          )
                                        )
                                      }
                                    >
                                      句边界拆段
                                    </button>
                                  )}
                                  {pIdx < cell.paras.length - 1 && (
                                    <button
                                      type="button"
                                      className="cv-btn cv-btn-sm"
                                      onClick={() =>
                                        applyEdit(
                                          mergeParagraphWithNext(
                                            segments,
                                            chapters,
                                            idx,
                                            vIdx,
                                            pIdx,
                                            ver.lang
                                          )
                                        )
                                      }
                                    >
                                      段与下段合并
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
