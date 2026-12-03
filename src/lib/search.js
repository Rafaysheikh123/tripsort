// Text search (Phase 7a): CLIP text embedding of the query, ranked against every photo embedding.
import { getEmbeddingMap } from './db.js'
import { placement } from './placement.js'
import { embedTexts } from './scenePass.js'
import { cosine, topK } from './similarity.js'

export const SEARCH_LIMIT = 60
export const SEARCH_MIN_SCORE = 0.2
// A full caption match adds this much to the cosine score (typical good matches score 0.25–0.33).
const CAPTION_BONUS = 0.1
export const EXAMPLE_QUERIES = ['sunset at the beach', 'food on a table', 'group photo at night']

// Text search: embed the words with CLIP, then keep the 60 photos with the highest cosine
// similarity, if it is at least 0.2. Text and photo embeddings live in the same CLIP space.
export async function searchPhotos(query, photos, { limit = SEARCH_LIMIT, minScore = SEARCH_MIN_SCORE, captions = null } = {}) {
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

  if (!captions?.size) {
    return topK(queryEmbedding, candidates, limit, minScore).map(({ key, score }) => ({
      photo: searchable.get(key),
      score,
    }))
  }

  // Caption search ("Gemini for every photo" mode): cosine similarity plus a bonus for the share
  // of the query's words found in the photo's Gemini caption.
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)
  const scored = candidates.map(([key, vec]) => {
    const caption = (captions.get(key) || '').toLowerCase()
    const hits = words.filter((w) => caption.includes(w)).length
    const bonus = words.length ? (CAPTION_BONUS * hits) / words.length : 0
    return { key, score: cosine(queryEmbedding, vec) + bonus, captionMatch: hits > 0 }
  })
  return scored
    .filter((r) => r.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ key, score, captionMatch }) => ({ photo: searchable.get(key), score, captionMatch }))
}
