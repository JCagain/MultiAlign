import type { Version } from './types'

/**
 * Spec 6.8: Warn whenever any pair of versions has paragraph count difference
 * `|a - b| / max(a, b) > 0.3`.
 */
export function checkParagraphCountDiffs(
  versions: Pick<Version, 'label'>[],
  versionParas: string[][]
): string[] {
  const warnings: string[] = []
  for (let i = 0; i < versions.length; i++) {
    for (let j = i + 1; j < versions.length; j++) {
      const a = versionParas[i]?.length ?? 0
      const b = versionParas[j]?.length ?? 0
      const max = Math.max(a, b)
      if (max === 0) continue
      const diffRatio = Math.abs(a - b) / max
      if (diffRatio > 0.3) {
        warnings.push(
          `版本 ${i + 1}「${versions[i].label}」（${a} 段）与版本 ${j + 1}「${versions[j].label}」（${b} 段）段落数差异超过 30%`
        )
      }
    }
  }
  return warnings
}
