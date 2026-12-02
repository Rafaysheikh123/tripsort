// Pick a folder, list photos, and write the output folders (File System Access API).

const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const HEIC_EXTS = new Set(['.heic', '.heif'])
const VIDEO_EXTS = new Set(['.mp4', '.mov'])

const OUTPUT_FOLDER_NAME = 'TripSort Sorted'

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

export async function getFileByPath(dirHandle, path) {
  const parts = path.split('/')
  let current = dirHandle
  for (let i = 0; i < parts.length - 1; i++) {
    current = await current.getDirectoryHandle(parts[i])
  }
  const fileHandle = await current.getFileHandle(parts[parts.length - 1])
  return fileHandle.getFile()
}
