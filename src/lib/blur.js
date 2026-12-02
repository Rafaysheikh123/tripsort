// Laplacian variance blur score on a grayscale thumbnail.

// The thumbnail is split into a 4 x 4 grid. A photo counts as sharp when its sharpest parts are
// sharp, so a plain sky, wall or blurred background does not make a sharp photo look blurry.
const GRID = 4
const SHARPEST_TILES = 3
// Saved in meta, so scores made by an older version (one variance for the whole photo) are redone.
export const SHARPNESS_METRIC = 'tiles-4x4-top3'

// Laplacian variance: edge sharpness from the 3x3 [0,1,0, 1,-4,1, 0,1,0] kernel, measured in each
// of the 16 tiles; the score is the mean variance of the 3 sharpest tiles.
export async function sharpness(thumbBlob) {
  let bitmap = null
  try {
    bitmap = await createImageBitmap(thumbBlob, { resizeWidth: 256, resizeQuality: 'medium' })
    const w = bitmap.width
    const h = bitmap.height
    if (w < 3 || h < 3) return 0

    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(bitmap, 0, 0)
    const { data } = ctx.getImageData(0, 0, w, h)

    const gray = new Float32Array(w * h)
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
    }

    // Per tile: count, sum and sum of squares of the Laplacian, for variance = E[x²] - E[x]².
    const counts = new Float64Array(GRID * GRID)
    const sums = new Float64Array(GRID * GRID)
    const squares = new Float64Array(GRID * GRID)

    for (let y = 1; y < h - 1; y++) {
      const row = y * w
      const tileRow = Math.floor((y * GRID) / h) * GRID
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x
        const lap =
          gray[idx - 1] +
          gray[idx + 1] +
          gray[idx - w] +
          gray[idx + w] -
          4 * gray[idx]

        const tile = tileRow + Math.floor((x * GRID) / w)
        counts[tile] += 1
        sums[tile] += lap
        squares[tile] += lap * lap
      }
    }

    const variances = []
    for (let t = 0; t < counts.length; t++) {
      if (counts[t] === 0) continue
      const mean = sums[t] / counts[t]
      variances.push(squares[t] / counts[t] - mean * mean)
    }
    if (!variances.length) return 0

    variances.sort((a, b) => b - a)
    const sharpest = variances.slice(0, SHARPEST_TILES)
    return sharpest.reduce((sum, v) => sum + v, 0) / sharpest.length
  } finally {
    bitmap?.close()
  }
}
