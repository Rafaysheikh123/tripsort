// Face detection and DBSCAN person clustering pass (Phase 4).
import { DEFAULT_FACE_EPS, FACE_METRIC } from './cluster.js'
import {
  getAllFaceMeta,
  getAllFaces,
  getAllPeople,
  getAllPhotos,
  getMeta,
  putFaces,
  putPhotos,
  replacePeople,
  setMeta,
  updateFaceAssignments,
} from './db.js'
import { createEtaTracker } from './eta.js'
import { getFileByPath } from './fs.js'
import { placement } from './placement.js'

const BATCH_SIZE = 32
const EXCLUDED_SCENES = new Set(['Screenshot', 'Document'])

let faceWorker = null
let nextId = 1
const pending = new Map()

function getFaceWorker() {
  if (!faceWorker) {
    faceWorker = new Worker(new URL('../workers/face.worker.js', import.meta.url), {
      type: 'module',
    })
    faceWorker.onmessage = (event) => {
      const data = event.data
      const entry = pending.get(data.id)
      if (!entry) return
      pending.delete(data.id)
      if (data.ok) entry.resolve(data.result)
      else entry.reject(new Error(data.error || 'Face worker error'))
    }
    faceWorker.onerror = (event) => {
      const err = new Error(event.message || 'Face worker crashed')
      for (const entry of pending.values()) entry.reject(err)
      pending.clear()
      faceWorker.terminate()
      faceWorker = null
    }
  }
  return faceWorker
}

function callFaceWorker(type, payload, transfer = []) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    getFaceWorker().postMessage({ id, type, payload }, transfer)
  })
}

export async function clusterStoredFaces(eps = DEFAULT_FACE_EPS, { signal } = {}) {
  const allFaces = await getAllFaces()
  if (signal?.aborted) return null

  const autoFaces = allFaces.filter((f) => !f.manual && f.embedding)
  const faceById = new Map(allFaces.map((f) => [f.faceId, f]))

  const workerFaces = []
  const transfer = []
  for (const face of autoFaces) {
    const emb = new Float32Array(face.embedding)
    transfer.push(emb.buffer)
    workerFaces.push({ faceId: face.faceId, embedding: emb })
  }

  const { clusters, noise } = await callFaceWorker(
    'cluster',
    { faces: workerFaces, eps },
    transfer,
  )
  if (signal?.aborted) return null

  const sortedClusters = [...clusters].sort((a, b) => b.length - a.length)
  const people = []
  const assignmentUpdates = []

  sortedClusters.forEach((faceIds, idx) => {
    const personId = `person-${idx + 1}`
    let bestFace = faceById.get(faceIds[0])
    for (const faceId of faceIds) {
      const f = faceById.get(faceId)
      if (!f) continue
      assignmentUpdates.push({ faceId, personId })
      if ((f.score ?? 0) > (bestFace?.score ?? -1)) {
        bestFace = f
      }
    }
    people.push({
      personId,
      name: `Person ${idx + 1}`,
      coverFaceId: bestFace?.faceId || faceIds[0],
      faceCount: faceIds.length,
    })
  })

  for (const faceId of noise) {
    assignmentUpdates.push({ faceId, personId: null })
  }

  await updateFaceAssignments(assignmentUpdates)
  if (signal?.aborted) return null
  await replacePeople(people)
  if (signal?.aborted) return null
  await setMeta('faceEps', eps)
  await setMeta('faceMetric', FACE_METRIC)
  await setMeta('facesEdited', false)
  if (signal?.aborted) return null

  const faceMeta = await getAllFaceMeta()
  return {
    faces: faceMeta,
    people,
    faceEps: eps,
    facesEdited: false,
  }
}

export function buildPeopleViewData(photos, faceMeta, people) {
  const normalPhotoByPath = new Map()
  for (const photo of photos) {
    if (photo.status === 'scanned' && placement(photo) === 'normal') {
      normalPhotoByPath.set(photo.path, photo)
    }
  }

  const facesByPerson = new Map()
  const unknownFaces = []

  for (const face of faceMeta) {
    if (face.personId == null) {
      if (normalPhotoByPath.has(face.path)) unknownFaces.push(face)
    } else {
      let list = facesByPerson.get(face.personId)
      if (!list) {
        list = []
        facesByPerson.set(face.personId, list)
      }
      list.push(face)
    }
  }

  const orderedPeople = [...people].sort(
    (a, b) => b.faceCount - a.faceCount || a.name.localeCompare(b.name, undefined, { numeric: true }),
  )

  const cards = orderedPeople.map((person) => {
    const personFaces = facesByPerson.get(person.personId) || []
    const seenPhotos = new Map()
    for (const face of personFaces) {
      const photo = normalPhotoByPath.get(face.path)
      if (photo && !seenPhotos.has(photo.path)) {
        seenPhotos.set(photo.path, photo)
      }
    }
    const groupPhotos = [...seenPhotos.values()].sort(
      (a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path),
    )

    return {
      person,
      faces: personFaces,
      photos: groupPhotos,
    }
  })

  const unknownPhotoMap = new Map()
  for (const face of unknownFaces) {
    const photo = normalPhotoByPath.get(face.path)
    if (photo && !unknownPhotoMap.has(photo.path)) {
      unknownPhotoMap.set(photo.path, photo)
    }
  }
  const unknownPhotos = [...unknownPhotoMap.values()].sort(
    (a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path),
  )

  return { cards, unknownPhotos, unknownFaceCount: unknownFaces.length }
}

export async function runFacePass(
  dirHandle,
  { onProgress, onBackend, shouldPause, signal } = {},
) {
  const allPhotos = await getAllPhotos()
  if (signal?.aborted) return null

  const allCandidates = allPhotos.filter(
    (p) =>
      p.status === 'scanned' &&
      placement(p) === 'normal' &&
      !EXCLUDED_SCENES.has(p.scene),
  )
  const eligible = allCandidates.filter((p) => p.faceIds == null)

  // A saved eps and manual edits only apply to faces already grouped with cosine similarity.
  const sameMetric = (await getMeta('faceMetric')) === FACE_METRIC
  const savedEps = sameMetric ? await getMeta('faceEps') : null
  const eps = typeof savedEps === 'number' ? savedEps : DEFAULT_FACE_EPS
  const savedEdited = sameMetric && Boolean(await getMeta('facesEdited'))

  if (eligible.length > 0 && dirHandle) {
    onProgress?.({
      stage: 'loading-model',
      done: 0,
      total: allCandidates.length,
      progressText: 'Loading Human face model…',
    })

    const { backend } = await callFaceWorker('init')
    onBackend?.(backend)
    if (signal?.aborted) return null

    const total = allCandidates.length
    const alreadyDone = total - eligible.length
    const eta = createEtaTracker(total)

    onProgress?.({
      stage: 'detecting',
      done: alreadyDone,
      total,
      progressText: eta.format(alreadyDone),
    })

    for (let start = 0; start < eligible.length; start += BATCH_SIZE) {
      if (signal?.aborted) return null
      if (shouldPause?.()) {
        return { paused: true, faces: null, people: null, faceEps: eps, facesEdited: savedEdited }
      }

      const batchStart = performance.now()
      const batch = eligible.slice(start, start + BATCH_SIZE)
      const fileItems = (
        await Promise.all(
          batch.map(async (photo) => {
            try {
              const file = await getFileByPath(dirHandle, photo.path)
              return { path: photo.path, file }
            } catch (err) {
              console.warn(`Could not read file for face scan ${photo.path}:`, err)
              return null
            }
          }),
        )
      ).filter(Boolean)

      if (signal?.aborted) return null

      const detected = fileItems.length > 0 ? await callFaceWorker('detect', fileItems) : []
      if (signal?.aborted) return null

      const detectedMap = new Map(detected.map((d) => [d.path, d.faces]))
      const batchFaces = []
      const updatedPhotos = []

      for (const photo of batch) {
        const faces = detectedMap.get(photo.path) || []
        const faceIds = []
        faces.forEach((f, idx) => {
          const faceId = `${photo.path}#${idx}`
          faceIds.push(faceId)
          batchFaces.push({
            faceId,
            path: photo.path,
            box: f.box,
            crop: f.crop,
            score: f.score,
            embedding: f.embedding,
            personId: null,
            manual: false,
          })
        })
        photo.faceIds = faceIds
        updatedPhotos.push(photo)
      }

      await putFaces(batchFaces)
      if (signal?.aborted) return null
      await putPhotos(updatedPhotos)
      if (signal?.aborted) return null

      const done = alreadyDone + start + batch.length
      const batchMs = performance.now() - batchStart
      onProgress?.({
        stage: 'detecting',
        done,
        total,
        progressText: eta.recordBatch(batch.length, batchMs, done),
      })

      if (shouldPause?.()) {
        return { paused: true, faces: null, people: null, faceEps: eps, facesEdited: savedEdited }
      }
    }
  }

  if (signal?.aborted) return null

  let faceMeta
  let people
  let facesEdited = savedEdited

  if (!savedEdited) {
    onProgress?.({
      stage: 'clustering',
      done: allCandidates.length,
      total: allCandidates.length,
      progressText: 'Grouping faces into people…',
    })
    const clustered = await clusterStoredFaces(eps, { signal })
    if (!clustered || signal?.aborted) return null
    faceMeta = clustered.faces
    people = clustered.people
    facesEdited = clustered.facesEdited
  } else {
    faceMeta = await getAllFaceMeta()
    people = await getAllPeople()
  }

  await setMeta('phaseDone', 4)
  if (signal?.aborted) return null

  return {
    paused: false,
    faces: faceMeta,
    people,
    faceEps: eps,
    facesEdited,
  }
}
