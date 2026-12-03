// Read photo dates and GPS with exifr.
import exifr from 'exifr'

const EXIF_OPTIONS = {
  pick: [
    'DateTimeOriginal',
    'CreateDate',
    'GPSLatitudeRef',
    'GPSLatitude',
    'GPSLongitudeRef',
    'GPSLongitude',
  ],
}

function toTimestamp(value) {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : null
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : null
  }
  return null
}

// A date in the file name, e.g. IMG-20261113-WA0001.jpg (WhatsApp), 20260105_101500.jpg,
// PXL_20260105_101500123.jpg or "Screenshot 2026-11-14 at 21.27.29.png". The date must not sit
// inside a longer number, so names like motion_photo_1234567890123456789.jpg are ignored.
const NAME_DATE =
  /(?<!\d)(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})(?!\d)(?:[-_ T]?(?:at )?(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2}))?/

export function dateFromFileName(name) {
  const match = NAME_DATE.exec(name)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  // Names with only a date (WhatsApp) get 12:00 noon, so the day never shifts.
  const [hour, minute, second] = match[4] ? [match[4], match[5], match[6]].map(Number) : [12, 0, 0]
  if (hour > 23 || minute > 59 || second > 59) return null

  const date = new Date(year, month - 1, day, hour, minute, second)
  // Rejects impossible dates such as month 13 or 31 February (they roll over to another month).
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null
  }
  // A date in the future is a random number, not when the photo was taken.
  if (date.getTime() > Date.now() + 24 * 60 * 60 * 1000) return null
  return date.getTime()
}

// Date order: EXIF date taken, then a date in the file name, then the file's modified time.
function fallbackDate(file) {
  const nameMs = dateFromFileName(file.name || '')
  if (nameMs !== null) return { takenAt: nameMs, dateSource: 'filename' }
  const modified = Number.isFinite(file.lastModified) ? file.lastModified : Date.now()
  return { takenAt: modified, dateSource: 'file' }
}

export async function readDateAndGps(file) {
  try {
    const data = await exifr.parse(file, EXIF_OPTIONS)
    const exifMs = toTimestamp(data?.DateTimeOriginal) ?? toTimestamp(data?.CreateDate)
    const hasGps =
      typeof data?.latitude === 'number' &&
      Number.isFinite(data.latitude) &&
      typeof data?.longitude === 'number' &&
      Number.isFinite(data.longitude)
    const gps = hasGps ? { lat: data.latitude, lon: data.longitude } : null

    if (exifMs !== null) return { takenAt: exifMs, gps, dateSource: 'exif' }
    return { ...fallbackDate(file), gps }
  } catch {
    return { ...fallbackDate(file), gps: null }
  }
}
