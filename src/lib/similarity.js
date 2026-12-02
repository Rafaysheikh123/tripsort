// Cosine similarity and top-k search over CLIP embeddings.

// Cosine similarity: dot product of two L2-normalised embedding vectors.
export function cosine(a, b) {
  let dot = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
  }
  return dot
}

// Top-k search: score every candidate with cosine similarity and keep the k best above minScore.
export function topK(query, entries, k, minScore = -Infinity) {
  const scored = []
  for (const [key, vec] of entries) {
    const score = cosine(query, vec)
    if (score >= minScore) scored.push({ key, score })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, k)
}
