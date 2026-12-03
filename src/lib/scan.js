// Folder scan loop: reads EXIF + thumbnails in batches of 32 with resume and pause.
import { groupPhotosByDay } from './days.js'
import {
  clearAll,
  deletePhotoData,
  getAllPhotos,
  putPhotos,
  putThumbs,
  replacePeople,
  setMeta,
} from './db.js'
import { createEtaTracker } from './eta.js'
import { readDateAndGps } from './exif.js'
import { listFiles } from './fs.js'
import { makeThumb } from './thumbs.js'

const BATCH_SIZE = 32
const CONCURRENCY = 4

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let nextIndex = 0

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++
      results[index] = await fn(items[index], index)
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, worker)
  await Promise.all(workers)
  return results
}

function makePhotoRecord(entry, overrides) {
  return {
    path: entry.path,
    name: entry.name,
    size: entry.size,
    lastModified: entry.lastModified,
    kind: entry.kind,
    takenAt: null,
    gps: null,
    dateSource: null,
    day: null,
    scene: null,
    sceneScore: null,
    sharpness: null,
    isBlurry: null,
    blurOverride: null,
    dupGroup: null,
    isBestInDup: null,
    faceIds: null,
    status: 'skipped',
    ...overrides,
  }
}

function sameFile(prev, entry) {
  return (
    prev &&
    prev.size === entry.size &&
    prev.lastModified === entry.lastModified &&
    (prev.status === 'scanned' || prev.status === 'skipped' || prev.status === 'error')
  )
}

export async function scanFolder(
  dirHandle,
  { resume = false, onProgress, shouldPause, signal } = {},
) {
  let existingByPath = new Map()
  if (!resume) {
    await clearAll()
    if (signal?.aborted) return null
    await setMeta('folderName', dirHandle.name)
    await setMeta('dirHandle', dirHandle)
    await setMeta('lastBatchIndex', -1)
    await setMeta('phaseDone', 0)
  } else {
    const existing = await getAllPhotos()
    existingByPath = new Map(existing.map((p) => [p.path, p]))
  }

  const counts = { photos: 0, heic: 0, videos: 0, errors: 0 }

  onProgress?.({
    stage: 'listing',
    done: 0,
    total: 0,
    progressText: 'Reading folder…',
    counts: { ...counts },
  })

  const entries = await listFiles(dirHandle)
  if (signal?.aborted) return null

  const todoPhotos = []
  const newSkippedRecords = []
  const scannedRecords = []
  const changedPaths = []
  const listedPaths = new Set()
  let totalPhotos = 0

  for (const entry of entries) {
    listedPaths.add(entry.path)
    const prev = existingByPath.get(entry.path)
    if (entry.kind === 'photo') {
      totalPhotos += 1
      if (resume && sameFile(prev, entry)) {
        if (prev.status === 'scanned') {
          counts.photos += 1
          scannedRecords.push(prev)
        } else if (prev.status === 'error') {
          counts.errors += 1
        }
      } else {
        if (resume && prev) changedPaths.push(entry.path)
        todoPhotos.push(entry)
      }
    } else if (entry.kind === 'heic' || entry.kind === 'video') {
      if (entry.kind === 'heic') counts.heic += 1
      else counts.videos += 1
      if (!(resume && sameFile(prev, entry))) {
        if (resume && prev) changedPaths.push(entry.path)
        newSkippedRecords.push(makePhotoRecord(entry, { status: 'skipped' }))
      }
    }
  }

  if (resume) {
    const removedPaths = []
    for (const oldPath of existingByPath.keys()) {
      if (!listedPaths.has(oldPath)) removedPaths.push(oldPath)
    }

    let deletedFaces = 0
    if (removedPaths.length > 0) {
      deletedFaces += await deletePhotoData(removedPaths, { includePhotoAndThumb: true })
    }
    if (changedPaths.length > 0) {
      deletedFaces += await deletePhotoData(changedPaths, { includePhotoAndThumb: false })
    }
    if (deletedFaces > 0) {
      await replacePeople([])
    }
    if (removedPaths.length > 0 || changedPaths.length > 0) {
      console.log(
        `Resume cleanup: removed ${removedPaths.length} deleted files, cleared ${changedPaths.length} changed files (${deletedFaces} old faces removed)`,
      )
    }
    if (signal?.aborted) return null
  }

  await putPhotos(newSkippedRecords)
  if (signal?.aborted) return null
  await setMeta('totalPhotos', totalPhotos)
  if (signal?.aborted) return null

  const alreadyDone = counts.photos + counts.errors
  const eta = createEtaTracker(totalPhotos)

  onProgress?.({
    stage: 'scanning',
    done: alreadyDone,
    total: totalPhotos,
    progressText: eta.format(alreadyDone),
    counts: { ...counts },
  })

  if (shouldPause?.()) {
    return {
      paused: true,
      folderName: dirHandle.name,
      groups: [],
      counts,
    }
  }

  for (let batchIndex = 0, start = 0; start < todoPhotos.length; batchIndex += 1, start += BATCH_SIZE) {
    if (signal?.aborted) return null
    if (shouldPause?.()) {
      return {
        paused: true,
        folderName: dirHandle.name,
        groups: [],
        counts,
      }
    }

    const batchStart = performance.now()
    const batch = todoPhotos.slice(start, start + BATCH_SIZE)
    const processed = await mapLimit(batch, CONCURRENCY, async (entry) => {
      if (signal?.aborted) return null
      try {
        const file = await entry.handle.getFile()
        const { takenAt, gps, dateSource } = await readDateAndGps(file)
        const thumb = await makeThumb(file)
        return {
          record: makePhotoRecord(entry, {
            takenAt,
            gps,
            dateSource,
            status: 'scanned',
          }),
          thumb,
        }
      } catch (err) {
        console.error(`Failed to scan ${entry.path}:`, err)
        return {
          record: makePhotoRecord(entry, { status: 'error' }),
          thumb: null,
        }
      }
    })

    if (signal?.aborted) return null

    const batchRecords = []
    const batchThumbs = []

    for (const item of processed) {
      if (!item) continue
      batchRecords.push(item.record)
      if (item.record.status === 'scanned') {
        counts.photos += 1
        scannedRecords.push(item.record)
        if (item.thumb) batchThumbs.push([item.record.path, item.thumb])
      } else {
        counts.errors += 1
      }
    }

    await putPhotos(batchRecords)
    if (signal?.aborted) return null
    await putThumbs(batchThumbs)
    if (signal?.aborted) return null
    await setMeta('lastBatchIndex', batchIndex)
    if (signal?.aborted) return null

    const done = counts.photos + counts.errors
    const batchMs = performance.now() - batchStart
    onProgress?.({
      stage: 'scanning',
      done,
      total: totalPhotos,
      progressText: eta.recordBatch(batch.length, batchMs, done),
      counts: { ...counts },
      // A few paths from this batch, so the Scanning screen can show the real thumbnails.
      recent: batchThumbs.slice(0, 8).map(([path]) => path),
    })

    if (shouldPause?.()) {
      return {
        paused: true,
        folderName: dirHandle.name,
        groups: [],
        counts,
      }
    }
  }

  if (signal?.aborted) return null

  onProgress?.({
    stage: 'grouping',
    done: totalPhotos,
    total: totalPhotos,
    progressText: 'Grouping photos by day…',
    counts: { ...counts },
  })

  const { groups, updatedPhotos } = groupPhotosByDay(scannedRecords)
  await putPhotos(updatedPhotos)

  if (signal?.aborted) return null

  return {
    paused: false,
    folderName: dirHandle.name,
    groups,
    counts,
  }
}
