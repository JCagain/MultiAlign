import { TOMBSTONE_TTL_MS, type SettingsExtensionMerger, type SyncedSettings } from 'context-vocab/core'
import type { Book, BookIndexItem, BookPrefs, ReadingProgress } from './types'

export function toBookIndexItem(book: Book): BookIndexItem {
  return {
    id: book.id,
    title: book.title,
    versions: book.versions,
    defaultRefVersionId: book.defaultRefVersionId,
    updatedAt: book.updatedAt
  }
}

export function isBookTombstoneActive(
  item: BookIndexItem | undefined,
  bookUpdatedAt = 0
): boolean {
  if (!item || !item.deleted) return false
  const delAt = item.deletedAt ?? item.updatedAt
  return delAt > bookUpdatedAt
}

export function mergeBook(
  local: Book | undefined,
  remote: Book | undefined,
  indexItem?: BookIndexItem
): Book | undefined {
  const candidates: Book[] = []
  if (local) candidates.push(local)
  if (remote) candidates.push(remote)
  if (candidates.length === 0) return undefined

  candidates.sort((a, b) => b.updatedAt - a.updatedAt)
  const winner = candidates[0]

  if (isBookTombstoneActive(indexItem, winner.updatedAt)) {
    return undefined
  }
  return winner
}

export function mergeBookIndex(
  localItems: BookIndexItem[],
  remoteItems: BookIndexItem[],
  now = Date.now()
): BookIndexItem[] {
  const map = new Map<string, BookIndexItem>()

  const consider = (item: BookIndexItem) => {
    const existing = map.get(item.id)
    if (!existing) {
      map.set(item.id, item)
      return
    }
    const existingTs = existing.deleted
      ? Math.max(existing.updatedAt, existing.deletedAt ?? 0)
      : existing.updatedAt
    const itemTs = item.deleted
      ? Math.max(item.updatedAt, item.deletedAt ?? 0)
      : item.updatedAt

    if (itemTs > existingTs) {
      map.set(item.id, item)
    } else if (itemTs === existingTs && item.deleted && !existing.deleted) {
      map.set(item.id, item)
    }
  }

  for (const it of localItems) consider(it)
  for (const it of remoteItems) consider(it)

  const out: BookIndexItem[] = []
  for (const item of map.values()) {
    if (item.deleted) {
      const delAt = item.deletedAt ?? item.updatedAt
      if (now - delAt > TOMBSTONE_TTL_MS) {
        continue
      }
    }
    out.push(item)
  }
  return out
}

export function mergeReadingProgress(
  localItems: ReadingProgress[],
  remoteItems: ReadingProgress[]
): ReadingProgress[] {
  const map = new Map<string, ReadingProgress>()
  for (const item of [...localItems, ...remoteItems]) {
    const existing = map.get(item.bookId)
    if (!existing || item.updatedAt > existing.updatedAt) {
      map.set(item.bookId, item)
    }
  }
  return [...map.values()]
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
}

/**
 * Spec 4.3: Per-book LWW merger for `SyncedSettings.bookPrefs` registered via `registerSettingsMerger`.
 */
export const mergeReaderSettings: SettingsExtensionMerger = (
  local: SyncedSettings,
  remote: SyncedSettings,
  baseMerged: SyncedSettings
): SyncedSettings => {
  const localPrefs = isPlainRecord(local.bookPrefs)
    ? (local.bookPrefs as Record<string, BookPrefs>)
    : {}
  const remotePrefs = isPlainRecord(remote.bookPrefs)
    ? (remote.bookPrefs as Record<string, BookPrefs>)
    : {}

  const allBookIds = new Set([
    ...Object.keys(localPrefs),
    ...Object.keys(remotePrefs)
  ])

  if (allBookIds.size === 0) {
    return baseMerged
  }

  const mergedBookPrefs: Record<string, BookPrefs> = {}
  for (const bookId of allBookIds) {
    const l = localPrefs[bookId]
    const r = remotePrefs[bookId]
    if (l && !r) {
      mergedBookPrefs[bookId] = l
    } else if (r && !l) {
      mergedBookPrefs[bookId] = r
    } else if (l && r) {
      mergedBookPrefs[bookId] = (r.updatedAt ?? 0) > (l.updatedAt ?? 0) ? r : l
    }
  }

  return {
    ...baseMerged,
    bookPrefs: mergedBookPrefs
  }
}
