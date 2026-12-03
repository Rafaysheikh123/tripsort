// A colour from each folder's cover thumbnail, for the dots in the dashboard sidebar.
import { useEffect, useState } from 'react'
import { getThumb } from '../lib/db.js'

// Colours already worked out, so switching folders never decodes a cover twice.
const colourCache = new Map()

async function coverColour(path) {
  if (colourCache.has(path)) return colourCache.get(path)
  let colour = null
  try {
    const blob = await getThumb(path)
    if (blob) {
      // A 4×4 sample; the most colourful cell reads better as a dot than the muddy average.
      const bitmap = await createImageBitmap(blob, { resizeWidth: 4, resizeHeight: 4, resizeQuality: 'medium' })
      const canvas = new OffscreenCanvas(4, 4)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      const data = ctx.getImageData(0, 0, 4, 4).data
      let best = 0
      let bestChroma = -1
      for (let i = 0; i < data.length; i += 4) {
        const chroma = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2])
        if (chroma > bestChroma) {
          bestChroma = chroma
          best = i
        }
      }
      colour = `rgb(${data[best]}, ${data[best + 1]}, ${data[best + 2]})`
    }
  } catch {
    colour = null
  }
  colourCache.set(path, colour)
  return colour
}

export default function useCoverColours(paths) {
  const [colours, setColours] = useState({})
  const key = paths.join('\n')

  useEffect(() => {
    let cancelled = false
    const list = key ? key.split('\n') : []
    ;(async () => {
      for (const path of list) {
        if (cancelled) return
        const colour = await coverColour(path)
        if (cancelled) return
        if (colour) setColours((prev) => (prev[path] === colour ? prev : { ...prev, [path]: colour }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [key])

  return colours
}

