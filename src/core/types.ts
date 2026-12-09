export interface Version {
  id: string
  lang: string
  label: string
  sourceName: string
  sourceType: 'txt' | 'paste' | 'pdf' | 'epub'
}

export interface Paragraph {
  text: string
  sents: [number, number][]
}

export interface Cell {
  paras: Paragraph[]
}

export type SentGroup = number[][]

export interface Segment {
  id: string
  cells: Cell[]
  sentGroups: SentGroup[]
  score?: number
}

export interface Chapter {
  id: string
  title: string
  level: 1 | 2 | 3
  segmentId: string
}

export interface Book {
  id: string
  title: string
  versions: Version[]
  defaultRefVersionId: string
  segments: Segment[]
  chapters: Chapter[]
  warnings: string[]
  createdAt: number
  updatedAt: number
}

export interface BookIndexItem {
  id: string
  title: string
  versions: Version[]
  defaultRefVersionId: string
  updatedAt: number
  deleted?: boolean
  deletedAt?: number
}

export interface RefSentence {
  text: string
  sentIdx: number[]
  manual: boolean
}

export interface BookOccurrencePayload {
  bookId: string
  segmentId: string | null
  versionId: string
  sentIndex?: number | null
  refs: Record<string, RefSentence>
  [key: string]: unknown
}

export interface BookPrefs {
  visibility: Record<string, 'show' | 'hide' | 'tap'>
  colors: Record<string, { fg: string; bg: string }>
  updatedAt: number
}

export interface ReadingProgress {
  bookId: string
  segmentId: string
  updatedAt: number
}

export interface TitleAnchor {
  paraIndex: number
  level: 1 | 2 | 3
  title: string
}

export type TitleExamples = Partial<Record<1 | 2 | 3, string[]>>

export function isEnLang(lang: string): boolean {
  return /^en(?:-[A-Za-z0-9]{2,8})?$/i.test(lang.trim())
}

export function isCjkLang(lang: string): boolean {
  return /^(zh|yue|ja|ko)(?:-|$)/i.test(lang.trim())
}

export function resolveEffectiveRefVersionId(
  book: Pick<Book, 'versions' | 'defaultRefVersionId'>,
  sourceVersionId: string
): string | null {
  if (
    sourceVersionId !== book.defaultRefVersionId &&
    book.versions.some((v) => v.id === book.defaultRefVersionId)
  ) {
    return book.defaultRefVersionId
  }
  return book.versions.find((v) => v.id !== sourceVersionId)?.id ?? null
}
