// Web Worker: face detection, face embeddings, and DBSCAN clustering with Human.
import Human, { match } from '@vladmandic/human'
import { clusterFaces } from '../lib/cluster.js'

const MODEL_BASE_PATH = 'https://cdn.jsdelivr.net/npm/@vladmandic/human/models/'
const MIN_FACE_SCORE = 0.6
const MIN_FACE_WIDTH_PX = 40
const CROP_SIZE = 96

let human = null
let activeBackend = null

function buildConfig(backend) {
  return {
    backend,
    modelBasePath: MODEL_BASE_PATH,
    cacheModels: true,
    cacheSensitivity: 0,
    debug: false,
    warmup: 'face',
    filter: { enabled: false },
    face: {
      enabled: true,
      detector: {
        enabled: true,
        rotation: true,
        maxDetected: 20,
        minConfidence: 0.5,
        skipFrames: 0,
        skipTime: 0,
      },
      // Mesh stays enabled so Human validates and aligns face crops before description.
      mesh: { enabled: true },
      description: {
        enabled: true,
        skipFrames: 0,
        skipTime: 0,
      },
      iris: { enabled: false },
      emotion: { enabled: false },
      antispoof: { enabled: false },
      liveness: { enabled: false },
      attention: { enabled: false },
    },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false },
    gesture: { enabled: false },
    segmentation: { enabled: false },
  }
}

async function initHuman() {
  if (human && activeBackend) {
    return { backend: activeBackend }
  }

  for (const candidate of ['webgl', 'webgpu']) {
    try {
      const instance = new Human(buildConfig(candidate))
      await instance.load()
      await instance.warmup()
      human = instance
      activeBackend = instance.tf?.getBackend?.() || instance.config.backend || candidate
      return { backend: activeBackend }
    } catch (err) {
      console.warn(`Human init failed on ${candidate}:`, err)
    }
  }

  throw new Error('Could not initialize Human face detection in Web Worker (webgl and webgpu failed).')
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}

async function makeFaceCrop(bitmap, box) {
  const [bx, by, bw, bh] = box
  const maxSide = Math.min(bitmap.width, bitmap.height)
  const side = Math.min(maxSide, Math.max(bw, bh) * 1.25)
  const cx = bx + bw / 2
  const cy = by + bh / 2
  const sx = Math.max(0, Math.min(bitmap.width - side, cx - side / 2))
  const sy = Math.max(0, Math.min(bitmap.height - side, cy - side / 2))

  const canvas = new OffscreenCanvas(CROP_SIZE, CROP_SIZE)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, CROP_SIZE, CROP_SIZE)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
}

// Embedding: detect faces and extract 1024-d face description embeddings inside the worker.
async function detectBatch(items) {
  if (!human) await initHuman()

  const detectedByPath = []
  const transfer = []

  for (const { path, file } of items) {
    let bitmap = null
    const faces = []
    try {
      bitmap = await createImageBitmap(file, {
        resizeWidth: 800,
        resizeQuality: 'medium',
      })
      const result = await human.detect(bitmap)
      for (const face of result.face || []) {
        const score = face.score ?? 0
        const boxPx = face.box || [0, 0, 0, 0]
        if (score < MIN_FACE_SCORE || boxPx[2] < MIN_FACE_WIDTH_PX) continue
        if (!face.embedding || face.embedding.length === 0) continue

        const raw = face.boxRaw || [
          boxPx[0] / bitmap.width,
          boxPx[1] / bitmap.height,
          boxPx[2] / bitmap.width,
          boxPx[3] / bitmap.height,
        ]
        const embedding = new Float32Array(face.embedding)
        const crop = await makeFaceCrop(bitmap, boxPx)

        transfer.push(embedding.buffer)
        faces.push({
          box: {
            x: clamp01(raw[0]),
            y: clamp01(raw[1]),
            w: clamp01(raw[2]),
            h: clamp01(raw[3]),
          },
          score,
          embedding,
          crop,
        })
      }
    } catch (err) {
      console.error(`Face detection failed for ${path}:`, err)
    } finally {
      bitmap?.close()
    }
    detectedByPath.push({ path, faces })
  }

  console.log('Human tensors after batch:', human.tf.memory().numTensors)
  return { detectedByPath, transfer }
}

function clusterBatch({ faces, eps }) {
  const { clusters, noise, stats } = clusterFaces(faces, eps, match.similarity)
  return {
    clusters: clusters.map((cluster) => cluster.map((idx) => faces[idx].faceId)),
    noise: noise.map((idx) => faces[idx].faceId),
    stats,
  }
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data
  try {
    if (type === 'init') {
      const result = await initHuman()
      self.postMessage({ id, ok: true, result })
    } else if (type === 'detect') {
      const { detectedByPath, transfer } = await detectBatch(payload)
      self.postMessage({ id, ok: true, result: detectedByPath }, transfer)
    } else if (type === 'cluster') {
      const result = clusterBatch(payload)
      self.postMessage({ id, ok: true, result })
    } else {
      throw new Error(`Unknown face worker message type: ${type}`)
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || String(err),
    })
  }
}
