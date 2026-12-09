import type { VNode } from 'preact'
import { useRef, useState } from 'preact/hooks'
import { showToast } from 'context-vocab'
import { COMMON_LANG_OPTIONS, detectLanguage, isValidLangCode } from '../core/lang-detect'
import { isEnLang, type TitleAnchor, type TitleExamples, type Version } from '../core/types'
import { extractEpub } from '../extract/epub'
import { extractPdf } from '../extract/pdf'
import { extractPastedText, extractTxt } from '../extract/txt'
import { saveBook } from '../vocab-integration/storage-ext'
import type { AlignWorkerRequest, AlignWorkerResponse } from '../workers/align.worker'
import { navigateReader } from './router'

interface DraftVersionItem {
  id: string
  sourceName: string
  sourceType: Version['sourceType']
  label: string
  lang: string
  customLang: string
  paragraphs: string[]
  tocAnchors?: TitleAnchor[]
  example1: string
  example2: string
  example3: string
  error?: string
  extracting?: boolean
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name
}

export function ImportPage({ isDesktop }: { isDesktop: boolean }): VNode {
  if (!isDesktop) {
    return (
      <div className="ma-page">
        <div className="cv-card ma-empty-card">
          <h2>请在电脑上操作</h2>
          <p className="ma-muted">文本导入与对齐需要在视口宽 ≥ 1024px 的电脑端进行。</p>
          <button type="button" className="cv-btn" onClick={() => navigateReader('/books')}>
            返回书架
          </button>
        </div>
      </div>
    )
  }

  const [items, setItems] = useState<DraftVersionItem[]>([])
  const [bookTitle, setBookTitle] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [pasteLabel, setPasteLabel] = useState('粘贴文本')
  const [dragIndex, setDragIndex] = useState<number | null>(null)

  const [aligning, setAligning] = useState(false)
  const [progressStage, setProgressStage] = useState('')
  const [progressPercent, setProgressPercent] = useState(0)
  const [pendingWarnings, setPendingWarnings] = useState<string[] | null>(null)
  const [workerError, setWorkerError] = useState<string | null>(null)
  const workerRef = useRef<Worker | null>(null)

  async function addFiles(fileList: FileList | File[]) {
    for (const file of Array.from(fileList)) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
      if (!['txt', 'pdf', 'epub'].includes(ext)) {
        showToast(`不支持的文件「${file.name}」，请上传 .txt / .pdf / .epub`)
        continue
      }

      const id = crypto.randomUUID()
      const draft: DraftVersionItem = {
        id,
        sourceName: file.name,
        sourceType: ext as Version['sourceType'],
        label: stripExt(file.name),
        lang: '',
        customLang: '',
        paragraphs: [],
        example1: '',
        example2: '',
        example3: '',
        extracting: true
      }

      setItems((prev) => {
        if (prev.length === 0 && !bookTitle) {
          setBookTitle(stripExt(file.name))
        }
        return [...prev, draft]
      })

      try {
        const buffer = await file.arrayBuffer()
        let paras: string[] = []
        let tocAnchors: TitleAnchor[] | undefined

        if (ext === 'txt') {
          paras = extractTxt(buffer)
        } else if (ext === 'pdf') {
          paras = await extractPdf(buffer)
        } else {
          const res = await extractEpub(buffer)
          paras = res.paragraphs
          tocAnchors = res.tocAnchors
        }

        const detected = detectLanguage(paras.slice(0, 30).join('\n'))
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  extracting: false,
                  paragraphs: paras,
                  tocAnchors,
                  lang: detected,
                  error: paras.length === 0 ? '未提取到文字' : undefined
                }
              : it
          )
        )
      } catch (err) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  extracting: false,
                  error: err instanceof Error ? err.message : '文件读取失败'
                }
              : it
          )
        )
      }
    }
  }

  function addPastedVersion() {
    const paras = extractPastedText(pasteText)
    const id = crypto.randomUUID()
    const detected = detectLanguage(paras.slice(0, 30).join('\n'))
    const label = pasteLabel.trim() || '粘贴文本'
    setItems((prev) => {
      if (prev.length === 0 && !bookTitle) setBookTitle(label)
      return [
        ...prev,
        {
          id,
          sourceName: '粘贴文本',
          sourceType: 'paste',
          label,
          lang: detected,
          customLang: '',
          paragraphs: paras,
          example1: '',
          example2: '',
          example3: '',
          error: paras.length === 0 ? '未提取到文字' : undefined
        }
      ]
    })
    setPasteText('')
    setPasteOpen(false)
  }

  function moveItem(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return
    setItems((prev) => {
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  function resolvedLang(it: DraftVersionItem): string {
    return (it.lang === '__custom__' ? it.customLang : it.lang).trim()
  }

  const anyExtracting = items.some((i) => i.extracting)
  const anyErrorOrEmpty = items.some((i) => i.error || i.paragraphs.length === 0)
  const anyInvalidLang = items.some((i) => !isValidLangCode(resolvedLang(i)))
  const hasEnglish = items.some((i) => isEnLang(resolvedLang(i)))

  const disableReason =
    items.length < 2
      ? '请至少添加 2 个版本'
      : anyExtracting
        ? '正在提取文本...'
        : anyErrorOrEmpty
          ? '存在提取失败或无文字的版本'
          : anyInvalidLang
            ? '请为所有版本选择或填写有效的语言代码'
            : null

  function startAlignment() {
    if (disableReason) return
    if (items.length > 4) {
      const ok = window.confirm(
        `共 ${items.length} 个版本，超过建议上限 4 个，对齐质量和阅读体验可能下降，仍要继续？`
      )
      if (!ok) return
    }

    setWorkerError(null)
    setPendingWarnings(null)
    setAligning(true)
    setProgressStage('准备对齐...')
    setProgressPercent(5)

    const worker = new Worker(
      new URL('../workers/align.worker.ts', import.meta.url),
      { type: 'module' }
    )
    workerRef.current = worker

    worker.onmessage = async (e: MessageEvent<AlignWorkerResponse>) => {
      const msg = e.data
      if (msg.type === 'progress') {
        setProgressStage(msg.stage)
        setProgressPercent(msg.percent)
      } else if (msg.type === 'warnings-confirm') {
        setPendingWarnings(msg.warnings)
      } else if (msg.type === 'done') {
        worker.terminate()
        workerRef.current = null
        await saveBook(msg.book)
        setAligning(false)
        showToast('对齐完成，请审阅细节')
        navigateReader(`/books/${encodeURIComponent(msg.book.id)}/review`)
      } else if (msg.type === 'error') {
        worker.terminate()
        workerRef.current = null
        setAligning(false)
        setWorkerError(msg.message)
      }
    }

    worker.onerror = (err) => {
      worker.terminate()
      workerRef.current = null
      setAligning(false)
      setWorkerError(err.message || 'Worker 运行失败')
    }

    const reqItems = items.map((it) => {
      const examples: TitleExamples = {}
      if (it.example1.trim()) examples[1] = [it.example1.trim()]
      if (it.example2.trim()) examples[2] = [it.example2.trim()]
      if (it.example3.trim()) examples[3] = [it.example3.trim()]
      return {
        version: {
          id: it.id,
          lang: resolvedLang(it),
          label: it.label.trim() || it.sourceName,
          sourceName: it.sourceName,
          sourceType: it.sourceType
        } satisfies Version,
        paragraphs: it.paragraphs,
        tocAnchors: it.tocAnchors,
        examples
      }
    })

    const req: AlignWorkerRequest = {
      type: 'start',
      bookId: crypto.randomUUID(),
      title: bookTitle.trim() || reqItems[0].version.label,
      items: reqItems
    }
    worker.postMessage(req)
  }

  function handleConfirmWarnings(cont: boolean) {
    setPendingWarnings(null)
    if (!workerRef.current) return
    if (cont) {
      workerRef.current.postMessage({ type: 'confirm-continue' } satisfies AlignWorkerRequest)
    } else {
      workerRef.current.postMessage({ type: 'cancel' } satisfies AlignWorkerRequest)
      workerRef.current.terminate()
      workerRef.current = null
      setAligning(false)
    }
  }

  return (
    <div className="ma-page">
      <div className="ma-page-header">
        <h1 className="ma-page-title">导入多版本文本</h1>
        <button type="button" className="cv-btn" onClick={() => navigateReader('/books')}>
          返回书架
        </button>
      </div>

      <div className="cv-card" style={{ display: 'grid', gap: '12px' }}>
        <label style={{ display: 'grid', gap: '4px' }}>
          <span className="ma-field-label">书名（默认取版本 1 名称）</span>
          <input
            className="cv-input"
            placeholder="输入书名..."
            value={bookTitle}
            onInput={(e) => setBookTitle((e.target as HTMLInputElement).value)}
          />
        </label>

        <div
          className="ma-dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            if (e.dataTransfer?.files) void addFiles(e.dataTransfer.files)
          }}
        >
          <div>拖放 `.txt` / `.pdf` / `.epub` 文件到这里，或选择操作：</div>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', marginTop: '10px' }}>
            <label className="cv-btn cv-btn-primary" style={{ cursor: 'pointer' }}>
              选择文件
              <input
                type="file"
                multiple
                accept=".txt,.pdf,.epub"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const files = (e.target as HTMLInputElement).files
                  if (files) void addFiles(files)
                }}
              />
            </label>
            <button type="button" className="cv-btn" onClick={() => setPasteOpen((v) => !v)}>
              + 粘贴文本
            </button>
          </div>
          <div className="ma-muted" style={{ fontSize: '12px', marginTop: '8px' }}>
            提示：建议把原文放在第一位（作为对齐基准）；可拖动调整版本顺序。
          </div>
        </div>

        {pasteOpen && (
          <div className="cv-card" style={{ background: 'var(--surface-subtle)', display: 'grid', gap: '8px' }}>
            <input
              className="cv-input"
              placeholder="版本名称（如：English Original）"
              value={pasteLabel}
              onInput={(e) => setPasteLabel((e.target as HTMLInputElement).value)}
            />
            <textarea
              className="cv-input"
              rows={6}
              placeholder="在此粘贴正文..."
              value={pasteText}
              onInput={(e) => setPasteText((e.target as HTMLTextAreaElement).value)}
            />
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button type="button" className="cv-btn cv-btn-sm" onClick={() => setPasteOpen(false)}>
                取消
              </button>
              <button type="button" className="cv-btn cv-btn-sm cv-btn-primary" onClick={addPastedVersion}>
                添加粘贴版本
              </button>
            </div>
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div style={{ display: 'grid', gap: '12px', marginTop: '14px' }}>
          {items.map((it, idx) => {
            const hasToc = Boolean(it.tocAnchors && it.tocAnchors.length >= 2)
            return (
              <div
                key={it.id}
                className={`cv-card ${it.error ? 'ma-card-error' : ''}`}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null) moveItem(dragIndex, idx)
                  setDragIndex(null)
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <div>
                    <strong>
                      版本 {idx + 1}
                      {idx === 0 ? '（基准版本）' : ''}
                    </strong>{' '}
                    <span className="ma-muted">· {it.sourceName}</span>
                    {it.extracting && <span className="ma-tag">提取中...</span>}
                    {!it.extracting && !it.error && (
                      <span className="ma-tag">{it.paragraphs.length} 段</span>
                    )}
                    {hasToc && <span className="ma-tag">含 EPUB 目录</span>}
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, idx - 1)}
                    >
                      上移
                    </button>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm"
                      disabled={idx === items.length - 1}
                      onClick={() => moveItem(idx, idx + 1)}
                    >
                      下移
                    </button>
                    <button
                      type="button"
                      className="cv-btn cv-btn-sm cv-btn-danger"
                      onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                    >
                      移除
                    </button>
                  </div>
                </div>

                {it.error && <div className="ma-error-text">{it.error}</div>}

                <div className="ma-import-fields">
                  <label>
                    <span className="ma-field-label">版本名称</span>
                    <input
                      className="cv-input"
                      value={it.label}
                      onInput={(e) =>
                        setItems((prev) =>
                          prev.map((x) =>
                            x.id === it.id
                              ? { ...x, label: (e.target as HTMLInputElement).value }
                              : x
                          )
                        )
                      }
                    />
                  </label>
                  <label>
                    <span className="ma-field-label">语言</span>
                    <select
                      className="cv-input"
                      value={it.lang}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((x) =>
                            x.id === it.id
                              ? { ...x, lang: (e.target as HTMLSelectElement).value }
                              : x
                          )
                        )
                      }
                    >
                      <option value="">请选择语言（中文需手动选简/繁）</option>
                      {COMMON_LANG_OPTIONS.map((o) => (
                        <option key={o.code} value={o.code}>
                          {o.label}
                        </option>
                      ))}
                      <option value="__custom__">手填 BCP-47 代码...</option>
                    </select>
                  </label>
                  {it.lang === '__custom__' && (
                    <label>
                      <span className="ma-field-label">自定义语言代码</span>
                      <input
                        className="cv-input"
                        placeholder="如 pt-BR"
                        value={it.customLang}
                        onInput={(e) =>
                          setItems((prev) =>
                            prev.map((x) =>
                              x.id === it.id
                                ? { ...x, customLang: (e.target as HTMLInputElement).value }
                                : x
                            )
                          )
                        }
                      />
                    </label>
                  )}
                </div>

                <div className="ma-title-examples">
                  <span className="ma-muted" style={{ fontSize: '12px' }}>
                    {hasToc ? '已自带 EPUB 目录，无需标题示例' : '可选章节标题示例（留空使用内置规则）：'}
                  </span>
                  <div className="ma-import-fields">
                    <input
                      className="cv-input"
                      disabled={hasToc}
                      placeholder="一级标题示例（如 第1章）"
                      value={it.example1}
                      onInput={(e) =>
                        setItems((prev) =>
                          prev.map((x) =>
                            x.id === it.id
                              ? { ...x, example1: (e.target as HTMLInputElement).value }
                              : x
                          )
                        )
                      }
                    />
                    <input
                      className="cv-input"
                      disabled={hasToc}
                      placeholder="二级标题示例（如 第1节）"
                      value={it.example2}
                      onInput={(e) =>
                        setItems((prev) =>
                          prev.map((x) =>
                            x.id === it.id
                              ? { ...x, example2: (e.target as HTMLInputElement).value }
                              : x
                          )
                        )
                      }
                    />
                    <input
                      className="cv-input"
                      disabled={hasToc}
                      placeholder="三级标题示例（如 第1小节）"
                      value={it.example3}
                      onInput={(e) =>
                        setItems((prev) =>
                          prev.map((x) =>
                            x.id === it.id
                              ? { ...x, example3: (e.target as HTMLInputElement).value }
                              : x
                          )
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {items.length >= 2 && !anyInvalidLang && !hasEnglish && (
        <div className="ma-warning-banner" style={{ marginTop: '14px' }}>
          本书没有英文版本，第一版暂不支持划词查词（仍可正常对齐与阅读）。
        </div>
      )}

      {workerError && (
        <div className="ma-error-banner" style={{ marginTop: '14px' }}>
          对齐出错：{workerError}
        </div>
      )}

      {aligning && (
        <div className="cv-card" style={{ marginTop: '14px' }}>
          <div style={{ marginBottom: '6px' }}>
            {progressStage} ({progressPercent}%)
          </div>
          <progress value={progressPercent} max={100} style={{ width: '100%' }} />
        </div>
      )}

      {pendingWarnings && (
        <div className="cv-modal-backdrop">
          <div className="cv-modal">
            <h3 style={{ marginTop: 0 }}>检测到版本段落数差异较大</h3>
            <ul>
              {pendingWarnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="cv-btn"
                onClick={() => handleConfirmWarnings(false)}
              >
                返回修改
              </button>
              <button
                type="button"
                className="cv-btn cv-btn-primary"
                onClick={() => handleConfirmWarnings(true)}
              >
                仍然继续
              </button>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '16px' }}>
        <button
          type="button"
          className="cv-btn cv-btn-primary"
          disabled={Boolean(disableReason) || aligning}
          onClick={startAlignment}
        >
          {aligning ? '正在对齐...' : '开始对齐'}
        </button>
        {disableReason && <span className="ma-muted">{disableReason}</span>}
      </div>
    </div>
  )
}
