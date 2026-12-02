// Object URLs for the thumbnails that are on screen; URLs for photos that leave are revoked.
import { useEffect, useRef, useState } from 'react'
import { getThumb } from '../lib/db.js'

export default function useThumbUrls(photos) {
  const [urls, setUrls] = useState({})
  const urlsRef = useRef(new Map())

  useEffect(() => {
    const map = urlsRef.current
    return () => {
      for (const url of map.values()) {
        URL.revokeObjectURL(url)
      }
      map.clear()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const map = urlsRef.current
    const shownSet = new Set(photos.map((p) => p.path))

    let revokedAny = false
    for (const [path, url] of map.entries()) {
      if (!shownSet.has(path)) {
        URL.revokeObjectURL(url)
        map.delete(path)
        revokedAny = true
      }
    }
    if (revokedAny) {
      setUrls(Object.fromEntries(map.entries()))
    }

    const missing = photos.filter((photo) => !map.has(photo.path))
    if (missing.length === 0) return

    async function load() {
      const batch = []
      for (const photo of missing) {
        if (cancelled) break
        const blob = await getThumb(photo.path)
        if (cancelled) break
        if (blob && !map.has(photo.path) && shownSet.has(photo.path)) {
          const url = URL.createObjectURL(blob)
          map.set(photo.path, url)
          batch.push([photo.path, url])
        }
        if (batch.length >= 15) {
          const toCommit = batch.splice(0, batch.length)
          setUrls((prev) => {
            const next = { ...prev }
            for (const [path, url] of toCommit) next[path] = url
            return next
          })
        }
      }
      if (!cancelled && batch.length > 0) {
        setUrls((prev) => {
          const next = { ...prev }
          for (const [path, url] of batch) next[path] = url
          return next
        })
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [photos])

  return urls
}
