// Pick a folder, list photos, and write the output folders (File System Access API).
import { dayLabel } from './days.js'
import { placement } from './placement.js'

const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const HEIC_EXTS = new Set(['.heic', '.heif'])
const VIDEO_EXTS = new Set(['.mp4', '.mov'])

const OUTPUT_FOLDER_NAME = 'TripSort Sorted'
const WRITE_CONCURRENCY = 4

function classifyKind(name) {
  const dot = name.lastIndexOf('.')
  if (dot === -1) return 'other'
  const ext = name.slice(dot).toLowerCase()
  if (PHOTO_EXTS.has(ext)) return 'photo'
  if (HEIC_EXTS.has(ext)) return 'heic'
  if (VIDEO_EXTS.has(ext)) return 'video'
  return 'other'
}

// Must be called directly inside a user click handler (no await before it).
export function pickFolder() {
  return window.showDirectoryPicker({ mode: 'readwrite' })
}

export async function ensureReadWritePermission(dirHandle) {
  if (!dirHandle) return false
  if ((await dirHandle.queryPermission({ mode: 'readwrite' })) === 'granted') {
    return true
  }
  return (await dirHandle.requestPermission({ mode: 'readwrite' })) === 'granted'
}

const RESERVED_WINDOWS_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const MAX_FOLDER_NAME_LEN = 100

export function sanitizeFolderName(name) {
  let cleaned = ''
  for (const ch of String(name ?? '')) {
    const code = ch.charCodeAt(0)
    if (code <= 0x1f || code === 0x7f || '\\/:*?"<>|'.includes(ch)) continue
    cleaned += ch
  }
  cleaned = cleaned.trim().replace(/[. ]+$/g, '')
  if (!cleaned) return 'Unnamed'
  if (cleaned === '.' || cleaned === '..' || RESERVED_WINDOWS_NAME.test(cleaned)) {
    cleaned = `${cleaned} folder`
  }
  return cleaned.slice(0, MAX_FOLDER_NAME_LEN).replace(/[. ]+$/g, '') || 'Unnamed'
}

export async function listFiles(dirHandle) {
  const results = []

  async function walk(handle, prefix) {
    for await (const entry of handle.values()) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.kind === 'directory') {
        if (entry.name === OUTPUT_FOLDER_NAME) continue
        await walk(entry, path)
      } else if (entry.kind === 'file') {
        const kind = classifyKind(entry.name)
        if (kind === 'other') continue
        const file = await entry.getFile()
        results.push({
          path,
          name: entry.name,
          handle: entry,
          size: file.size,
          lastModified: file.lastModified,
          kind,
        })
      }
    }
  }

  await walk(dirHandle, '')
  return results
}

async function resolveFileEntry(dirHandle, path) {
  const parts = path.split('/')
  let current = dirHandle
  for (let i = 0; i < parts.length - 1; i++) {
    current = await current.getDirectoryHandle(parts[i])
  }
  const fileName = parts[parts.length - 1]
  const fileHandle = await current.getFileHandle(fileName)
  return { parentHandle: current, fileName, fileHandle }
}

export async function getFileByPath(dirHandle, path) {
  const { fileHandle } = await resolveFileEntry(dirHandle, path)
  return fileHandle.getFile()
}

export function buildOutputPlan({
  allPhotos,
  faces,
  people,
  mode,
  includeDay,
  includeScene,
  includePerson,
  bestPhotos = [],
  includeBest = false,
  placeGroups = [],
  includePlace = false,
}) {
  const tasks = []
  const isMove = mode === 'move'

  const scanned = allPhotos.filter((p) => p.status === 'scanned')
  const unsortedOrVideo = allPhotos.filter((p) => p.status === 'skipped' || p.status === 'error')

  // Build day labels map from normal photos.
  const dayDateByNum = new Map()
  for (const photo of scanned) {
    if (photo.day != null && !dayDateByNum.has(photo.day)) {
      const d = new Date(photo.takenAt)
      dayDateByNum.set(photo.day, new Date(d.getFullYear(), d.getMonth(), d.getDate()))
    }
  }

  // Build recognized people map and normal-photo -> person names map.
  const personNameById = new Map()
  people.forEach((person, idx) => {
    const trimmed = String(person.name || '').trim()
    personNameById.set(person.personId, trimmed || `Person ${idx + 1}`)
  })

  const peopleInPhoto = new Map()
  for (const face of faces) {
    if (face.personId == null) continue
    const personName = personNameById.get(face.personId)
    if (!personName) continue
    let set = peopleInPhoto.get(face.path)
    if (!set) {
      set = new Set()
      peopleInPhoto.set(face.path, set)
    }
    set.add(personName)
  }

  for (const photo of unsortedOrVideo) {
    const folder = photo.status === 'error' ? ['Unsorted'] : photo.kind === 'video' ? ['Videos'] : ['Unsorted']
    tasks.push({
      path: photo.path,
      name: photo.name,
      size: photo.size ?? 0,
      segments: folder,
    })
  }

  for (const photo of scanned) {
    const place = placement(photo)
    if (place === 'duplicate') {
      tasks.push({
        path: photo.path,
        name: photo.name,
        size: photo.size ?? 0,
        segments: ['Duplicates'],
      })
      continue
    }
    if (place === 'blurry') {
      tasks.push({
        path: photo.path,
        name: photo.name,
        size: photo.size ?? 0,
        segments: ['Blurry'],
      })
      continue
    }

    // Normal photo: in Move mode, write only to By Day (one place per file).
    if (isMove || includeDay) {
      const date = dayDateByNum.get(photo.day) ?? new Date(photo.takenAt)
      const folderName = sanitizeFolderName(dayLabel(photo.day ?? 1, date, 'folder'))
      tasks.push({
        path: photo.path,
        name: photo.name,
        size: photo.size ?? 0,
        segments: ['By Day', folderName],
      })
    }

    if (!isMove && includeScene) {
      const sceneName = sanitizeFolderName(photo.scene || 'Other')
      tasks.push({
        path: photo.path,
        name: photo.name,
        size: photo.size ?? 0,
        segments: ['By Scene', sceneName],
      })
    }

    if (!isMove && includePerson) {
      const names = peopleInPhoto.get(photo.path)
      if (names) {
        for (const personName of names) {
          tasks.push({
            path: photo.path,
            name: photo.name,
            size: photo.size ?? 0,
            segments: ['By Person', sanitizeFolderName(personName)],
          })
        }
      }
    }
  }

  // Best 20 and By Place (Phase 7) are extra copies of normal photos, so Copy mode only.
  if (!isMove && includeBest) {
    for (const photo of bestPhotos) {
      tasks.push({ path: photo.path, name: photo.name, size: photo.size ?? 0, segments: ['Best 20'] })
    }
  }
  if (!isMove && includePlace) {
    for (const group of placeGroups) {
      const placeName = sanitizeFolderName(group.title)
      for (const photo of group.photos) {
        tasks.push({
          path: photo.path,
          name: photo.name,
          size: photo.size ?? 0,
          segments: ['By Place', placeName],
        })
      }
    }
  }

  const totalBytes = tasks.reduce((sum, t) => sum + t.size, 0)
  return { tasks, totalBytes }
}

async function getOrCreateDir(rootDir, segments, dirCache, existingFilesCache) {
  const key = segments.join('/')
  if (dirCache.has(key)) {
    return {
      dir: dirCache.get(key),
      existingFiles: existingFilesCache.get(key),
    }
  }

  let current = rootDir
  let runningKey = ''
  for (const seg of segments) {
    const safeSeg = sanitizeFolderName(seg)
    runningKey = runningKey ? `${runningKey}/${safeSeg}` : safeSeg
    if (dirCache.has(runningKey)) {
      current = dirCache.get(runningKey)
    } else {
      current = await current.getDirectoryHandle(safeSeg, { create: true })
      dirCache.set(runningKey, current)
    }
  }

  const existingFiles = new Map()
  for await (const entry of current.values()) {
    if (entry.kind === 'file') {
      const f = await entry.getFile()
      existingFiles.set(entry.name.toLowerCase(), f.size)
    }
  }
  existingFilesCache.set(key, existingFiles)

  return { dir: current, existingFiles }
}

function reserveDestinationName(existingFiles, originalName, sourceSize) {
  const existingSize = existingFiles.get(originalName.toLowerCase())
  if (existingSize !== undefined && existingSize === sourceSize) {
    return { skip: true, destName: originalName }
  }

  const dot = originalName.lastIndexOf('.')
  const base = dot === -1 ? originalName : originalName.slice(0, dot)
  const ext = dot === -1 ? '' : originalName.slice(dot)
  let candidate = originalName
  let n = 2
  while (existingFiles.has(candidate.toLowerCase())) {
    if (existingFiles.get(candidate.toLowerCase()) === sourceSize) {
      return { skip: true, destName: candidate }
    }
    candidate = `${base} (${n})${ext}`
    n += 1
  }
  existingFiles.set(candidate.toLowerCase(), sourceSize)
  return { skip: false, destName: candidate }
}

export async function writeOutput(
  dirHandle,
  tasks,
  {
    mode = 'copy',
    logText = '',
    onProgress,
    signal,
    // Folders created even when empty. A saved search passes [] so it only makes its own folder.
    baseFolders = ['Duplicates', 'Blurry', 'Unsorted', 'Videos'],
  } = {},
) {
  const rootOut = await dirHandle.getDirectoryHandle(OUTPUT_FOLDER_NAME, { create: true })

  for (const baseFolder of baseFolders) {
    await rootOut.getDirectoryHandle(baseFolder, { create: true })
  }

  const dirCache = new Map()
  const existingFilesCache = new Map()
  // Serialize folder handle + unique name reservation so 4 concurrent writers never collide.
  let dirLock = Promise.resolve()
  function allocateDest(segments, originalName, sourceSize) {
    const next = dirLock.then(async () => {
      const { dir, existingFiles } = await getOrCreateDir(
        rootOut,
        segments,
        dirCache,
        existingFilesCache,
      )
      const { skip, destName } = reserveDestinationName(existingFiles, originalName, sourceSize)
      return { dir, skip, destName }
    })
    dirLock = next.catch(() => {})
    return next
  }

  let written = 0
  let alreadyThere = 0
  let nextIndex = 0
  const movedPaths = []
  const failures = []
  const total = tasks.length

  onProgress?.({ done: 0, total })

  async function worker() {
    while (nextIndex < total) {
      if (signal?.aborted) break
      const idx = nextIndex++
      const task = tasks[idx]
      try {
        const { parentHandle, fileName, fileHandle } = await resolveFileEntry(dirHandle, task.path)
        const file = await fileHandle.getFile()
        const { dir, skip, destName } = await allocateDest(task.segments, task.name, file.size)

        if (skip) {
          alreadyThere += 1
        } else {
          const destHandle = await dir.getFileHandle(destName, { create: true })
          await file.stream().pipeTo(await destHandle.createWritable())

          if (mode === 'move') {
            const copied = await destHandle.getFile()
            if (copied.size !== file.size) {
              throw new Error(`Size mismatch after copy (${copied.size} !== ${file.size})`)
            }
            await parentHandle.removeEntry(fileName)
            movedPaths.push(task.path)
          }

          written += 1
        }
      } catch (err) {
        console.error(`Failed to write ${task.path}:`, err)
        failures.push({
          path: task.path,
          dest: `${OUTPUT_FOLDER_NAME}/${task.segments.join('/')}/${task.name}`,
          reason: err?.message || String(err),
        })
      }
      onProgress?.({ done: written + alreadyThere + failures.length, total })
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(WRITE_CONCURRENCY, Math.max(1, total)) }, worker),
  )

  if (logText) {
    try {
      const logHandle = await rootOut.getFileHandle('tripsort-log.txt', { create: true })
      const writable = await logHandle.createWritable()
      await writable.write(logText)
      await writable.close()
    } catch (err) {
      console.error('Failed to write tripsort-log.txt:', err)
    }
  }

  return {
    written,
    alreadyThere,
    movedPaths,
    failures,
    cancelled: Boolean(signal?.aborted),
  }
}
