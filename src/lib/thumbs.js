// Make 256 px JPEG thumbnails, one photo at a time.

export async function makeThumb(file) {
  let bitmap = null
  try {
    bitmap = await createImageBitmap(file, {
      resizeWidth: 256,
      resizeQuality: 'medium',
    })
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })
  } finally {
    bitmap?.close()
  }
}
