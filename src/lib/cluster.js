// DBSCAN wrapper (density-clustering) for grouping faces.
import clustering from 'density-clustering'

const { DBSCAN } = clustering

export const DEFAULT_FACE_EPS = 0.45
const MIN_PTS = 2
const MAX_SAMPLE_PAIRS = 2000

function computePairwiseStats(faces, similarityFn) {
  const n = faces.length
  if (n < 2) {
    return { minSim: null, medianSim: null, maxSim: null, sampledPairs: 0 }
  }

  const totalPairs = (n * (n - 1)) / 2
  const sims = []

  if (totalPairs <= MAX_SAMPLE_PAIRS) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        sims.push(similarityFn(faces[i].embedding, faces[j].embedding))
      }
    }
  } else {
    for (let k = 0; k < MAX_SAMPLE_PAIRS; k++) {
      const i = Math.floor(Math.random() * n)
      let j = Math.floor(Math.random() * (n - 1))
      if (j >= i) j += 1
      sims.push(similarityFn(faces[i].embedding, faces[j].embedding))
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

// DBSCAN: density-based clustering using distance = 1 - human.match.similarity on face embeddings.
export function clusterFaces(faces, eps = DEFAULT_FACE_EPS, similarityFn) {
  const start = performance.now()
  if (!faces.length) {
    return {
      clusters: [],
      noise: [],
      stats: { ms: 0, minSim: null, medianSim: null, maxSim: null, sampledPairs: 0 },
    }
  }

  const stats = computePairwiseStats(faces, similarityFn)
  const dbscan = new DBSCAN()
  const clusters = dbscan.run(faces, eps, MIN_PTS, (a, b) =>
    a === b ? 0 : 1 - similarityFn(a.embedding, b.embedding),
  )
  const ms = Math.round(performance.now() - start)

  if (stats.sampledPairs > 0) {
    console.log(
      `Face clustering (${faces.length} faces, eps=${eps}): ${ms} ms | similarity min=${stats.minSim.toFixed(2)}, median=${stats.medianSim.toFixed(2)}, max=${stats.maxSim.toFixed(2)} (${stats.sampledPairs} pairs)`,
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
