// Folder scan loop: reads EXIF + thumbnails in batches of 32 and saves to IndexedDB.
import { clearAll, putPhotos, putThumbs, setMeta } from './db.js'
import { groupPhotosByDay } from './days.js'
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

function formatProgressText(done, total, elapsedMs) {
  const countPart = `${done.toLocaleString()} / ${total.toLocaleString()}`
  if (done === 0 || elapsedMs <= 0) {
    return `${countPart} · estimating…`
  }
  const avgMsPerPhoto = elapsedMs / done
  const remainingMs = avgMsPerPhoto * (total - done)
  if (remainingMs < 60_000) {
    const secs = Math.max(1, Math.round(remainingMs / 1000))
    return `${countPart} · about ${secs} sec left`
  }
  const mins = Math.max(1, Math.round(remainingMs / 60_000))
  return `${countPart} · about ${mins} min left`
}

export async function scanFolder(dirHandle, { onProgress, signal } = {}) {
  await clearAll()
  if (signal?.aborted) return null

  await setMeta('folderName', dirHandle.name)
  await setMeta('dirHandle', dirHandle)
  await setMeta('lastBatchIndex', -1)
  await setMeta('phaseDone', 0)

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

  const photoEntries = []
  const skippedRecords = []

  for (const entry of entries) {
    if (entry.kind === 'photo') {
      photoEntries.push(entry)
    } else if (entry.kind === 'heic' || entry.kind === 'video') {
      if (entry.kind === 'heic') counts.heic += 1
      else counts.videos += 1
      skippedRecords.push(makePhotoRecord(entry, { status: 'skipped' }))
    }
  }

  await putPhotos(skippedRecords)
  if (signal?.aborted) return null
  await setMeta('totalPhotos', photoEntries.length)
  if (signal?.aborted) return null

  const total = photoEntries.length
  onProgress?.({
    stage: 'scanning',
    done: 0,
    total,
    progressText: formatProgressText(0, total, 0),
    counts: { ...counts },
  })

  const scannedRecords = []
  const scanStart = performance.now()

  for (let batchIndex = 0, start = 0; start < total; batchIndex += 1, start += BATCH_SIZE) {
    if (signal?.aborted) return null

    const batch = photoEntries.slice(start, start + BATCH_SIZE)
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

    const done = start + batch.length
    const elapsedMs = performance.now() - scanStart
    onProgress?.({
      stage: 'scanning',
      done,
      total,
      progressText: formatProgressText(done, total, elapsedMs),
      counts: { ...counts },
    })
  }

  if (signal?.aborted) return null

  onProgress?.({
    stage: 'grouping',
    done: total,
    total,
    progressText: 'Grouping photos by day…',
    counts: { ...counts },
  })

  const { groups, updatedPhotos } = groupPhotosByDay(scannedRecords)
  await putPhotos(updatedPhotos)
  if (signal?.aborted) return null
  await setMeta('phaseDone', 1)

  if (signal?.aborted) return null

  return {
    folderName: dirHandle.name,
    groups,
    counts,
  }
}
