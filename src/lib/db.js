// IndexedDB wrapper (idb) for the "tripsort" database.
import { openDB } from 'idb'

const DB_NAME = 'tripsort'
const DB_VERSION = 2
const ALL_STORES = ['photos', 'thumbs', 'embeddings', 'faces', 'people', 'meta', 'ai']

let dbPromise = null

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'path' })
        }
        if (!db.objectStoreNames.contains('thumbs')) {
          db.createObjectStore('thumbs')
        }
        if (!db.objectStoreNames.contains('embeddings')) {
          db.createObjectStore('embeddings')
        }
        if (!db.objectStoreNames.contains('faces')) {
          const faces = db.createObjectStore('faces', { keyPath: 'faceId' })
          faces.createIndex('path', 'path')
        }
        if (!db.objectStoreNames.contains('people')) {
          db.createObjectStore('people', { keyPath: 'personId' })
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta')
        }
        // Gemini answers, key = "task|path" (version 2), so nothing is ever sent twice.
        if (!db.objectStoreNames.contains('ai')) {
          db.createObjectStore('ai')
        }
      },
    })
  }
  return dbPromise
}

export async function putPhotos(photos) {
  if (!photos.length) return
  const db = await getDB()
  const tx = db.transaction('photos', 'readwrite')
  for (const photo of photos) {
    tx.store.put(photo)
  }
  await tx.done
}

// Writes only the named fields onto each saved photo, so a newer value saved by another pass
// (for example faceIds from the face pass) is never overwritten by an older copy in memory.
export async function patchPhotos(photos, fields) {
  if (!photos.length) return
  const db = await getDB()
  const tx = db.transaction('photos', 'readwrite')
  for (const photo of photos) {
    const saved = await tx.store.get(photo.path)
    if (!saved) continue
    for (const field of fields) saved[field] = photo[field]
    await tx.store.put(saved)
  }
  await tx.done
}

export async function getPhoto(path) {
  const db = await getDB()
  return db.get('photos', path)
}

export async function getAllPhotos() {
  const db = await getDB()
  return db.getAll('photos')
}

export async function putThumb(path, blob) {
  const db = await getDB()
  return db.put('thumbs', blob, path)
}

export async function putThumbs(entries) {
  if (!entries.length) return
  const db = await getDB()
  const tx = db.transaction('thumbs', 'readwrite')
  for (const [path, blob] of entries) {
    tx.store.put(blob, path)
  }
  await tx.done
}

export async function getThumb(path) {
  const db = await getDB()
  return db.get('thumbs', path)
}

export async function putEmbeddings(entries) {
  if (!entries.length) return
  embeddingMapPromise = null
  const db = await getDB()
  const tx = db.transaction('embeddings', 'readwrite')
  for (const [path, embedding] of entries) {
    tx.store.put(embedding, path)
  }
  await tx.done
}

export async function getEmbedding(path) {
  const db = await getDB()
  return db.get('embeddings', path)
}

export async function getEmbeddingKeys() {
  const db = await getDB()
  return db.getAllKeys('embeddings')
}

export async function getAllEmbeddings() {
  const db = await getDB()
  const tx = db.transaction('embeddings', 'readonly')
  const entries = []
  let cursor = await tx.store.openCursor()
  while (cursor) {
    entries.push([cursor.key, cursor.value])
    cursor = await cursor.continue()
  }
  return entries
}

// All photo embeddings in one Map (path -> Float32Array), read once for search and Best 20.
// The copy is dropped whenever embeddings are written or deleted.
let embeddingMapPromise = null

export function getEmbeddingMap() {
  if (!embeddingMapPromise) {
    embeddingMapPromise = getAllEmbeddings().then((entries) => new Map(entries))
  }
  return embeddingMapPromise
}

export async function setMeta(name, value) {
  const db = await getDB()
  return db.put('meta', value, name)
}

export async function getMeta(name) {
  const db = await getDB()
  return db.get('meta', name)
}

export async function clearAll() {
  embeddingMapPromise = null
  const db = await getDB()
  // Place names belong to map coordinates, not to a folder, so they survive a fresh start.
  const placeNames = await db.get('meta', 'placeNames')
  // The chosen AI mode and Gemini tasks belong to this scan's settings, set before the scan clears.
  const mode = await db.get('meta', 'mode')
  const geminiTasks = await db.get('meta', 'geminiTasks')
  const tx = db.transaction(ALL_STORES, 'readwrite')
  for (const storeName of ALL_STORES) {
    tx.objectStore(storeName).clear()
  }
  if (placeNames) tx.objectStore('meta').put(placeNames, 'placeNames')
  if (mode) tx.objectStore('meta').put(mode, 'mode')
  if (geminiTasks) tx.objectStore('meta').put(geminiTasks, 'geminiTasks')
  await tx.done
}

export async function putFaces(faces) {
  if (!faces.length) return
  const db = await getDB()
  const tx = db.transaction('faces', 'readwrite')
  for (const face of faces) {
    tx.store.put(face)
  }
  await tx.done
}

export async function getAllFaces() {
  const db = await getDB()
  return db.getAll('faces')
}

export async function getAllFaceMeta() {
  const db = await getDB()
  const tx = db.transaction('faces', 'readonly')
  const meta = []
  let cursor = await tx.store.openCursor()
  while (cursor) {
    const f = cursor.value
    meta.push({
      faceId: f.faceId,
      path: f.path,
      box: f.box,
      score: f.score,
      personId: f.personId,
      manual: Boolean(f.manual),
    })
    cursor = await cursor.continue()
  }
  return meta
}

export async function getFaceCropsByIds(faceIds) {
  if (!faceIds.length) return new Map()
  const db = await getDB()
  const tx = db.transaction('faces', 'readonly')
  const crops = new Map()
  await Promise.all(
    faceIds.map(async (faceId) => {
      const f = await tx.store.get(faceId)
      if (f?.crop) crops.set(faceId, f.crop)
    }),
  )
  return crops
}

export async function updateFaceAssignments(updates) {
  if (!updates.length) return
  const db = await getDB()
  const tx = db.transaction('faces', 'readwrite')
  for (const { faceId, personId, manual } of updates) {
    const existing = await tx.store.get(faceId)
    if (!existing) continue
    existing.personId = personId
    if (manual !== undefined) existing.manual = manual
    tx.store.put(existing)
  }
  await tx.done
}

export async function putPeople(people) {
  if (!people.length) return
  const db = await getDB()
  const tx = db.transaction('people', 'readwrite')
  for (const person of people) {
    tx.store.put(person)
  }
  await tx.done
}

export async function replacePeople(people) {
  const db = await getDB()
  const tx = db.transaction('people', 'readwrite')
  tx.store.clear()
  for (const person of people) {
    tx.store.put(person)
  }
  await tx.done
}

export async function getAllPeople() {
  const db = await getDB()
  return db.getAll('people')
}

export async function deletePhotoData(paths, { includePhotoAndThumb = true } = {}) {
  if (!paths.length) return 0
  embeddingMapPromise = null
  const db = await getDB()
  const tx = db.transaction(['photos', 'thumbs', 'embeddings', 'faces'], 'readwrite')
  const photosStore = tx.objectStore('photos')
  const thumbsStore = tx.objectStore('thumbs')
  const embeddingsStore = tx.objectStore('embeddings')
  const facesStore = tx.objectStore('faces')
  const facePathIndex = facesStore.index('path')

  let deletedFaces = 0
  for (const path of paths) {
    if (includePhotoAndThumb) {
      photosStore.delete(path)
      thumbsStore.delete(path)
    }
    embeddingsStore.delete(path)
    const faceKeys = await facePathIndex.getAllKeys(path)
    for (const faceId of faceKeys) {
      facesStore.delete(faceId)
      deletedFaces += 1
    }
  }
  await tx.done
  return deletedFaces
}

// ---------- Gemini answers ("ai" store) ----------
export function aiKey(task, path) {
  return `${task}|${path}`
}

// Every saved answer for one task, as a Map path -> answer.
export async function getAiAnswers(task) {
  const db = await getDB()
  const range = IDBKeyRange.bound(`${task}|`, `${task}|\uffff`)
  const [keys, values] = await Promise.all([db.getAllKeys('ai', range), db.getAll('ai', range)])
  return new Map(keys.map((key, i) => [key.slice(task.length + 1), values[i]]))
}

export async function putAiAnswers(task, entries) {
  if (!entries.length) return
  const db = await getDB()
  const tx = db.transaction('ai', 'readwrite')
  for (const [path, answer] of entries) tx.store.put({ ...answer, at: Date.now() }, aiKey(task, path))
  await tx.done
}

export async function clearAiAnswers(task) {
  const db = await getDB()
  await db.delete('ai', IDBKeyRange.bound(`${task}|`, `${task}|\uffff`))
}
