// Cosine similarity and top-k search over CLIP embeddings.

// Cosine similarity: dot product of two L2-normalised embedding vectors.
export function cosine(a, b) {
  let dot = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
  }
  return dot
}
