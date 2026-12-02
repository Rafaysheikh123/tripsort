// Group scanned photos by local calendar date and format day labels.

const DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

function localDateKey(ms) {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function localMidnight(ms) {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

// UI shows "Day 1 · 12 Nov 2026"; folder names use "Day 1 - 12 Nov 2026".
export function dayLabel(dayNumber, date, variant = 'ui') {
  const d = date instanceof Date ? date : new Date(date)
  const formatted = DATE_FORMATTER.format(d)
  const sep = variant === 'folder' ? ' - ' : ' · '
  return `Day ${dayNumber}${sep}${formatted}`
}

export function groupPhotosByDay(photos) {
  const sorted = [...photos].sort(
    (a, b) => a.takenAt - b.takenAt || a.path.localeCompare(b.path),
  )

  const groups = []
  let currentKey = null
  let currentGroup = null

  for (const photo of sorted) {
    const key = localDateKey(photo.takenAt)
    if (key !== currentKey) {
      currentKey = key
      currentGroup = {
        day: groups.length + 1,
        date: localMidnight(photo.takenAt),
        dateKey: key,
        photos: [],
      }
      groups.push(currentGroup)
    }
    photo.day = currentGroup.day
    currentGroup.photos.push(photo)
  }

  return { groups, updatedPhotos: sorted }
}
