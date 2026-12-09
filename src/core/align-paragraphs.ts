import { splitSentences } from './sentences'
import type {
  Cell,
  Chapter,
  Paragraph,
  Segment,
  TitleAnchor,
  Version
} from './types'
import { alignSegmentSentences } from './align-sentences'

export const MATCH_BASE = 0.35
export const GAP = 0
export const BANDED_THRESHOLD = 500

export interface ParaFeatures {
  len: number
  numbers: Set<string>
  punct: number
}

export function extractFeatures(text: string): ParaFeatures {
  const nonWs = text.replace(/\s+/g, '')
  const nums = text.match(/\d+(?:[.,]\d+)*/g) ?? []
  const punctMatches = text.match(/\p{P}/gu) ?? []
  return {
    len: nonWs.length,
    numbers: new Set(nums),
    punct: punctMatches.length
  }
}

export function mergeFeatures(a: ParaFeatures, b: ParaFeatures): ParaFeatures {
  const numbers = new Set(a.numbers)
  for (const n of b.numbers) numbers.add(n)
  return {
    len: a.len + b.len,
    numbers,
    punct: a.punct + b.punct
  }
}

export function computeTotals(features: ParaFeatures[]): {
  totalLen: number
  totalPunct: number
} {
  let totalLen = 0
  let totalPunct = 0
  for (const f of features) {
    totalLen += f.len
    totalPunct += f.punct
  }
  return { totalLen, totalPunct }
}

function clamp01(v: number): number {
  if (v < 0) return 0
  if (v > 1) return 1
  return v
}

export function computeFeatureSimilarity(
  a: ParaFeatures,
  b: ParaFeatures,
  totalLenA: number,
  totalLenB: number,
  totalPunctA: number,
  totalPunctB: number
): number {
  const normLenA = totalLenA > 0 ? (a.len * totalLenB) / totalLenA : 0
  const maxLen = Math.max(normLenA, b.len)
  const lenRatio = maxLen > 0 ? Math.min(normLenA, b.len) / maxLen : 0

  let numOverlap = 0
  if (a.numbers.size > 0 || b.numbers.size > 0) {
    let inter = 0
    for (const n of a.numbers) {
      if (b.numbers.has(n)) inter++
    }
    const union = a.numbers.size + b.numbers.size - inter
    numOverlap = union > 0 ? inter / union : 0
  }

  const normPunctA = totalPunctA > 0 ? (a.punct * totalPunctB) / totalPunctA : 0
  const rateA = a.len > 0 ? normPunctA / a.len : 0
  const rateB = b.len > 0 ? b.punct / b.len : 0
  const punctDiff = clamp01(Math.abs(rateA - rateB))

  return 0.6 * lenRatio + 0.3 * numOverlap + 0.1 * (1 - punctDiff)
}

export interface AlignedPair {
  aIndices: number[]
  bIndices: number[]
  score?: number
}

// Op codes stored in Int8Array
const OP_1_1 = 1
const OP_2_1 = 2
const OP_1_2 = 3
const OP_1_0 = 4
const OP_0_1 = 5

const EPS = 1e-12

function computeRowBand(
  i: number,
  n: number,
  m: number
): [number, number] {
  if (n === 0 || m === 0) return [0, m]
  const jRatioMin = Math.floor(((i / n) - 0.2) * m)
  const jRatioMax = Math.ceil(((i / n) + 0.2) * m)
  const jCountMin = Math.floor(((i - 200) * m) / n)
  const jCountMax = Math.ceil(((i + 200) * m) / n)
  const jMin = Math.max(0, Math.min(jRatioMin, jCountMin))
  const jMax = Math.min(m, Math.max(jRatioMax, jCountMax))
  return [jMin, jMax]
}

/**
 * Spec 6.4 two-sequence DP alignment with automatic Banded DP when max(n, m) > 500.
 */
export function alignTwoSequences(
  seqA: string[],
  seqB: string[],
  options: { disableBanding?: boolean } = {}
): AlignedPair[] {
  const n = seqA.length
  const m = seqB.length
  if (n === 0 && m === 0) return []
  if (n === 0) {
    return seqB.map((_, j) => ({ aIndices: [], bIndices: [j] }))
  }
  if (m === 0) {
    return seqA.map((_, i) => ({ aIndices: [i], bIndices: [] }))
  }

  const featA = seqA.map(extractFeatures)
  const featB = seqB.map(extractFeatures)
  const { totalLen: totalLenA, totalPunct: totalPunctA } = computeTotals(featA)
  const { totalLen: totalLenB, totalPunct: totalPunctB } = computeTotals(featB)

  const sim = (fa: ParaFeatures, fb: ParaFeatures) =>
    computeFeatureSimilarity(
      fa,
      fb,
      totalLenA,
      totalLenB,
      totalPunctA,
      totalPunctB
    )

  const useBanding = !options.disableBanding && Math.max(n, m) > BANDED_THRESHOLD

  if (!useBanding) {
    return runFullDp(n, m, featA, featB, sim)
  }
  return runBandedDp(n, m, featA, featB, sim)
}

function runFullDp(
  n: number,
  m: number,
  featA: ParaFeatures[],
  featB: ParaFeatures[],
  sim: (a: ParaFeatures, b: ParaFeatures) => number
): AlignedPair[] {
  const cols = m + 1
  const dp = new Float64Array((n + 1) * cols)
  const ops = new Int8Array((n + 1) * cols)
  dp.fill(-Infinity)
  dp[0] = 0

  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) continue
      let best = -Infinity
      let bestOp = 0

      // Tie-break priority: 1:1 > 1:2 / 2:1 > 1:0 / 0:1
      if (i >= 1 && j >= 1) {
        const s = sim(featA[i - 1], featB[j - 1])
        const cand = dp[(i - 1) * cols + (j - 1)] + (s - MATCH_BASE)
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_1_1
        }
      }
      if (i >= 1 && j >= 2) {
        const mergedB = mergeFeatures(featB[j - 2], featB[j - 1])
        const s = sim(featA[i - 1], mergedB)
        const cand = dp[(i - 1) * cols + (j - 2)] + (s - MATCH_BASE)
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_1_2
        }
      }
      if (i >= 2 && j >= 1) {
        const mergedA = mergeFeatures(featA[i - 2], featA[i - 1])
        const s = sim(mergedA, featB[j - 1])
        const cand = dp[(i - 2) * cols + (j - 1)] + (s - MATCH_BASE)
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_2_1
        }
      }
      if (i >= 1) {
        const cand = dp[(i - 1) * cols + j] + GAP
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_1_0
        }
      }
      if (j >= 1) {
        const cand = dp[i * cols + (j - 1)] + GAP
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_0_1
        }
      }

      const idx = i * cols + j
      dp[idx] = best
      ops[idx] = bestOp
    }
  }

  return backtrackPairs(
    n,
    m,
    (i, j) => ops[i * cols + j],
    featA,
    featB,
    sim
  )
}

function runBandedDp(
  n: number,
  m: number,
  featA: ParaFeatures[],
  featB: ParaFeatures[],
  sim: (a: ParaFeatures, b: ParaFeatures) => number
): AlignedPair[] {
  const jMinArr = new Int32Array(n + 1)
  const jMaxArr = new Int32Array(n + 1)
  const rowOffsets = new Int32Array(n + 1)
  let totalCells = 0

  for (let i = 0; i <= n; i++) {
    const [jMin, jMax] = computeRowBand(i, n, m)
    jMinArr[i] = jMin
    jMaxArr[i] = jMax
    rowOffsets[i] = totalCells
    totalCells += jMax - jMin + 1
  }

  const ops = new Int8Array(totalCells)
  const dpRows: Float64Array[] = new Array(3)
  dpRows[0] = new Float64Array(m + 1).fill(-Infinity)
  dpRows[1] = new Float64Array(m + 1).fill(-Infinity)
  dpRows[2] = new Float64Array(m + 1).fill(-Infinity)

  for (let i = 0; i <= n; i++) {
    const curr = dpRows[i % 3]
    curr.fill(-Infinity)
    const prev1 = i >= 1 ? dpRows[(i - 1) % 3] : null
    const prev2 = i >= 2 ? dpRows[(i - 2) % 3] : null
    const jMin = jMinArr[i]
    const jMax = jMaxArr[i]
    const rowOff = rowOffsets[i]

    for (let j = jMin; j <= jMax; j++) {
      if (i === 0 && j === 0) {
        curr[0] = 0
        continue
      }
      let best = -Infinity
      let bestOp = 0

      if (i >= 1 && j >= 1 && prev1 && prev1[j - 1] > -Infinity) {
        const s = sim(featA[i - 1], featB[j - 1])
        const cand = prev1[j - 1] + (s - MATCH_BASE)
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_1_1
        }
      }
      if (i >= 1 && j >= 2 && prev1 && prev1[j - 2] > -Infinity) {
        const mergedB = mergeFeatures(featB[j - 2], featB[j - 1])
        const s = sim(featA[i - 1], mergedB)
        const cand = prev1[j - 2] + (s - MATCH_BASE)
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_1_2
        }
      }
      if (i >= 2 && j >= 1 && prev2 && prev2[j - 1] > -Infinity) {
        const mergedA = mergeFeatures(featA[i - 2], featA[i - 1])
        const s = sim(mergedA, featB[j - 1])
        const cand = prev2[j - 1] + (s - MATCH_BASE)
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_2_1
        }
      }
      if (i >= 1 && prev1 && prev1[j] > -Infinity) {
        const cand = prev1[j] + GAP
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_1_0
        }
      }
      if (j >= 1 && curr[j - 1] > -Infinity) {
        const cand = curr[j - 1] + GAP
        if (cand > best + EPS) {
          best = cand
          bestOp = OP_0_1
        }
      }

      curr[j] = best
      ops[rowOff + (j - jMin)] = bestOp
    }
  }

  return backtrackPairs(
    n,
    m,
    (i, j) => {
      const jMin = jMinArr[i]
      const jMax = jMaxArr[i]
      if (j < jMin || j > jMax) return 0
      return ops[rowOffsets[i] + (j - jMin)]
    },
    featA,
    featB,
    sim
  )
}

function backtrackPairs(
  n: number,
  m: number,
  getOp: (i: number, j: number) => number,
  featA: ParaFeatures[],
  featB: ParaFeatures[],
  sim: (a: ParaFeatures, b: ParaFeatures) => number
): AlignedPair[] {
  const reversed: AlignedPair[] = []
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const op = getOp(i, j)
    if (op === OP_1_1) {
      reversed.push({
        aIndices: [i - 1],
        bIndices: [j - 1],
        score: sim(featA[i - 1], featB[j - 1])
      })
      i -= 1
      j -= 1
    } else if (op === OP_1_2) {
      reversed.push({
        aIndices: [i - 1],
        bIndices: [j - 2, j - 1],
        score: sim(featA[i - 1], mergeFeatures(featB[j - 2], featB[j - 1]))
      })
      i -= 1
      j -= 2
    } else if (op === OP_2_1) {
      reversed.push({
        aIndices: [i - 2, i - 1],
        bIndices: [j - 1],
        score: sim(mergeFeatures(featA[i - 2], featA[i - 1]), featB[j - 1])
      })
      i -= 2
      j -= 1
    } else if (op === OP_1_0) {
      reversed.push({ aIndices: [i - 1], bIndices: [] })
      i -= 1
    } else if (op === OP_0_1) {
      reversed.push({ aIndices: [], bIndices: [j - 1] })
      j -= 1
    } else {
      // Safety fallback if unreachable
      if (i > 0) {
        reversed.push({ aIndices: [i - 1], bIndices: [] })
        i -= 1
      } else {
        reversed.push({ aIndices: [], bIndices: [j - 1] })
        j -= 1
      }
    }
  }
  reversed.reverse()
  return reversed
}

export interface MultiVersionGroup {
  indicesByVersion: number[][]
  score?: number
}

/**
 * Spec 6.5: Multi-version merging around base version 0.
 * - Overlapping 2:1 base index groups across pairwise alignments are iteratively unioned until disjoint.
 * - Gap 0:1 insertions in non-base versions become standalone groups ordered by version index.
 * - Score is the min similarity across pairwise matches (undefined if any cell is empty).
 */
export function alignMultiVersionParagraphs(
  versionParas: string[][],
  options: { disableBanding?: boolean } = {}
): MultiVersionGroup[] {
  const numVersions = versionParas.length
  if (numVersions === 0) return []
  const baseCount = versionParas[0].length

  if (numVersions === 1) {
    return versionParas[0].map((_, idx) => ({
      indicesByVersion: [[idx]],
      score: 1
    }))
  }

  // Pairwise alignments (0, v)
  const pairwise = new Array<AlignedPair[]>(numVersions)
  for (let v = 1; v < numVersions; v++) {
    pairwise[v] = alignTwoSequences(versionParas[0], versionParas[v], options)
  }

  // Build union-find over base indices 0..baseCount-1
  const parent = Array.from({ length: baseCount }, (_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) {
      parent[rb] = ra
    }
  }

  // Collect per-version mappings and 0:1 gap insertions
  // map baseIndex -> { bIndices, score } per version
  const baseToOther: Map<number, { bIndices: number[]; score?: number }>[] =
    Array.from({ length: numVersions }, () => new Map())
  // gapInsertions[v] keyed by afterBasePos (0..baseCount) -> array of otherIndex[]
  const gapInsertions: Map<number, number[]>[] = Array.from(
    { length: numVersions },
    () => new Map()
  )

  for (let v = 1; v < numVersions; v++) {
    let baseCursor = 0
    for (const pair of pairwise[v]) {
      if (pair.aIndices.length === 0) {
        const list = gapInsertions[v].get(baseCursor) ?? []
        for (const bIdx of pair.bIndices) list.push(bIdx)
        gapInsertions[v].set(baseCursor, list)
      } else {
        for (let k = 1; k < pair.aIndices.length; k++) {
          union(pair.aIndices[0], pair.aIndices[k])
        }
        for (const aIdx of pair.aIndices) {
          baseToOther[v].set(aIdx, {
            bIndices: pair.bIndices,
            score: pair.score
          })
        }
        baseCursor += pair.aIndices.length
      }
    }
  }

  // Iterative closure on overlapping base groups (guaranteed by union-find;
  // also verify no non-contiguous ranges exist by uniting spanned intervals)
  const groupMembersMap = new Map<number, number[]>()
  for (let b = 0; b < baseCount; b++) {
    const r = find(b)
    const arr = groupMembersMap.get(r) ?? []
    arr.push(b)
    groupMembersMap.set(r, arr)
  }

  // Ensure contiguous span closure if a 2:1 crossed anything
  let changed = true
  while (changed) {
    changed = false
    for (const members of groupMembersMap.values()) {
      const minB = members[0]
      const maxB = members[members.length - 1]
      for (let b = minB + 1; b < maxB; b++) {
        if (find(b) !== find(minB)) {
          union(minB, b)
          changed = true
        }
      }
    }
    if (changed) {
      groupMembersMap.clear()
      for (let b = 0; b < baseCount; b++) {
        const r = find(b)
        const arr = groupMembersMap.get(r) ?? []
        arr.push(b)
        groupMembersMap.set(r, arr)
      }
    }
  }

  const baseGroups = [...groupMembersMap.values()].sort(
    (a, b) => a[0] - b[0]
  )

  const result: MultiVersionGroup[] = []

  const emitGapAt = (pos: number) => {
    for (let v = 1; v < numVersions; v++) {
      const ins = gapInsertions[v].get(pos)
      if (!ins || ins.length === 0) continue
      for (const bIdx of ins) {
        const indicesByVersion: number[][] = Array.from(
          { length: numVersions },
          () => []
        )
        indicesByVersion[v] = [bIdx]
        result.push({ indicesByVersion })
      }
    }
  }

  emitGapAt(0)

  for (const baseIndices of baseGroups) {
    const indicesByVersion: number[][] = Array.from(
      { length: numVersions },
      () => []
    )
    indicesByVersion[0] = baseIndices

    let minScore = Infinity
    let hasEmpty = false

    for (let v = 1; v < numVersions; v++) {
      const otherSet = new Set<number>()
      for (const bIdx of baseIndices) {
        const mapping = baseToOther[v].get(bIdx)
        if (mapping) {
          for (const oi of mapping.bIndices) otherSet.add(oi)
          if (mapping.score !== undefined && mapping.score < minScore) {
            minScore = mapping.score
          }
        }
      }
      const sortedOther = [...otherSet].sort((a, b) => a - b)
      indicesByVersion[v] = sortedOther
      if (sortedOther.length === 0) {
        hasEmpty = true
      }
    }

    result.push({
      indicesByVersion,
      score:
        !hasEmpty && Number.isFinite(minScore) ? minScore : undefined
    })

    // Emit any 0:1 insertions positioned after indices within or at end of this base group
    const minPos = baseIndices[0] + 1
    const maxPos = baseIndices[baseIndices.length - 1] + 1
    for (let p = minPos; p <= maxPos; p++) {
      emitGapAt(p)
    }
  }

  return result
}

function makeParagraph(text: string, lang: string): Paragraph {
  return {
    text,
    sents: splitSentences(text, lang)
  }
}

function makeSegmentFromTexts(
  versions: Version[],
  textsByVersion: string[][],
  score?: number
): Segment {
  const cells: Cell[] = textsByVersion.map((texts, vIdx) => ({
    paras: texts.map((t) => makeParagraph(t, versions[vIdx].lang))
  }))
  const sentGroups = alignSegmentSentences(cells, versions)
  return {
    id: crypto.randomUUID(),
    cells,
    sentGroups,
    score
  }
}

export interface BookAlignmentResult {
  segments: Segment[]
  chapters: Chapter[]
  warnings: string[]
}

/**
 * Spec 6.3: Full book paragraph-level alignment with chapter anchoring + smart fallback.
 */
export function alignBookParagraphs(
  versions: Version[],
  versionParas: string[][],
  titleAnchorsPerVersion: TitleAnchor[][]
): BookAlignmentResult {
  const numVersions = versions.length
  const warnings: string[] = []
  const chapters: Chapter[] = []
  const segments: Segment[] = []

  const l1PerVersion = titleAnchorsPerVersion.map((list) =>
    list.filter((a) => a.level === 1)
  )
  const l1Counts = l1PerVersion.map((list) => list.length)
  const minL1 = Math.min(...l1Counts)
  const maxL1 = Math.max(...l1Counts)

  if (minL1 < 2) {
    warnings.push('章节识别失败，已改用智能对齐')
    const groups = alignMultiVersionParagraphs(versionParas)
    for (const g of groups) {
      const textsByVersion = g.indicesByVersion.map((idxs, v) =>
        idxs.map((i) => versionParas[v][i])
      )
      segments.push(makeSegmentFromTexts(versions, textsByVersion, g.score))
    }
    return { segments, chapters, warnings }
  }

  if (minL1 !== maxL1) {
    warnings.push(
      `各版本一级章节数量不一致（${l1Counts.join(' / ')}），已按最小数量 ${minL1} 个配对`
    )
  }

  const matchedL1 = l1PerVersion.map((list) => list.slice(0, minL1))

  const alignLeafSpan = (starts: number[], ends: number[]) => {
    const slices = starts.map((s, v) => versionParas[v].slice(s, ends[v]))
    const counts = slices.map((sl) => sl.length)
    if (counts.every((c) => c === 0)) return

    if (counts.every((c) => c === counts[0])) {
      const count = counts[0]
      // Compute normalized similarity per 1:1 pair
      const featLists = slices.map((sl) => sl.map(extractFeatures))
      const totals = featLists.map(computeTotals)
      for (let i = 0; i < count; i++) {
        let minSim = 1
        if (numVersions > 1) {
          minSim = Infinity
          for (let v = 1; v < numVersions; v++) {
            const s = computeFeatureSimilarity(
              featLists[0][i],
              featLists[v][i],
              totals[0].totalLen,
              totals[v].totalLen,
              totals[0].totalPunct,
              totals[v].totalPunct
            )
            if (s < minSim) minSim = s
          }
        }
        segments.push(
          makeSegmentFromTexts(
            versions,
            slices.map((sl) => [sl[i]]),
            minSim
          )
        )
      }
      return
    }

    const groups = alignMultiVersionParagraphs(slices)
    for (const g of groups) {
      const textsByVersion = g.indicesByVersion.map((idxs, v) =>
        idxs.map((idx) => slices[v][idx])
      )
      segments.push(makeSegmentFromTexts(versions, textsByVersion, g.score))
    }
  }

  const alignSpanWithSubLevels = (
    starts: number[],
    ends: number[],
    level: 2 | 3
  ) => {
    const anchorsInSpan = starts.map((s, v) =>
      titleAnchorsPerVersion[v].filter(
        (a) => a.level === level && a.paraIndex >= s && a.paraIndex < ends[v]
      )
    )
    const counts = anchorsInSpan.map((a) => a.length)
    const minCount = Math.min(...counts)
    const maxCount = Math.max(...counts)

    if (minCount === 0) {
      if (level === 2) {
        alignSpanWithSubLevels(starts, ends, 3)
      } else {
        alignLeafSpan(starts, ends)
      }
      return
    }

    if (minCount !== maxCount) {
      warnings.push(
        `部分章节的 ${level} 级标题数量不一致（${counts.join(' / ')}），已按最小数量 ${minCount} 个配对`
      )
    }

    const matched = anchorsInSpan.map((a) => a.slice(0, minCount))

    // Before first sub-anchor
    const preEnds = matched.map((m) => m[0].paraIndex)
    if (level === 2) {
      alignSpanWithSubLevels(starts, preEnds, 3)
    } else {
      alignLeafSpan(starts, preEnds)
    }

    for (let k = 0; k < minCount; k++) {
      const titleTexts = matched.map((m, v) => [versionParas[v][m[k].paraIndex]])
      const titleSeg = makeSegmentFromTexts(versions, titleTexts, 1)
      segments.push(titleSeg)
      chapters.push({
        id: crypto.randomUUID(),
        title: matched[0][k].title,
        level,
        segmentId: titleSeg.id
      })

      const subStarts = matched.map((m) => m[k].paraIndex + 1)
      const subEnds =
        k + 1 < minCount
          ? matched.map((m) => m[k + 1].paraIndex)
          : ends

      if (level === 2) {
        alignSpanWithSubLevels(subStarts, subEnds, 3)
      } else {
        alignLeafSpan(subStarts, subEnds)
      }
    }
  }

  // Preamble before first level-1 chapter
  alignLeafSpan(
    new Array(numVersions).fill(0),
    matchedL1.map((m) => m[0].paraIndex)
  )

  for (let k = 0; k < minL1; k++) {
    const titleTexts = matchedL1.map((m, v) => [
      versionParas[v][m[k].paraIndex]
    ])
    const titleSeg = makeSegmentFromTexts(versions, titleTexts, 1)
    segments.push(titleSeg)
    chapters.push({
      id: crypto.randomUUID(),
      title: matchedL1[0][k].title,
      level: 1,
      segmentId: titleSeg.id
    })

    const spanStarts = matchedL1.map((m) => m[k].paraIndex + 1)
    const spanEnds =
      k + 1 < minL1
        ? matchedL1.map((m) => m[k + 1].paraIndex)
        : versionParas.map((p) => p.length)

    alignSpanWithSubLevels(spanStarts, spanEnds, 2)
  }

  return { segments, chapters, warnings }
}
