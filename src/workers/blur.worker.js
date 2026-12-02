// Web Worker: computes Laplacian variance sharpness scores and near-duplicate pairs.
import { sharpness } from '../lib/blur.js'
import { cosine } from '../lib/similarity.js'

const NEAR_DUP_WINDOW_MS = 120_000
const NEAR_DUP_MAX_NEIGHBORS = 30
const NEAR_DUP_COSINE = 0.95

function findNearDuplicates(items) {
  const pairs = []
  let pairsCompared = 0

  for (let i = 0; i < items.length; i++) {
    const a = items[i]
    if (a.dateSource !== 'exif' || !a.embedding) continue

    const limit = Math.min(items.length, i + 1 + NEAR_DUP_MAX_NEIGHBORS)
    for (let j = i + 1; j < limit; j++) {
      const b = items[j]
      if (b.takenAt - a.takenAt > NEAR_DUP_WINDOW_MS) break
      if (b.dateSource !== 'exif' || !b.embedding) continue

      pairsCompared += 1
      if (cosine(a.embedding, b.embedding) >= NEAR_DUP_COSINE) {
        pairs.push([a.path, b.path])
      }
    }
  }

  return { pairs, pairsCompared }
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data
  try {
    if (type === 'scoreBatch') {
      const results = []
      for (const item of payload) {
        const score = await sharpness(item.blob)
        results.push({ path: item.path, sharpness: score })
      }
      self.postMessage({ id, ok: true, result: results })
    } else if (type === 'findNearDups') {
      const result = findNearDuplicates(payload)
      self.postMessage({ id, ok: true, result })
    } else {
      throw new Error(`Unknown blur worker message type: ${type}`)
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || String(err),
    })
  }
}
