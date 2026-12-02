// Laplacian variance blur score on a grayscale thumbnail.

// Laplacian variance: measures edge sharpness using the 3x3 [0,1,0, 1,-4,1, 0,1,0] kernel.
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

    let count = 0
    let mean = 0
    let m2 = 0

    for (let y = 1; y < h - 1; y++) {
      const row = y * w
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x
        const lap =
          gray[idx - 1] +
          gray[idx + 1] +
          gray[idx - w] +
          gray[idx + w] -
          4 * gray[idx]

        count += 1
        const delta = lap - mean
        mean += delta / count
        m2 += delta * (lap - mean)
      }
    }

    return count > 0 ? m2 / count : 0
  } finally {
    bitmap?.close()
  }
}
