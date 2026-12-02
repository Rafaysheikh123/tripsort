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

export async function readDateAndGps(file) {
  const fallbackDate = Number.isFinite(file.lastModified) ? file.lastModified : Date.now()

  try {
    const data = await exifr.parse(file, EXIF_OPTIONS)
    const exifMs = toTimestamp(data?.DateTimeOriginal) ?? toTimestamp(data?.CreateDate)
    const hasGps =
      typeof data?.latitude === 'number' &&
      Number.isFinite(data.latitude) &&
      typeof data?.longitude === 'number' &&
      Number.isFinite(data.longitude)

    return {
      takenAt: exifMs ?? fallbackDate,
      gps: hasGps ? { lat: data.latitude, lon: data.longitude } : null,
      dateSource: exifMs !== null ? 'exif' : 'file',
    }
  } catch {
    return {
      takenAt: fallbackDate,
      gps: null,
      dateSource: 'file',
    }
  }
}
