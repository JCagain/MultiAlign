import type { VNode } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import {
  applyAppearanceVars,
  DEFAULT_LINE_HEIGHT,
  getSyncedSettings,
  MAX_LINE_HEIGHT,
  MIN_LINE_HEIGHT,
  saveSyncedSettings,
  settingsSignal,
  type JumpToSourceState,
  type LookupModalSlotContext,
  type Occurrence
} from 'context-vocab'
import { flattenCellSentences, joinRefSentences } from '../core/align-sentences'
import type {
  Book,
  BookOccurrencePayload,
  RefSentence,
  Segment
} from '../core/types'
import { navigateReader } from '../ui/router'
import { bookIndexSignal, highlightedSegmentIdSignal } from './state'
import { getBook } from './storage-ext'

export function ExternalBookRefs({ occ }: { occ: Occurrence }): VNode | null {
  const [expanded, setExpanded] = useState(false)
  const [book, setBook] = useState<Book | null>(null)

  if (occ.source.kind !== 'external' || occ.source.app !== 'multialign') {
    return null
  }
  const payload = occ.source.payload as BookOccurrencePayload | undefined
  if (!payload || !payload.refs) return null

  const bookIdxItem = bookIndexSignal.value.find((b) => b.id === payload.bookId)
  const bookExists = Boolean(bookIdxItem && !bookIdxItem.deleted)

  useEffect(() => {
    let active = true
    if (!bookExists) {
      setBook(null)
      return
    }
    void getBook(payload.bookId).then((b) => {
      if (active) setBook(b ?? null)
    })
    return () => {
      active = false
    }
  }, [payload.bookId, bookExists])

  // Determine valid reference entries ordered by current book.versions (when available)
  const versionsSource = book?.versions ?? bookIdxItem?.versions
  const orderedRefs: { id: string; label: string; text: string }[] = []

  if (bookExists && versionsSource && versionsSource.length > 0) {
    for (const v of versionsSource) {
      if (v.id === payload.versionId) continue
      const ref = payload.refs[v.id]
      if (ref && ref.text) {
        orderedRefs.push({ id: v.id, label: v.label, text: ref.text })
      }
    }
  } else if (!bookExists) {
    // Book deleted: show remaining refs if any, or return null if none
    for (const [verId, ref] of Object.entries(payload.refs)) {
      if (verId === payload.versionId) continue
      if (ref && ref.text) {
        orderedRefs.push({ id: verId, label: '对照版本', text: ref.text })
      }
    }
  }

  if (orderedRefs.length === 0) return null

  return (
    <div className="ma-extra-refs">
      <button
        type="button"
        className="cv-btn cv-btn-sm"
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded ? '收起' : `展开全部版本对照 (${orderedRefs.length})`}
      </button>
      {expanded && (
        <div className="ma-extra-refs-list">
          {orderedRefs.map((item) => (
            <div key={item.id} className="ma-extra-ref-item">
              <span className="ma-extra-ref-label">{item.label}：</span>
              <span>{item.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function getBookJumpState(occ: Occurrence): JumpToSourceState | null {
  if (occ.source.kind !== 'external' || occ.source.app !== 'multialign') {
    return null
  }
  const payload = occ.source.payload as BookOccurrencePayload | undefined
  if (!payload) return { disabled: true, reason: '原文位置已失效' }

  const bookItem = bookIndexSignal.value.find((b) => b.id === payload.bookId)
  if (!bookItem || bookItem.deleted) {
    return { disabled: true, reason: '来源已删除' }
  }

  const versionExists = bookItem.versions.some((v) => v.id === payload.versionId)
  if (!versionExists) {
    return { disabled: true, reason: '原文位置已失效（版本已删除）' }
  }

  if (!payload.segmentId) {
    return { disabled: true, reason: '原文位置已失效' }
  }

  return { disabled: false }
}

export function jumpToBookOccurrence(occ: Occurrence): void {
  if (occ.source.kind !== 'external' || occ.source.app !== 'multialign') return
  const payload = occ.source.payload as BookOccurrencePayload | undefined
  if (!payload || !payload.segmentId) return
  highlightedSegmentIdSignal.value = payload.segmentId
  navigateReader(
    `/books/${encodeURIComponent(payload.bookId)}?seg=${encodeURIComponent(payload.segmentId)}`
  )
}

export function ReaderLineHeightControl(): VNode {
  const currentLh =
    settingsSignal.value.appearance?.lineHeight ??
    settingsSignal.value.lineHeight ??
    DEFAULT_LINE_HEIGHT
  const [lineHeight, setLineHeight] = useState<number>(currentLh)

  useEffect(() => {
    setLineHeight(currentLh)
  }, [currentLh])

  async function handleChange(nextVal: number) {
    setLineHeight(nextVal)
    const current = await getSyncedSettings()
    const nextSettings = {
      ...current,
      appearance: {
        ...current.appearance,
        lineHeight: nextVal,
        updatedAt: Date.now()
      }
    }
    await saveSyncedSettings(nextSettings, true)
    settingsSignal.value = nextSettings
    applyAppearanceVars(nextSettings)
  }

  return (
    <label style={{ display: 'grid', gap: '4px', fontSize: '14px' }}>
      <span>全局阅读行距：{lineHeight.toFixed(2)}</span>
      <input
        type="range"
        min={MIN_LINE_HEIGHT}
        max={MAX_LINE_HEIGHT}
        step={0.05}
        value={lineHeight}
        onInput={(e) => {
          const v = Number((e.target as HTMLInputElement).value)
          void handleChange(v)
        }}
      />
    </label>
  )
}

export function LookupParallelRefsSlot({
  book,
  segment,
  sourceVersionId,
  effRefId,
  slotCtx
}: {
  book: Book
  segment: Segment
  sourceVersionId: string
  effRefId: string | null
  slotCtx: LookupModalSlotContext
}): VNode | null {
  const [showAll, setShowAll] = useState(false)
  const [editingVerId, setEditingVerId] = useState<string | null>(null)
  const [selectedSentSet, setSelectedSentSet] = useState<number[]>([])

  const otherVersions = book.versions.filter((v) => v.id !== sourceVersionId)
  if (otherVersions.length === 0) return null

  const payload =
    slotCtx.source.kind === 'external'
      ? (slotCtx.source.payload as BookOccurrencePayload | undefined)
      : undefined
  const refs: Record<string, RefSentence> = payload?.refs ?? {}

  const visibleVersions = showAll
    ? otherVersions
    : otherVersions.filter((v) => v.id === effRefId)

  function openEditor(verId: string) {
    setEditingVerId(verId)
    setSelectedSentSet(refs[verId]?.sentIdx ? [...refs[verId].sentIdx] : [])
  }

  function toggleSentSelection(idx: number) {
    setSelectedSentSet((prev) => {
      if (prev.includes(idx)) {
        // Only allow deselecting from ends to keep adjacency, or reset to single
        const sorted = [...prev].sort((a, b) => a - b)
        if (idx === sorted[0] || idx === sorted[sorted.length - 1]) {
          return sorted.filter((x) => x !== idx)
        }
        return [idx]
      }
      if (prev.length === 0) return [idx]
      const sorted = [...prev].sort((a, b) => a - b)
      const min = sorted[0]
      const max = sorted[sorted.length - 1]
      if (idx === min - 1 || idx === max + 1) {
        return [...sorted, idx].sort((a, b) => a - b)
      }
      // Non-adjacent click restarts contiguous selection from that sentence
      return [idx]
    })
  }

  function applyEdit(verId: string, clearToNone = false) {
    const vPos = book.versions.findIndex((v) => v.id === verId)
    const ver = book.versions[vPos]
    if (!ver) return

    const sortedIdx = clearToNone ? [] : [...selectedSentSet].sort((a, b) => a - b)
    const flattened = flattenCellSentences(segment.cells[vPos])
    const newText =
      sortedIdx.length > 0
        ? joinRefSentences(
            sortedIdx.map((i) => flattened[i]?.text ?? '').filter(Boolean),
            ver.lang
          )
        : ''

    slotCtx.setSource((prev) => {
      if (prev.kind !== 'external') return prev
      const prevPayload = (prev.payload ?? {}) as BookOccurrencePayload
      const nextRefs = { ...(prevPayload.refs ?? {}) }
      if (sortedIdx.length === 0) {
        nextRefs[verId] = { text: '', sentIdx: [], manual: true }
      } else {
        nextRefs[verId] = {
          text: newText,
          sentIdx: sortedIdx,
          manual: true
        }
      }
      return {
        ...prev,
        payload: {
          ...prevPayload,
          refs: nextRefs
        }
      }
    })

    if (verId === effRefId) {
      slotCtx.setTranslation(newText)
    }
    setEditingVerId(null)
  }

  return (
    <div className="ma-lookup-slot">
      <div className="ma-lookup-slot-head">
        <strong>多版本对照句</strong>
        {otherVersions.length > 1 && (
          <button
            type="button"
            className="cv-btn cv-btn-sm"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? '仅看默认对照' : `展开全部版本 (${otherVersions.length})`}
          </button>
        )}
      </div>

      <div className="ma-lookup-slot-list">
        {visibleVersions.map((ver) => {
          const vPos = book.versions.findIndex((v) => v.id === ver.id)
          const ref = refs[ver.id]
          const isEditing = editingVerId === ver.id
          const flattened = flattenCellSentences(segment.cells[vPos])

          return (
            <div key={ver.id} className="ma-lookup-slot-item">
              <div className="ma-lookup-slot-item-top">
                <span className="ma-lookup-ver-tag">
                  {ver.label}
                  {ver.id === effRefId ? '（默认对照）' : ''}
                  {ref?.manual ? ' · 已手动修改' : ''}
                </span>
                <button
                  type="button"
                  className="cv-btn cv-btn-sm"
                  onClick={() =>
                    isEditing ? setEditingVerId(null) : openEditor(ver.id)
                  }
                >
                  {isEditing ? '收起' : '修改'}
                </button>
              </div>
              <div className="ma-lookup-ref-text">
                {ref?.text ? ref.text : <span className="ma-muted">（无对应句）</span>}
              </div>

              {isEditing && (
                <div className="ma-lookup-picker">
                  <div className="ma-muted" style={{ fontSize: '12px', marginBottom: '6px' }}>
                    点选本组中 1 到多句（须相邻）作为对应句：
                  </div>
                  {flattened.length === 0 ? (
                    <div className="ma-muted">该版本在本组无句子</div>
                  ) : (
                    <div className="ma-lookup-sent-options">
                      {flattened.map((s) => {
                        const checked = selectedSentSet.includes(s.sentIndex)
                        return (
                          <button
                            key={s.sentIndex}
                            type="button"
                            className={`ma-lookup-sent-opt ${checked ? 'is-selected' : ''}`}
                            onClick={() => toggleSentSelection(s.sentIndex)}
                          >
                            {s.text}
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm cv-btn-primary"
                      onClick={() => applyEdit(ver.id, false)}
                    >
                      确定所选
                    </button>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm"
                      onClick={() => applyEdit(ver.id, true)}
                    >
                      无对应句
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
