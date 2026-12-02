// Best 20 of the trip (Phase 7b): sharp, varied photos spread across days and scenes.
import { getEmbeddingMap } from './db.js'
import { placement } from './placement.js'
import { cosine } from './similarity.js'

export const BEST_COUNT = 20
// Two photos with CLIP cosine similarity of 0.85 or more look almost the same.
const NEAR_REPEAT_COSINE = 0.85
const SKIPPED_SCENES = new Set(['Screenshot', 'Document'])

// Best 20: greedy pick by sharpness (Laplacian variance). The first round allows only a fair share
// per day and per scene; a second round fills any free places. A photo whose CLIP cosine similarity
// with an already picked photo is >= 0.85 is a near-repeat and is skipped.
export function pickBest(photos, embeddings, count = BEST_COUNT) {
  const candidates = photos
    .filter(
      (p) =>
        p.status === 'scanned' &&
        placement(p) === 'normal' &&
        !SKIPPED_SCENES.has(p.scene) &&
        embeddings.has(p.path),
    )
    .sort((a, b) => (b.sharpness ?? 0) - (a.sharpness ?? 0) || a.path.localeCompare(b.path))

  const dayTotal = new Set(candidates.map((p) => p.day)).size
  const sceneTotal = new Set(candidates.map((p) => p.scene)).size
  const perDay = Math.ceil(count / Math.max(1, dayTotal))
  const perScene = Math.max(2, Math.ceil(count / Math.max(1, sceneTotal)))

  const picked = []
  const pickedPaths = new Set()
  const perDayCount = new Map()
  const perSceneCount = new Map()

  function isNearRepeat(photo) {
    const vec = embeddings.get(photo.path)
    return picked.some((p) => cosine(vec, embeddings.get(p.path)) >= NEAR_REPEAT_COSINE)
  }

  for (const useShares of [true, false]) {
    for (const photo of candidates) {
      if (picked.length >= count) break
      if (pickedPaths.has(photo.path)) continue
      if (
        useShares &&
        ((perDayCount.get(photo.day) || 0) >= perDay ||
          (perSceneCount.get(photo.scene) || 0) >= perScene)
      ) {
        continue
      }
      if (isNearRepeat(photo)) continue

      picked.push(photo)
      pickedPaths.add(photo.path)
      perDayCount.set(photo.day, (perDayCount.get(photo.day) || 0) + 1)
      perSceneCount.set(photo.scene, (perSceneCount.get(photo.scene) || 0) + 1)
    }
  }

  // Show the picks in the order they were taken.
  return picked.sort((a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path))
}

export async function pickBestPhotos(photos, count = BEST_COUNT) {
  return pickBest(photos, await getEmbeddingMap(), count)
}
