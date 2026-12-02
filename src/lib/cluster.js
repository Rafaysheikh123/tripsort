// DBSCAN wrapper (density-clustering) for grouping faces.
import clustering from 'density-clustering'
import { cosine } from './similarity.js'

const { DBSCAN } = clustering

// Distance between two faces = 1 - cosine similarity of their L2-normalised embeddings.
// On a real 410-face test folder, two different people in the same photo never went above
// cosine 0.69, so eps 0.25 (faces join when cosine >= 0.75) keeps different people apart.
export const DEFAULT_FACE_EPS = 0.25
export const MIN_FACE_EPS = 0.15
export const MAX_FACE_EPS = 0.4
// Saved in meta so face groups made by an older version (Human's similarity score) are redone.
export const FACE_METRIC = 'cosine'
const MIN_PTS = 2
const MAX_SAMPLE_PAIRS = 2000

// L2-normalise a copy of an embedding, so cosine similarity is a plain dot product.
function normalise(vec) {
  let sum = 0
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i]
  const len = Math.sqrt(sum) || 1
  const out = new Float32Array(vec.length)
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / len
  return out
}

function computePairwiseStats(vectors) {
  const n = vectors.length
  if (n < 2) {
    return { minSim: null, medianSim: null, maxSim: null, sampledPairs: 0 }
  }

  const totalPairs = (n * (n - 1)) / 2
  const sims = []

  if (totalPairs <= MAX_SAMPLE_PAIRS) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        sims.push(cosine(vectors[i], vectors[j]))
      }
    }
  } else {
    for (let k = 0; k < MAX_SAMPLE_PAIRS; k++) {
      const i = Math.floor(Math.random() * n)
      let j = Math.floor(Math.random() * (n - 1))
      if (j >= i) j += 1
      sims.push(cosine(vectors[i], vectors[j]))
    }
  }

  sims.sort((a, b) => a - b)
  return {
    minSim: sims[0],
    medianSim: sims[Math.floor(sims.length / 2)],
    maxSim: sims[sims.length - 1],
    sampledPairs: sims.length,
  }
}

// DBSCAN: density-based clustering of faces, distance = 1 - cosine similarity of face embeddings.
export function clusterFaces(faces, eps = DEFAULT_FACE_EPS) {
  const start = performance.now()
  if (!faces.length) {
    return {
      clusters: [],
      noise: [],
      stats: { ms: 0, minSim: null, medianSim: null, maxSim: null, sampledPairs: 0 },
    }
  }

  const vectors = faces.map((face) => normalise(face.embedding))
  const stats = computePairwiseStats(vectors)
  const dbscan = new DBSCAN()
  // DBSCAN gets face indexes, so the distance function can look up the normalised vectors.
  const indexes = vectors.map((_, i) => i)
  const clusters = dbscan.run(indexes, eps, MIN_PTS, (a, b) =>
    a === b ? 0 : 1 - cosine(vectors[a], vectors[b]),
  )
  const ms = Math.round(performance.now() - start)

  if (stats.sampledPairs > 0) {
    console.log(
      `Face clustering (${faces.length} faces, eps=${eps}): ${ms} ms | cosine min=${stats.minSim.toFixed(2)}, median=${stats.medianSim.toFixed(2)}, max=${stats.maxSim.toFixed(2)} (${stats.sampledPairs} pairs)`,
    )
  } else {
    console.log(`Face clustering (${faces.length} faces, eps=${eps}): ${ms} ms`)
  }

  return {
    clusters,
    noise: dbscan.noise,
    stats: { ...stats, ms },
  }
}
