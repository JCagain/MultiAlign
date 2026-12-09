import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { configureDatabase, getDB, registerStorageExtension } from 'context-vocab'
import { loadDemoBook } from '../samples/demo-book'
import { extractPastedText, extractTxt } from '../src/extract/txt'
import { getBook, multialignStorageExt } from '../src/vocab-integration/storage-ext'

describe('extractors & demo-book', () => {
  it('extractTxt strips UTF-8 BOM and falls back to GBK when UTF-8 decoding fails', () => {
    const utf8WithBom = new Uint8Array([
      0xef, 0xbb, 0xbf,
      ...Buffer.from('First paragraph.\n\nSecond paragraph.', 'utf8')
    ])
    expect(extractTxt(utf8WithBom.buffer)).toEqual([
      'First paragraph.',
      'Second paragraph.'
    ])

    // GBK bytes for "你好世界\n\n第二段" (invalid UTF-8 so fatal:true throws and falls back to GBK)
    const gbkBytes = new Uint8Array([
      0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7,
      0x0a, 0x0a,
      0xb5, 0xda, 0xb6, 0xfe, 0xb6, 0xce
    ])
    expect(extractTxt(gbkBytes.buffer)).toEqual(['你好世界', '第二段'])
  })

  it('extractPastedText splits paragraphs accurately', () => {
    expect(extractPastedText('\uFEFFPara 1.\n\nPara 2.')).toEqual([
      'Para 1.',
      'Para 2.'
    ])
  })

  describe('loadDemoBook against fake-indexeddb', () => {
    beforeEach(() => {
      configureDatabase({ name: `test-demo-book-${Math.random()}` })
      registerStorageExtension(multialignStorageExt)
    })

    it('aligns and persists the 2-chapter English + Chinese Alice demo book', async () => {
      const book = await loadDemoBook()
      expect(book.versions).toHaveLength(2)
      expect(book.versions[0].lang).toBe('en')
      expect(book.versions[1].lang).toBe('zh-Hans')
      expect(book.defaultRefVersionId).toBe(book.versions[1].id)
      expect(book.chapters.length).toBe(2)
      expect(book.segments.length).toBeGreaterThanOrEqual(6)

      const loaded = await getBook(book.id)
      expect(loaded?.id).toBe(book.id)
      const db = (await getDB()) as any
      const idxItem = await db.get('bookIndex', book.id)
      expect(idxItem?.title).toBe(book.title)
    })
  })
})
