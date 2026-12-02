// One group (day, scene, person) of photos with lazy object URLs and bounded DOM size.
import { useEffect, useRef, useState } from 'react'
import { getThumb } from '../lib/db.js'

const PAGE_SIZE = 60
const MAX_GROUP_THUMBS = 240

export default function GroupView({
  title,
  photos,
  expanded: controlledExpanded,
  onToggle,
}) {
  const [internalExpanded, setInternalExpanded] = useState(true)
  const expanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded

  const [windowStart, setWindowStart] = useState(0)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [urls, setUrls] = useState({})
  const urlsRef = useRef(new Map())

  function revokeAll() {
    for (const url of urlsRef.current.values()) {
      URL.revokeObjectURL(url)
    }
    urlsRef.current.clear()
  }

  useEffect(() => {
    const map = urlsRef.current
    return () => {
      for (const url of map.values()) {
        URL.revokeObjectURL(url)
      }
      map.clear()
    }
  }, [])

  const effectiveStart = windowStart >= photos.length ? 0 : windowStart
  const shownPhotos = expanded
    ? photos.slice(effectiveStart, effectiveStart + visibleCount)
    : []

  useEffect(() => {
    if (!expanded) {
      if (urlsRef.current.size > 0) {
        revokeAll()
        setUrls({})
      }
      return
    }

    let cancelled = false
    const shownSet = new Set(shownPhotos.map((p) => p.path))

    // Revoke any URLs that scrolled/paged out of the visible window.
    let revokedAny = false
    for (const [path, url] of urlsRef.current.entries()) {
      if (!shownSet.has(path)) {
        URL.revokeObjectURL(url)
        urlsRef.current.delete(path)
        revokedAny = true
      }
    }
    if (revokedAny) {
      setUrls(Object.fromEntries(urlsRef.current.entries()))
    }

    const missing = shownPhotos.filter((photo) => !urlsRef.current.has(photo.path))
    if (missing.length === 0) return

    async function loadThumbs() {
      const batch = []
      for (const photo of missing) {
        if (cancelled) break
        const blob = await getThumb(photo.path)
        if (cancelled) break
        if (blob && !urlsRef.current.has(photo.path)) {
          const url = URL.createObjectURL(blob)
          urlsRef.current.set(photo.path, url)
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

    loadThumbs()
    return () => {
      cancelled = true
    }
  }, [expanded, effectiveStart, visibleCount, photos]) // eslint-disable-line react-hooks/exhaustive-deps

  function handleToggle() {
    if (expanded) {
      revokeAll()
      setUrls({})
    }
    if (onToggle) {
      onToggle()
    } else {
      setInternalExpanded((v) => !v)
    }
  }

  const endIndex = effectiveStart + shownPhotos.length
  const remaining = photos.length - endIndex
  const canGrowWindow = visibleCount < MAX_GROUP_THUMBS && remaining > 0
  const nextStep = Math.min(PAGE_SIZE, remaining)

  function handleShowMore() {
    if (visibleCount + PAGE_SIZE <= MAX_GROUP_THUMBS) {
      setVisibleCount((c) => c + PAGE_SIZE)
    } else {
      setWindowStart((s) => s + visibleCount)
      setVisibleCount(PAGE_SIZE)
    }
  }

  function handlePrevPage() {
    setWindowStart((s) => Math.max(0, s - PAGE_SIZE))
    setVisibleCount(PAGE_SIZE)
  }

  return (
    <section className="day-group">
      <header className="day-header">
        <button
          type="button"
          className="day-toggle"
          aria-expanded={expanded}
          onClick={handleToggle}
        >
          <span className="chevron" aria-hidden="true">
            {expanded ? '▾' : '▸'}
          </span>
          <span className="day-title">{title}</span>
          <span className="day-count">
            {effectiveStart > 0 && expanded
              ? `Showing ${effectiveStart + 1}–${endIndex} of ${photos.length.toLocaleString()}`
              : `${photos.length.toLocaleString()} ${photos.length === 1 ? 'photo' : 'photos'}`}
          </span>
        </button>
      </header>
      {expanded && (
        <>
          <div className="thumb-grid">
            {shownPhotos.map((photo) => (
              <figure key={photo.path} className="thumb-card" title={photo.path}>
                {urls[photo.path] ? (
                  <img src={urls[photo.path]} alt={photo.name} loading="lazy" />
                ) : (
                  <div className="thumb-placeholder" aria-hidden="true" />
                )}
              </figure>
            ))}
          </div>
          {(effectiveStart > 0 || remaining > 0) && (
            <div className="show-more-wrap">
              {effectiveStart > 0 && (
                <button type="button" className="secondary-btn" onClick={handlePrevPage}>
                  ← Previous {PAGE_SIZE}
                </button>
              )}
              {remaining > 0 && (
                <button type="button" className="secondary-btn" onClick={handleShowMore}>
                  {canGrowWindow ? `Show more (+${nextStep})` : `Next ${nextStep} →`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
