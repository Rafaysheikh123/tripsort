// IndexedDB wrapper (idb) for the "tripsort" database.
import { openDB } from 'idb'

const DB_NAME = 'tripsort'
const DB_VERSION = 1
const ALL_STORES = ['photos', 'thumbs', 'embeddings', 'faces', 'people', 'meta']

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

export async function setMeta(name, value) {
  const db = await getDB()
  return db.put('meta', value, name)
}

export async function getMeta(name) {
  const db = await getDB()
  return db.get('meta', name)
}

export async function clearAll() {
  const db = await getDB()
  const tx = db.transaction(ALL_STORES, 'readwrite')
  for (const storeName of ALL_STORES) {
    tx.objectStore(storeName).clear()
  }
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
