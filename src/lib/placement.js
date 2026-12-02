// Single source of truth for where a scanned photo belongs.
export function placement(photo) {
  if (photo.dupGroup != null && !photo.isBestInDup) return 'duplicate'
  if (photo.isBlurry) return 'blurry'
  return 'normal'
}
