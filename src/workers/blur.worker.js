// Web Worker: computes Laplacian variance sharpness scores for thumbnail batches.
import { sharpness } from '../lib/blur.js'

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
