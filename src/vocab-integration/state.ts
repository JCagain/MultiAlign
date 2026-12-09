import { signal } from '@preact/signals'
import { applyAppearanceVars, settingsSignal } from 'context-vocab'
import type { BookIndexItem, ReadingProgress } from '../core/types'
import { getExtDB } from './storage-ext'

export const bookIndexSignal = signal<BookIndexItem[]>([])
export const progressMapSignal = signal<Record<string, ReadingProgress>>({})
export const highlightedSegmentIdSignal = signal<string | null>(null)

export async function refreshReaderState(): Promise<void> {
  const db = await getExtDB()
  const [indexList, progressList] = await Promise.all([
    db.getAll('bookIndex') as Promise<BookIndexItem[]>,
    db.getAll('progress') as Promise<ReadingProgress[]>
  ])

  bookIndexSignal.value = indexList
  const progMap: Record<string, ReadingProgress> = {}
  for (const p of progressList) {
    progMap[p.bookId] = p
  }
  progressMapSignal.value = progMap

  applyAppearanceVars(settingsSignal.value)
}
