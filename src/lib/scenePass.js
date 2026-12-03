// CLIP scene pass: embeds scanned thumbnails in batches of 32 and classifies scenes.
import {
  getAllEmbeddings,
  getAllPhotos,
  getEmbeddingKeys,
  getThumb,
  putEmbeddings,
  putPhotos,
  setMeta,
} from './db.js'
import { createEtaTracker } from './eta.js'
import { placement } from './placement.js'
import { SCENES, classify } from './scenes.js'

const BATCH_SIZE = 32

let worker = null
let nextId = 1
const pending = new Map()
let onProgressMessage = null
let onDeviceMessage = null

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../workers/clip.worker.js', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = (event) => {
      const data = event.data
      if (data.type === 'progress') {
        onProgressMessage?.(data.payload)
        return
      }
      if (data.type === 'device') {
        onDeviceMessage?.(data.payload.device)
        return
      }
      const entry = pending.get(data.id)
      if (!entry) return
      pending.delete(data.id)
      if (data.ok) {
        entry.resolve(data.result)
      } else {
        entry.reject(new Error(data.error || 'CLIP worker error'))
      }
    }
    worker.onerror = (event) => {
      const err = new Error(event.message || 'CLIP worker crashed')
      for (const entry of pending.values()) {
        entry.reject(err)
      }
      pending.clear()
      worker.terminate()
      worker = null
    }
  }
  return worker
}

function callWorker(type, payload) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    getWorker().postMessage({ id, type, payload })
  })
}

// Embedding: CLIP text embeddings for search queries (loads only the text model).
export async function embedTexts(texts) {
  await callWorker('initText')
  return callWorker('embedText', texts)
}

export function buildSceneGroups(photos) {
  const byScene = new Map()
  for (const photo of photos) {
    if (photo.status !== 'scanned' || placement(photo) !== 'normal') continue
    const label = photo.scene || 'Other'
    let list = byScene.get(label)
    if (!list) {
      list = []
      byScene.set(label, list)
    }
    list.push(photo)
  }

  const sceneOrder = new Map(SCENES.map((s, idx) => [s.label, idx]))
  const labels = [...byScene.keys()].sort((a, b) => {
    if (a === 'Other') return 1
    if (b === 'Other') return -1
    const countDiff = byScene.get(b).length - byScene.get(a).length
    if (countDiff !== 0) return countDiff
    return (sceneOrder.get(a) ?? 999) - (sceneOrder.get(b) ?? 999)
  })

  return labels.map((label) => {
    const groupPhotos = [...byScene.get(label)].sort(
      (a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path),
    )
    return {
      key: label,
      title: label,
      photos: groupPhotos,
    }
  })
}

export async function runScenePass({
  onProgress,
  onModelProgress,
  onDevice,
  shouldPause,
  signal,
} = {}) {
  const downloads = new Map()

  onProgressMessage = (info) => {
    if (!info) return
    if (info.status === 'download' && info.file) {
      downloads.set(info.file, { loaded: 0, total: 0, done: false })
      onModelProgress?.({ visible: true, percent: 0 })
    } else if (info.status === 'progress' && info.file) {
      if (!downloads.has(info.file) && info.progress < 100) {
        downloads.set(info.file, { loaded: 0, total: 0, done: false })
      }
      if (downloads.has(info.file)) {
        downloads.set(info.file, {
          loaded: info.loaded ?? 0,
          total: info.total ?? 0,
          done: false,
        })
        let loaded = 0
        let total = 0
        for (const item of downloads.values()) {
          loaded += item.loaded
          total += item.total
        }
        const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0
        onModelProgress?.({ visible: true, percent })
      }
    } else if (info.status === 'done' && info.file && downloads.has(info.file)) {
      const entry = downloads.get(info.file)
      if (!entry.done) {
        const mb = entry.total > 0 ? `${(entry.total / (1024 * 1024)).toFixed(2)} MB` : 'unknown size'
        console.log(`Downloaded model file: ${info.file} (${mb})`)
      }
      downloads.set(info.file, {
        loaded: entry.total,
        total: entry.total,
        done: true,
      })
    }
  }

  let activeDevice = null
  onDeviceMessage = (nextDevice) => {
    activeDevice = nextDevice
    onDevice?.(nextDevice)
  }

  try {
    const allPhotos = await getAllPhotos()
    if (signal?.aborted) return null

    const scannedPhotos = allPhotos.filter((p) => p.status === 'scanned')
    if (scannedPhotos.length === 0) {
      await setMeta('phaseDone', 2)
      return { paused: false, device: null, sceneGroups: [] }
    }

    onProgress?.({
      stage: 'loading-model',
      done: 0,
      total: scannedPhotos.length,
      progressText: 'Loading CLIP scene model…',
    })

    const { device } = await callWorker('init')
    activeDevice = device
    onModelProgress?.(null)
    onDevice?.(activeDevice)
    if (signal?.aborted) return null

    const promptEmbeds = await callWorker(
      'embedText',
      SCENES.map((s) => s.prompt),
    )
    if (signal?.aborted) return null

    const existingKeys = new Set(await getEmbeddingKeys())
    const toEmbed = scannedPhotos.filter((p) => !existingKeys.has(p.path))

    if (toEmbed.length > 0) {
      const total = scannedPhotos.length
      const alreadyDone = total - toEmbed.length
      const eta = createEtaTracker(total)

      onProgress?.({
        stage: 'embedding',
        done: alreadyDone,
        total,
        progressText: eta.format(alreadyDone),
      })

      for (let start = 0; start < toEmbed.length; start += BATCH_SIZE) {
        if (signal?.aborted) return null
        if (shouldPause?.()) {
          return { paused: true, device: activeDevice, sceneGroups: null }
        }

        const batch = toEmbed.slice(start, start + BATCH_SIZE)
        const batchStart = performance.now()

        const thumbItems = (
          await Promise.all(
            batch.map(async (photo) => {
              const blob = await getThumb(photo.path)
              return blob ? { path: photo.path, blob } : null
            }),
          )
        ).filter(Boolean)

        if (signal?.aborted) return null

        let recent = []
        if (thumbItems.length > 0) {
          const embedded = await callWorker('embedImages', thumbItems)
          const batchMs = Math.round(performance.now() - batchStart)
          console.log(`CLIP batch (${embedded.length} photos): ${batchMs} ms`)

          if (signal?.aborted) return null

          const photoByPath = new Map(batch.map((p) => [p.path, p]))
          const embeddingEntries = []
          const updatedPhotos = []

          for (const { path, embedding } of embedded) {
            embeddingEntries.push([path, embedding])
            const photo = photoByPath.get(path)
            if (photo) {
              const { scene, sceneScore } = classify(embedding, promptEmbeds)
              photo.scene = scene
              photo.sceneScore = sceneScore
              updatedPhotos.push(photo)
            }
          }

          await putEmbeddings(embeddingEntries)
          if (signal?.aborted) return null
          await putPhotos(updatedPhotos)
          if (signal?.aborted) return null
          recent = updatedPhotos.slice(0, 6).map((p) => ({ path: p.path, scene: p.scene }))
        }

        const done = alreadyDone + start + batch.length
        const batchMs = performance.now() - batchStart
        onProgress?.({
          stage: 'embedding',
          done,
          total,
          progressText: eta.recordBatch(batch.length, batchMs, done),
          // The photos just labelled, for the "Just labelled" card on the Scanning screen.
          recent,
        })

        if (shouldPause?.()) {
          return { paused: true, device: activeDevice, sceneGroups: null }
        }
      }
    }

    if (signal?.aborted) return null

    onProgress?.({
      stage: 'labeling',
      done: scannedPhotos.length,
      total: scannedPhotos.length,
      progressText: 'Classifying scenes…',
    })

    const storedEmbeddings = await getAllEmbeddings()
    if (signal?.aborted) return null

    const photoByPath = new Map(scannedPhotos.map((p) => [p.path, p]))
    const relabeledPhotos = []
    for (const [path, embedding] of storedEmbeddings) {
      const photo = photoByPath.get(path)
      if (!photo) continue
      const { scene, sceneScore } = classify(embedding, promptEmbeds)
      photo.scene = scene
      photo.sceneScore = sceneScore
      relabeledPhotos.push(photo)
    }

    await putPhotos(relabeledPhotos)
    if (signal?.aborted) return null
    await setMeta('phaseDone', 2)
    if (signal?.aborted) return null

    return {
      paused: false,
      device: activeDevice,
      sceneGroups: buildSceneGroups(scannedPhotos),
    }
  } finally {
    onModelProgress?.(null)
    onProgressMessage = null
    onDeviceMessage = null
  }
}
