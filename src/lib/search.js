// Text search (Phase 7a): CLIP text embedding of the query, ranked against every photo embedding.
import { getEmbeddingMap } from './db.js'
import { placement } from './placement.js'
import { embedTexts } from './scenePass.js'
import { topK } from './similarity.js'

export const SEARCH_LIMIT = 60
export const SEARCH_MIN_SCORE = 0.2
export const EXAMPLE_QUERIES = ['sunset at the beach', 'food on a table', 'group photo at night']

// Text search: embed the words with CLIP, then keep the 60 photos with the highest cosine
// similarity, if it is at least 0.2. Text and photo embeddings live in the same CLIP space.
export async function searchPhotos(query, photos, { limit = SEARCH_LIMIT, minScore = SEARCH_MIN_SCORE } = {}) {
  const text = query.trim()
  if (!text) return []

  const [[queryEmbedding], embeddings] = await Promise.all([embedTexts([text]), getEmbeddingMap()])

  // Only normally sorted photos: a non-best duplicate or a blurry photo stays in its own folder.
  const searchable = new Map()
  for (const photo of photos) {
    if (photo.status === 'scanned' && placement(photo) === 'normal' && embeddings.has(photo.path)) {
      searchable.set(photo.path, photo)
    }
  }
  const candidates = [...searchable.keys()].map((path) => [path, embeddings.get(path)])

  return topK(queryEmbedding, candidates, limit, minScore).map(({ key, score }) => ({
    photo: searchable.get(key),
    score,
  }))
}
