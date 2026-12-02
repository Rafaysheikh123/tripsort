// Blur scoring and exact/near-duplicate detection (Phase 3).
import { SHARPNESS_METRIC } from './blur.js'
import { getAllEmbeddings, getAllPhotos, getMeta, getThumb, putPhotos, setMeta } from './db.js'
import { createEtaTracker } from './eta.js'
import { getFileByPath } from './fs.js'
import { placement } from './placement.js'

// Tuned on a real 188-photo test folder: every photo scoring under 450 was shaky or out of focus,
// while plain-wall and dim photos that were sharp scored 530 or more. The median photo scored ~2000.
export const DEFAULT_BLUR_THRESHOLD = 450
export const MIN_BLUR_THRESHOLD = 100
export const MAX_BLUR_THRESHOLD = 1500
const BATCH_SIZE = 32
const EXACT_HASH_BYTES = 65_536

let blurWorker = null
let nextId = 1
const pending = new Map()

function getBlurWorker() {
  if (!blurWorker) {
    blurWorker = new Worker(new URL('../workers/blur.worker.js', import.meta.url), {
      type: 'module',
    })
    blurWorker.onmessage = (event) => {
      const data = event.data
      const entry = pending.get(data.id)
      if (!entry) return
      pending.delete(data.id)
      if (data.ok) entry.resolve(data.result)
      else entry.reject(new Error(data.error || 'Blur worker error'))
    }
    blurWorker.onerror = (event) => {
      const err = new Error(event.message || 'Blur worker crashed')
      for (const entry of pending.values()) entry.reject(err)
      pending.clear()
      blurWorker.terminate()
      blurWorker = null
    }
  }
  return blurWorker
}

function callBlurWorker(type, payload, transfer = []) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    getBlurWorker().postMessage({ id, type, payload }, transfer)
  })
}

async function hashFirst64KB(file) {
  const buf = await file.slice(0, EXACT_HASH_BYTES).arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buf)
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

function makeUnionFind(n) {
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i

  function find(x) {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }

  function union(a, b) {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  return { find, union }
}

function logSharpnessPercentiles(photos) {
  const scores = photos
    .map((p) => p.sharpness)
    .filter((s) => typeof s === 'number' && Number.isFinite(s))
    .sort((a, b) => a - b)

  if (!scores.length) return
  const pct = (p) => scores[Math.min(scores.length - 1, Math.floor((p / 100) * scores.length))]
  console.log(
    `Sharpness percentiles — p10: ${pct(10).toFixed(1)}, p50: ${pct(50).toFixed(1)}, p90: ${pct(90).toFixed(1)}`,
  )
}

export function computeIsBlurry(photo, threshold) {
  if (photo.blurOverride === 'keep') return false
  if (photo.blurOverride === 'blurry') return true
  return (photo.sharpness ?? 0) < threshold
}

export function applyBlurThreshold(photos, threshold) {
  for (const photo of photos) {
    if (photo.status !== 'scanned') continue
    photo.isBlurry = computeIsBlurry(photo, threshold)
  }
  return photos
}

export function buildDupGroups(photos) {
  const byGroup = new Map()
  for (const photo of photos) {
    if (photo.status !== 'scanned' || photo.dupGroup == null) continue
    let list = byGroup.get(photo.dupGroup)
    if (!list) {
      list = []
      byGroup.set(photo.dupGroup, list)
    }
    list.push(photo)
  }

  return [...byGroup.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([dupGroup, groupPhotos]) => ({
      dupGroup,
      photos: [...groupPhotos].sort(
        (a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path),
      ),
    }))
}

export function buildBlurryPhotos(photos) {
  return photos
    .filter((p) => p.status === 'scanned' && placement(p) === 'blurry')
    .sort((a, b) => (a.sharpness ?? 0) - (b.sharpness ?? 0) || a.path.localeCompare(b.path))
}

export async function runQualityPass(dirHandle, { onProgress, shouldPause, signal } = {}) {
  const allPhotos = await getAllPhotos()
  if (signal?.aborted) return null

  const scannedPhotos = allPhotos.filter((p) => p.status === 'scanned')
  if (scannedPhotos.length === 0) {
    await setMeta('phaseDone', 3)
    return {
      paused: false,
      blurThreshold: DEFAULT_BLUR_THRESHOLD,
      scannedPhotos: [],
      dupGroups: [],
      blurryPhotos: [],
    }
  }

  const savedThreshold = await getMeta('blurThreshold')
  const threshold = typeof savedThreshold === 'number' ? savedThreshold : DEFAULT_BLUR_THRESHOLD
  await setMeta('blurThreshold', threshold)
  await setMeta('sharpnessMetric', SHARPNESS_METRIC)

  // 1. Laplacian variance sharpness in batches of 32.
  const toScore = scannedPhotos.filter((p) => p.sharpness == null)
  if (toScore.length > 0) {
    const total = scannedPhotos.length
    const alreadyDone = total - toScore.length
    const eta = createEtaTracker(total)

    onProgress?.({
      stage: 'blur',
      done: alreadyDone,
      total,
      progressText: eta.format(alreadyDone),
    })

    for (let start = 0; start < toScore.length; start += BATCH_SIZE) {
      if (signal?.aborted) return null
      if (shouldPause?.()) {
        return { paused: true, blurThreshold: threshold, scannedPhotos, dupGroups: null, blurryPhotos: null }
      }

      const batchStart = performance.now()
      const batch = toScore.slice(start, start + BATCH_SIZE)

      const items = (
        await Promise.all(
          batch.map(async (photo) => {
            const blob = await getThumb(photo.path)
            return blob ? { path: photo.path, blob } : null
          }),
        )
      ).filter(Boolean)

      if (signal?.aborted) return null

      if (items.length > 0) {
        const scores = await callBlurWorker('scoreBatch', items)
        if (signal?.aborted) return null

        const byPath = new Map(batch.map((p) => [p.path, p]))
        const updated = []
        for (const { path, sharpness } of scores) {
          const photo = byPath.get(path)
          if (!photo) continue
          photo.sharpness = sharpness
          photo.isBlurry = computeIsBlurry(photo, threshold)
          updated.push(photo)
        }
        await putPhotos(updated)
        if (signal?.aborted) return null
      }

      const done = alreadyDone + start + batch.length
      const batchMs = performance.now() - batchStart
      onProgress?.({
        stage: 'blur',
        done,
        total,
        progressText: eta.recordBatch(batch.length, batchMs, done),
      })

      if (shouldPause?.()) {
        return { paused: true, blurThreshold: threshold, scannedPhotos, dupGroups: null, blurryPhotos: null }
      }
    }
  }

  logSharpnessPercentiles(scannedPhotos)
  if (signal?.aborted) return null

  // 2. Exact & near-duplicate grouping via union-find.
  onProgress?.({
    stage: 'duplicates',
    done: scannedPhotos.length,
    total: scannedPhotos.length,
    progressText: 'Finding exact and near-duplicates…',
  })

  const sorted = [...scannedPhotos].sort(
    (a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path),
  )
  const indexByPath = new Map(sorted.map((p, idx) => [p.path, idx]))
  const uf = makeUnionFind(sorted.length)

  // 2a. Exact copies: same size + same SHA-256 of first 64 KB.
  const bySize = new Map()
  for (const photo of sorted) {
    let list = bySize.get(photo.size)
    if (!list) {
      list = []
      bySize.set(photo.size, list)
    }
    list.push(photo)
  }

  if (dirHandle) {
    for (const sameSize of bySize.values()) {
      if (sameSize.length < 2) continue
      if (signal?.aborted) return null

      const byHash = new Map()
      for (const photo of sameSize) {
        try {
          const file = await getFileByPath(dirHandle, photo.path)
          const hash = await hashFirst64KB(file)
          let list = byHash.get(hash)
          if (!list) {
            list = []
            byHash.set(hash, list)
          }
          list.push(photo)
        } catch (err) {
          console.warn(`Exact-dup hash failed for ${photo.path}:`, err)
        }
      }

      for (const group of byHash.values()) {
        if (group.length < 2) continue
        const firstIdx = indexByPath.get(group[0].path)
        for (let k = 1; k < group.length; k++) {
          uf.union(firstIdx, indexByPath.get(group[k].path))
        }
      }
    }
  }

  if (signal?.aborted) return null

  // 2b. Near-duplicates inside the blur worker (max 30 neighbors, 120 s, EXIF dates only).
  const embeddingEntries = await getAllEmbeddings()
  if (signal?.aborted) return null
  const embeddings = new Map(embeddingEntries)

  const transfer = []
  const workerItems = sorted.map((photo) => {
    const emb = photo.dateSource === 'exif' ? embeddings.get(photo.path) || null : null
    if (emb instanceof Float32Array) {
      transfer.push(emb.buffer)
    }
    return {
      path: photo.path,
      takenAt: photo.takenAt,
      dateSource: photo.dateSource,
      embedding: emb,
    }
  })

  const { pairs, pairsCompared } = await callBlurWorker('findNearDups', workerItems, transfer)
  console.log(
    `Near-duplicate pairs compared: ${pairsCompared.toLocaleString()} (matched: ${pairs.length})`,
  )
  if (signal?.aborted) return null

  for (const [pathA, pathB] of pairs) {
    const idxA = indexByPath.get(pathA)
    const idxB = indexByPath.get(pathB)
    if (idxA !== undefined && idxB !== undefined) {
      uf.union(idxA, idxB)
    }
  }

  // 3. Assign dupGroup and isBestInDup (sharpest, tie-break by bigger file).
  const components = new Map()
  for (let i = 0; i < sorted.length; i++) {
    sorted[i].dupGroup = null
    sorted[i].isBestInDup = null
    const root = uf.find(i)
    let list = components.get(root)
    if (!list) {
      list = []
      components.set(root, list)
    }
    list.push(sorted[i])
  }

  let nextGroupId = 1
  for (const members of components.values()) {
    if (members.length < 2) continue
    const groupId = nextGroupId++
    let best = members[0]
    for (let i = 1; i < members.length; i++) {
      const m = members[i]
      const mSharp = m.sharpness ?? 0
      const bSharp = best.sharpness ?? 0
      if (mSharp > bSharp || (mSharp === bSharp && (m.size ?? 0) > (best.size ?? 0))) {
        best = m
      }
    }
    for (const m of members) {
      m.dupGroup = groupId
      m.isBestInDup = m === best
    }
  }

  await putPhotos(sorted)
  if (signal?.aborted) return null
  await setMeta('phaseDone', 3)
  if (signal?.aborted) return null

  return {
    paused: false,
    blurThreshold: threshold,
    scannedPhotos: sorted,
    dupGroups: buildDupGroups(sorted),
    blurryPhotos: buildBlurryPhotos(sorted),
  }
}
