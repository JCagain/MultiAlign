import type { VNode } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import {
  entriesSignal,
  getOccurrencesByBook,
  getSyncedSettings,
  saveSyncedSettings,
  selectOccurrencesByBook,
  settingsSignal,
  showToast,
  wordbooksSignal
} from 'context-vocab'
import { loadDemoBook } from '../../samples/demo-book'
import { appendVersionToBook } from '../core/append-version'
import { countDeleteVersionImpact, deleteVersionFromBook } from '../core/delete-version'
import { COMMON_LANG_OPTIONS, detectLanguage, isValidLangCode } from '../core/lang-detect'
import type { Book, BookIndexItem, BookPrefs, Version } from '../core/types'
import { extractEpub } from '../extract/epub'
import { extractPdf } from '../extract/pdf'
import { extractPastedText, extractTxt } from '../extract/txt'
import { bookIndexSignal, progressMapSignal } from '../vocab-integration/state'
import {
  deleteBookLocal,
  getBook,
  renameBookLocal,
  renameVersionLocal,
  saveBook,
  updateDefaultRefVersionLocal
} from '../vocab-integration/storage-ext'
import { navigateReader } from './router'

function stripExtension(filename: string): string {
  return filename.replace(/\.[^.]+$/, '') || filename
}

export function BookshelfPage({ isDesktop }: { isDesktop: boolean }): VNode {
  const entries = entriesSignal.value
  const activeWordbookIds = useMemo(
    () => new Set(wordbooksSignal.value.filter((w) => !w.deleted).map((w) => w.id)),
    [wordbooksSignal.value]
  )

  const books = bookIndexSignal.value
    .filter((b) => !b.deleted)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const progressMap = progressMapSignal.value

  const [loadingDemo, setLoadingDemo] = useState(false)
  const [manageBook, setManageBook] = useState<Book | null>(null)
  const [renameTitle, setRenameTitle] = useState('')
  const [verLabels, setVerLabels] = useState<Record<string, string>>({})

  // Append version modal state (desktop only)
  const [appendTargetBook, setAppendTargetBook] = useState<Book | null>(null)
  const [appendLabel, setAppendLabel] = useState('')
  const [appendLang, setAppendLang] = useState('')
  const [appendCustomLang, setAppendCustomLang] = useState('')
  const [appendSourceType, setAppendSourceType] = useState<Version['sourceType']>('paste')
  const [appendSourceName, setAppendSourceName] = useState('粘贴文本')
  const [appendPaste, setAppendPaste] = useState('')
  const [appendParas, setAppendParas] = useState<string[]>([])
  const [appendBusy, setAppendBusy] = useState(false)

  // Delete version confirm state
  const [deleteVerConfirm, setDeleteVerConfirm] = useState<{
    book: Book
    version: Version
    invalidatedCount: number
    removedRefCount: number
  } | null>(null)

  async function handleOpenDemo() {
    setLoadingDemo(true)
    try {
      const book = await loadDemoBook()
      showToast('演示文本已导入')
      navigateReader(`/books/${encodeURIComponent(book.id)}`)
    } finally {
      setLoadingDemo(false)
    }
  }

  async function openManage(item: BookIndexItem) {
    const full = await getBook(item.id)
    if (!full) {
      showToast('书籍数据未同步到本地，请先同步')
      return
    }
    setManageBook(full)
    setRenameTitle(full.title)
    const lbls: Record<string, string> = {}
    for (const v of full.versions) lbls[v.id] = v.label
    setVerLabels(lbls)
  }

  async function handleDeleteBook(item: BookIndexItem) {
    if (!window.confirm(`确定要删除《${item.title}》吗？`)) return
    if (!window.confirm(`再次确认：删除后本地和云端书架将移除《${item.title}》，已有生词将保留原文快照但失效原文跳转。`)) {
      return
    }
    await deleteBookLocal(item.id)
    setManageBook(null)
    showToast('已删除书籍')
  }

  async function handleDeleteVersionClick(book: Book, version: Version) {
    if (book.versions.length <= 2) {
      showToast('至少保留 2 个版本，如需删除请删除整本书')
      return
    }
    const records = await getOccurrencesByBook(book.id, { app: 'multialign' })
    const impact = countDeleteVersionImpact(records, version.id)
    setDeleteVerConfirm({
      book,
      version,
      invalidatedCount: impact.invalidatedSourceCount,
      removedRefCount: impact.removedRefCount
    })
  }

  async function confirmDeleteVersion() {
    if (!deleteVerConfirm) return
    const { book, version } = deleteVerConfirm
    const nextBook = deleteVersionFromBook(book, version.id)
    await saveBook(nextBook, { prevBook: book, relocateOccurrences: true })

    // Clean deleted version from bookPrefs
    const settings = await getSyncedSettings()
    const allPrefs = (settings.bookPrefs ?? {}) as Record<string, BookPrefs>
    const bp = allPrefs[book.id]
    if (bp) {
      const nextVis = { ...bp.visibility }
      const nextColors = { ...bp.colors }
      delete nextVis[version.id]
      delete nextColors[version.id]
      const nextSettings = {
        ...settings,
        bookPrefs: {
          ...allPrefs,
          [book.id]: {
            visibility: nextVis,
            colors: nextColors,
            updatedAt: Date.now()
          }
        }
      }
      await saveSyncedSettings(nextSettings, true)
      settingsSignal.value = nextSettings
    }

    setDeleteVerConfirm(null)
    setManageBook(nextBook)
    showToast(`已删除版本「${version.label}」`)
  }

  async function handleAppendFile(file: File) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!['txt', 'pdf', 'epub'].includes(ext)) {
      showToast('仅支持 .txt / .pdf / .epub 文件')
      return
    }
    setAppendBusy(true)
    try {
      const buf = await file.arrayBuffer()
      let paras: string[] = []
      if (ext === 'txt') {
        paras = extractTxt(buf)
      } else if (ext === 'pdf') {
        paras = await extractPdf(buf)
      } else {
        const res = await extractEpub(buf)
        paras = res.paragraphs
      }
      if (paras.length === 0) {
        showToast('未提取到文字')
        return
      }
      setAppendParas(paras)
      setAppendSourceType(ext as Version['sourceType'])
      setAppendSourceName(file.name)
      setAppendLabel(stripExtension(file.name))
      const detected = detectLanguage(paras.slice(0, 30).join('\n'))
      setAppendLang(detected)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取文件失败')
    } finally {
      setAppendBusy(false)
    }
  }

  async function handleConfirmAppend() {
    if (!appendTargetBook) return
    const finalLang = (appendLang === '__custom__' ? appendCustomLang : appendLang).trim()
    if (!isValidLangCode(finalLang)) {
      showToast('请选择或输入有效的语言代码（如 en、zh-Hans）')
      return
    }
    let paras = appendParas
    if (appendSourceType === 'paste') {
      paras = extractPastedText(appendPaste)
    }
    if (paras.length === 0) {
      showToast('未提取到文字')
      return
    }
    setAppendBusy(true)
    try {
      const newVer: Version = {
        id: crypto.randomUUID(),
        lang: finalLang,
        label: appendLabel.trim() || appendSourceName,
        sourceName: appendSourceName,
        sourceType: appendSourceType
      }
      const nextBook = appendVersionToBook(appendTargetBook, newVer, paras)
      await saveBook(nextBook, {
        prevBook: appendTargetBook,
        relocateOccurrences: true
      })
      setAppendTargetBook(null)
      setManageBook(nextBook)
      showToast(`已追加版本「${newVer.label}」`)
    } finally {
      setAppendBusy(false)
    }
  }

  return (
    <div className="ma-page">
      <div className="ma-page-header">
        <h1 className="ma-page-title">我的书架</h1>
        {isDesktop && (
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="cv-btn"
              disabled={loadingDemo}
              onClick={() => void handleOpenDemo()}
            >
              导入演示文本
            </button>
            <button
              type="button"
              className="cv-btn cv-btn-primary"
              onClick={() => navigateReader('/import')}
            >
              + 导入文本
            </button>
          </div>
        )}
      </div>

      {books.length === 0 ? (
        <div className="cv-card ma-empty-card">
          <h2 style={{ marginTop: 0 }}>书架还没有书</h2>
          <p className="ma-muted">
            你可以先打开内置的公版英汉对照演示文本体验阅读与划词；或者在电脑端导入 TXT / PDF / EPUB。
          </p>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="cv-btn cv-btn-primary"
              disabled={loadingDemo}
              onClick={() => void handleOpenDemo()}
            >
              {loadingDemo ? '准备中...' : '打开演示文本'}
            </button>
            {isDesktop && (
              <button
                type="button"
                className="cv-btn"
                onClick={() => navigateReader('/import')}
              >
                导入文本
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="ma-book-grid">
          {books.map((item) => {
            const occs = selectOccurrencesByBook(entries, item.id, {
              app: 'multialign',
              activeWordbookIds
            })
            const uniqueEntryCount = new Set(occs.map((r) => r.entryId)).size
            const prog = progressMap[item.id]

            return (
              <div key={item.id} className="cv-card ma-book-card">
                <div className="ma-book-card-head">
                  <div>
                    <h3 className="ma-book-title">{item.title}</h3>
                    <div className="ma-book-versions">
                      {item.versions.map((v) => (
                        <span key={v.id} className="ma-tag">
                          {v.lang} · {v.label}
                          {v.id === item.defaultRefVersionId ? '（默认对照）' : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="ma-book-meta ma-muted">
                  <span>生词：{uniqueEntryCount} 个</span>
                  <span>{prog ? '已有阅读进度' : '尚未开始阅读'}</span>
                </div>

                <div className="ma-book-actions">
                  <button
                    type="button"
                    className="cv-btn cv-btn-primary"
                    onClick={() => navigateReader(`/books/${encodeURIComponent(item.id)}`)}
                  >
                    {prog ? '继续阅读' : '开始阅读'}
                  </button>
                  <button
                    type="button"
                    className="cv-btn"
                    onClick={() => void openManage(item)}
                  >
                    管理
                  </button>
                  {isDesktop && (
                    <button
                      type="button"
                      className="cv-btn"
                      onClick={() =>
                        navigateReader(`/books/${encodeURIComponent(item.id)}/review`)
                      }
                    >
                      编辑对齐
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {manageBook && (
        <div className="cv-modal-backdrop" onClick={() => setManageBook(null)}>
          <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>管理《{manageBook.title}》</h3>
              <button type="button" className="cv-btn cv-btn-sm" onClick={() => setManageBook(null)}>
                关闭
              </button>
            </div>

            <div style={{ display: 'grid', gap: '14px', marginTop: '14px' }}>
              <div>
                <div className="ma-field-label">书名</div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    className="cv-input"
                    value={renameTitle}
                    onInput={(e) => setRenameTitle((e.target as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    className="cv-btn"
                    onClick={async () => {
                      await renameBookLocal(manageBook.id, renameTitle)
                      const refreshed = await getBook(manageBook.id)
                      if (refreshed) setManageBook(refreshed)
                      showToast('书名及关联出处已更新')
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>

              <div>
                <div className="ma-field-label">默认对照版本（用于生词译文与折叠首项）</div>
                <select
                  className="cv-input"
                  value={manageBook.defaultRefVersionId}
                  onChange={async (e) => {
                    const nextId = (e.target as HTMLSelectElement).value
                    await updateDefaultRefVersionLocal(manageBook.id, nextId)
                    const refreshed = await getBook(manageBook.id)
                    if (refreshed) setManageBook(refreshed)
                    showToast('默认对照版本已更新')
                  }}
                >
                  {manageBook.versions.map((v, idx) => (
                    <option key={v.id} value={v.id}>
                      版本 {idx + 1}：{v.label}（{v.lang}）
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="ma-field-label">版本管理</div>
                <div style={{ display: 'grid', gap: '8px' }}>
                  {manageBook.versions.map((v, idx) => (
                    <div key={v.id} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <span className="ma-muted" style={{ fontSize: '12px', minWidth: '52px' }}>
                        版本 {idx + 1}
                      </span>
                      <input
                        className="cv-input"
                        value={verLabels[v.id] ?? v.label}
                        onInput={(e) =>
                          setVerLabels({
                            ...verLabels,
                            [v.id]: (e.target as HTMLInputElement).value
                          })
                        }
                      />
                      <button
                        type="button"
                        className="cv-btn cv-btn-sm"
                        onClick={async () => {
                          await renameVersionLocal(manageBook.id, v.id, verLabels[v.id] ?? v.label)
                          const refreshed = await getBook(manageBook.id)
                          if (refreshed) setManageBook(refreshed)
                          showToast('版本名已更新')
                        }}
                      >
                        改名
                      </button>
                      {isDesktop && (
                        <button
                          type="button"
                          className="cv-btn cv-btn-sm"
                          disabled={manageBook.versions.length <= 2}
                          title={manageBook.versions.length <= 2 ? '至少保留 2 个版本' : '删除此版本'}
                          onClick={() => void handleDeleteVersionClick(manageBook, v)}
                        >
                          删除
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {isDesktop && (
                  <button
                    type="button"
                    className="cv-btn cv-btn-sm"
                    style={{ marginTop: '10px' }}
                    onClick={() => {
                      setAppendTargetBook(manageBook)
                      setAppendLabel('')
                      setAppendLang('')
                      setAppendCustomLang('')
                      setAppendSourceType('paste')
                      setAppendSourceName('粘贴文本')
                      setAppendPaste('')
                      setAppendParas([])
                    }}
                  >
                    + 追加新版本
                  </button>
                )}
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: '12px', display: 'flex', justifyContent: 'space-between' }}>
                {isDesktop && (
                  <button
                    type="button"
                    className="cv-btn"
                    onClick={() => {
                      const id = manageBook.id
                      setManageBook(null)
                      navigateReader(`/books/${encodeURIComponent(id)}/review`)
                    }}
                  >
                    打开对齐审阅
                  </button>
                )}
                <button
                  type="button"
                  className="cv-btn cv-btn-danger"
                  onClick={() => void handleDeleteBook(manageBook)}
                >
                  删除整本书
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteVerConfirm && (
        <div className="cv-modal-backdrop" onClick={() => setDeleteVerConfirm(null)}>
          <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>确认删除版本「{deleteVerConfirm.version.label}」？</h3>
            <p>
              该版本删除后无法恢复（剩余版本 ID 保持不变）。受影响的生词出处统计：
            </p>
            <ul>
              <li>将失效原文定位的出处数：<strong>{deleteVerConfirm.invalidatedCount}</strong> 条</li>
              <li>将移除该版本对应对照句的出处数：<strong>{deleteVerConfirm.removedRefCount}</strong> 条</li>
            </ul>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="cv-btn" onClick={() => setDeleteVerConfirm(null)}>
                取消
              </button>
              <button
                type="button"
                className="cv-btn cv-btn-danger"
                onClick={() => void confirmDeleteVersion()}
              >
                确认删除版本
              </button>
            </div>
          </div>
        </div>
      )}

      {appendTargetBook && (
        <div className="cv-modal-backdrop" onClick={() => setAppendTargetBook(null)}>
          <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>为《{appendTargetBook.title}》追加版本</h3>
            <div style={{ display: 'grid', gap: '10px' }}>
              <div>
                <div className="ma-field-label">上传文件（.txt / .pdf / .epub）或下方粘贴</div>
                <input
                  type="file"
                  accept=".txt,.pdf,.epub"
                  onChange={(e) => {
                    const f = (e.target as HTMLInputElement).files?.[0]
                    if (f) void handleAppendFile(f)
                  }}
                />
              </div>
              {appendSourceType === 'paste' && (
                <textarea
                  className="cv-input"
                  rows={5}
                  placeholder="粘贴该版本文本..."
                  value={appendPaste}
                  onInput={(e) => {
                    const v = (e.target as HTMLTextAreaElement).value
                    setAppendPaste(v)
                    const detected = detectLanguage(v)
                    if (detected && !appendLang) setAppendLang(detected)
                  }}
                />
              )}
              <input
                className="cv-input"
                placeholder="版本名称"
                value={appendLabel}
                onInput={(e) => setAppendLabel((e.target as HTMLInputElement).value)}
              />
              <select
                className="cv-input"
                value={appendLang}
                onChange={(e) => setAppendLang((e.target as HTMLSelectElement).value)}
              >
                <option value="">请选择语言（中文需手动选简/繁）</option>
                {COMMON_LANG_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.label}
                  </option>
                ))}
                <option value="__custom__">手填其他 BCP-47 代码...</option>
              </select>
              {appendLang === '__custom__' && (
                <input
                  className="cv-input"
                  placeholder="例如 pt-BR"
                  value={appendCustomLang}
                  onInput={(e) => setAppendCustomLang((e.target as HTMLInputElement).value)}
                />
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' }}>
              <button type="button" className="cv-btn" onClick={() => setAppendTargetBook(null)}>
                取消
              </button>
              <button
                type="button"
                className="cv-btn cv-btn-primary"
                disabled={appendBusy}
                onClick={() => void handleConfirmAppend()}
              >
                {appendBusy ? '对齐并追加中...' : '开始追加'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
