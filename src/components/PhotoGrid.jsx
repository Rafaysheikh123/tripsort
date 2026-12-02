// Grid of photo thumbnails grouped by day with lazy object URL loading.
import { useEffect, useRef, useState } from 'react'
import { dayLabel } from '../lib/days.js'
import { getThumb } from '../lib/db.js'

const PAGE_SIZE = 60

function DayGroup({ group }) {
  const [expanded, setExpanded] = useState(true)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [urls, setUrls] = useState({})
  const urlsRef = useRef(new Map())

  function revokeGroupUrls() {
    for (const url of urlsRef.current.values()) {
      URL.revokeObjectURL(url)
    }
    urlsRef.current.clear()
  }

  useEffect(() => {
    return () => revokeGroupUrls()
  }, [])

  useEffect(() => {
    if (!expanded) return
    let cancelled = false

    const shown = group.photos.slice(0, visibleCount)
    const missing = shown.filter((photo) => !urlsRef.current.has(photo.path))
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
  }, [expanded, visibleCount, group.photos])

  function handleToggle() {
    if (expanded) {
      revokeGroupUrls()
      setUrls({})
      setExpanded(false)
    } else {
      setExpanded(true)
    }
  }

  const shownPhotos = expanded ? group.photos.slice(0, visibleCount) : []
  const remaining = group.photos.length - shownPhotos.length
  const nextStep = Math.min(PAGE_SIZE, remaining)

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
          <span className="day-title">{dayLabel(group.day, group.date)}</span>
          <span className="day-count">
            {group.photos.length.toLocaleString()} {group.photos.length === 1 ? 'photo' : 'photos'}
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
          {remaining > 0 && (
            <div className="show-more-wrap">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              >
                Show more (+{nextStep})
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export default function PhotoGrid({ folderName, groups, counts, onStartOver }) {
  return (
    <section className="results-screen">
      <div className="results-topbar">
        <div>
          <h2>{folderName}</h2>
          <p className="results-summary">
            {counts.photos.toLocaleString()} photos across {groups.length}{' '}
            {groups.length === 1 ? 'day' : 'days'} · {counts.heic.toLocaleString()} HEIC skipped ·{' '}
            {counts.videos.toLocaleString()} videos skipped · {counts.errors.toLocaleString()} errors
          </p>
        </div>
        <button type="button" className="secondary-btn" onClick={onStartOver}>
          Start over
        </button>
      </div>

      {groups.length === 0 ? (
        <p className="empty-state">
          No supported photos (.jpg, .jpeg, .png, .webp) were found in this folder.
        </p>
      ) : (
        <div className="days-list">
          {groups.map((group) => (
            <DayGroup key={group.dateKey} group={group} />
          ))}
        </div>
      )}
    </section>
  )
}
