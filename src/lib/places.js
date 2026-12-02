// Sort by place (Phase 7c): photos grouped by GPS cells of about 1 km, named only on request.
import { getMeta, setMeta } from './db.js'
import { placement } from './placement.js'

export const UNKNOWN_PLACE = 'Unknown place'
// OpenStreetMap Nominatim: free, no key, allows browser calls. Its usage policy allows at most
// 1 request per second, asks apps to cache results, and requires the OpenStreetMap credit line.
const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse'
const REQUEST_GAP_MS = 1100
// Time of the last request, kept between runs so Stop + Look up again still waits.
let lastRequestAt = 0

// Rounding latitude and longitude to 2 decimals gives cells of about 1 km, e.g. "24.81,67.03".
export function cellKey(gps) {
  if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lon)) return null
  return `${gps.lat.toFixed(2)},${gps.lon.toFixed(2)}`
}

function cellTitle(cell, placeNames) {
  if (!cell) return UNKNOWN_PLACE
  return placeNames[cell] || `Near ${cell.replace(',', ', ')}`
}

// Groups of normally sorted photos by place. Cells that got the same name are one group, and
// photos without GPS go to "Unknown place", which is listed last.
export function buildPlaceGroups(photos, placeNames = {}) {
  const byTitle = new Map()
  for (const photo of photos) {
    if (photo.status !== 'scanned' || placement(photo) !== 'normal') continue
    const cell = cellKey(photo.gps)
    const title = cellTitle(cell, placeNames)
    let group = byTitle.get(title)
    if (!group) {
      group = { key: title, title, cells: [], photos: [] }
      byTitle.set(title, group)
    }
    if (cell && !group.cells.includes(cell)) group.cells.push(cell)
    group.photos.push(photo)
  }

  const groups = [...byTitle.values()]
  for (const group of groups) {
    group.photos.sort((a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path))
  }
  return groups.sort(
    (a, b) =>
      (a.title === UNKNOWN_PLACE) - (b.title === UNKNOWN_PLACE) ||
      b.photos.length - a.photos.length ||
      a.title.localeCompare(b.title),
  )
}

// Cells that have photos but no looked-up name yet.
export function cellsWithoutNames(groups, placeNames) {
  const cells = []
  for (const group of groups) {
    for (const cell of group.cells) {
      if (!(cell in placeNames)) cells.push(cell)
    }
  }
  return cells
}

export async function loadPlaceNames() {
  return (await getMeta('placeNames')) || {}
}

// "Clifton, Karachi": the local area plus the town or city from the OpenStreetMap address.
export function placeLabel(result) {
  const a = result?.address
  if (!a) return null
  const local =
    a.suburb || a.neighbourhood || a.quarter || a.village || a.hamlet || a.town || a.city_district
  const city = a.city || a.town || a.village || a.municipality || a.county || a.state
  const parts = [...new Set([local, city].filter(Boolean))]
  return parts.length ? parts.join(', ') : result.name || null
}

function wait(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

// Opt-in network step: one reverse-geocoding request per cell, sending only the rounded
// coordinates, at most 1 per second. Names (and "no name here") are cached in IndexedDB.
export async function lookUpPlaceNames(cells, { onNames, onProgress, signal } = {}) {
  const names = { ...(await loadPlaceNames()) }
  const todo = [...new Set(cells)].filter((cell) => !(cell in names))
  let done = 0
  let failedInARow = 0
  onProgress?.({ done, total: todo.length })

  for (const cell of todo) {
    if (signal?.aborted) break
    await wait(Math.max(0, lastRequestAt + REQUEST_GAP_MS - Date.now()), signal)
    if (signal?.aborted) break

    const [lat, lon] = cell.split(',')
    const url = `${NOMINATIM_REVERSE_URL}?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&accept-language=en`
    lastRequestAt = Date.now()
    try {
      const res = await fetch(url, { signal })
      if (res.status === 429 || res.status === 403) {
        return { names, done, error: 'OpenStreetMap asked TripSort to slow down. Try again later.' }
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      // A point with no address (for example at sea) is saved as null so it is not asked again.
      names[cell] = placeLabel(await res.json())
      await setMeta('placeNames', names)
      onNames?.({ ...names })
      failedInARow = 0
    } catch (err) {
      if (signal?.aborted) break
      failedInARow += 1
      if (failedInARow >= 3) {
        return { names, done, error: `Could not reach OpenStreetMap (${err.message}).` }
      }
    }
    done += 1
    onProgress?.({ done, total: todo.length })
  }

  return { names, done, error: null }
}
