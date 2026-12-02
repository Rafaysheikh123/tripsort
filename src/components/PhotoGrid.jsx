// Grid of photo thumbnails with By Day, By Scene, By Person, Duplicates, and Blurry tabs.
import { useEffect, useMemo, useRef, useState } from 'react'
import { dayLabel } from '../lib/days.js'
import { getThumb } from '../lib/db.js'
import GroupView from './GroupView.jsx'
import PeopleCards from './PeopleCards.jsx'

const BLURRY_PAGE_SIZE = 60
const MAX_BLURRY_WINDOW = 240
const MAX_DUP_PAGE_THUMBS = 300
const MAX_EXPANDED_THUMBS = 300
const INITIAL_EXPANDED_BUDGET = 240
const DEFAULT_GROUP_SHOWN = 60

function deviceLabel(device) {
  if (device === 'webgpu') return 'Running on GPU (WebGPU)'
  if (device === 'wasm') return 'Running on CPU'
  return null
}

function useThumbUrls(photos) {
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

function BudgetedGroupList({ groups, getKey, getTitle }) {
  const [expandedOrder, setExpandedOrder] = useState(() => {
    const initial = []
    let budget = 0
    for (const g of groups) {
      const cost = Math.min(DEFAULT_GROUP_SHOWN, g.photos.length)
      if (initial.length === 0 || budget + cost <= INITIAL_EXPANDED_BUDGET) {
        initial.push(getKey(g))
        budget += cost
      }
    }
    return initial
  })

  const expandedSet = useMemo(() => new Set(expandedOrder), [expandedOrder])

  function handleToggle(key) {
    setExpandedOrder((prev) => {
      if (prev.includes(key)) {
        return prev.filter((k) => k !== key)
      }
      const byKey = new Map(groups.map((g) => [getKey(g), g]))
      const targetCost = Math.min(DEFAULT_GROUP_SHOWN, byKey.get(key)?.photos.length ?? 0)
      const next = [...prev]
      const costOf = (keys) =>
        keys.reduce(
          (sum, k) => sum + Math.min(DEFAULT_GROUP_SHOWN, byKey.get(k)?.photos.length ?? 0),
          0,
        )
      while (next.length > 0 && costOf(next) + targetCost > MAX_EXPANDED_THUMBS) {
        next.shift()
      }
      next.push(key)
      return next
    })
  }

  return (
    <div className="days-list">
      {groups.map((group) => {
        const key = getKey(group)
        return (
          <GroupView
            key={key}
            title={getTitle(group)}
            photos={group.photos}
            expanded={expandedSet.has(key)}
            onToggle={() => handleToggle(key)}
          />
        )
      })}
    </div>
  )
}

function DuplicatesView({ dupGroups, onToggleKeep }) {
  const [pageStart, setPageStart] = useState(0)

  const pageEnd = useMemo(() => {
    let thumbs = 0
    let idx = pageStart
    while (idx < dupGroups.length) {
      const count = dupGroups[idx].photos.length
      if (idx > pageStart && thumbs + count > MAX_DUP_PAGE_THUMBS) break
      thumbs += count
      idx += 1
    }
    return idx
  }, [dupGroups, pageStart])

  const shownGroups = dupGroups.slice(pageStart, pageEnd)
  const shownPhotos = useMemo(() => shownGroups.flatMap((g) => g.photos), [shownGroups])
  const urls = useThumbUrls(shownPhotos)

  if (dupGroups.length === 0) {
    return <p className="empty-state">No exact or near-duplicate photos found.</p>
  }

  function handlePrev() {
    let thumbs = 0
    let idx = pageStart
    while (idx > 0) {
      const count = dupGroups[idx - 1].photos.length
      if (idx < pageStart && thumbs + count > MAX_DUP_PAGE_THUMBS) break
      thumbs += count
      idx -= 1
    }
    setPageStart(idx)
  }

  return (
    <div className="dup-list">
      {shownGroups.map((group) => (
        <section key={group.dupGroup} className="dup-row">
          <div className="dup-row-head">
            <span>Duplicate group #{group.dupGroup}</span>
            <span className="day-count">
              {group.photos.length} photos · click a photo to keep only that one
            </span>
          </div>
          <div className="dup-row-photos">
            {group.photos.map((photo) => (
              <button
                key={photo.path}
                type="button"
                className={photo.isBestInDup ? 'thumb-btn is-kept' : 'thumb-btn is-flagged'}
                title={`${photo.path} (sharpness ${Math.round(photo.sharpness ?? 0)})`}
                onClick={() => onToggleKeep(photo.path)}
              >
                {urls[photo.path] ? (
                  <img src={urls[photo.path]} alt={photo.name} loading="lazy" />
                ) : (
                  <div className="thumb-placeholder" aria-hidden="true" />
                )}
                <span className={photo.isBestInDup ? 'thumb-badge kept' : 'thumb-badge flagged'}>
                  {photo.isBestInDup ? '✓ Keep' : 'Duplicate'}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {(pageStart > 0 || pageEnd < dupGroups.length) && (
        <div className="show-more-wrap">
          {pageStart > 0 && (
            <button type="button" className="secondary-btn" onClick={handlePrev}>
              ← Previous groups
            </button>
          )}
          {pageEnd < dupGroups.length && (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => setPageStart(pageEnd)}
            >
              Next groups ({dupGroups.length - pageEnd} left) →
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function BlurryView({ blurryPhotos, blurThreshold, onThresholdChange, onToggleKeep }) {
  const [windowStart, setWindowStart] = useState(0)
  const [visibleCount, setVisibleCount] = useState(BLURRY_PAGE_SIZE)

  const effectiveStart = windowStart >= blurryPhotos.length ? 0 : windowStart
  const shownPhotos = useMemo(
    () => blurryPhotos.slice(effectiveStart, effectiveStart + visibleCount),
    [blurryPhotos, effectiveStart, visibleCount],
  )
  const urls = useThumbUrls(shownPhotos)

  const endIndex = effectiveStart + shownPhotos.length
  const remaining = blurryPhotos.length - endIndex
  const canGrow = visibleCount < MAX_BLURRY_WINDOW && remaining > 0
  const nextStep = Math.min(BLURRY_PAGE_SIZE, remaining)

  function handleShowMore() {
    if (visibleCount + BLURRY_PAGE_SIZE <= MAX_BLURRY_WINDOW) {
      setVisibleCount((c) => c + BLURRY_PAGE_SIZE)
    } else {
      setWindowStart((s) => s + visibleCount)
      setVisibleCount(BLURRY_PAGE_SIZE)
    }
  }

  function handlePrev() {
    setWindowStart((s) => Math.max(0, s - BLURRY_PAGE_SIZE))
    setVisibleCount(BLURRY_PAGE_SIZE)
  }

  return (
    <div className="blur-view">
      <div className="blur-controls">
        <label htmlFor="blur-strictness">
          Blur strictness: <strong>{blurThreshold}</strong>
        </label>
        <input
          id="blur-strictness"
          type="range"
          min={5}
          max={150}
          step={1}
          value={blurThreshold}
          onChange={(e) => onThresholdChange(Number(e.target.value))}
        />
        <span className="day-count">
          {blurryPhotos.length.toLocaleString()} blurry · click a photo to keep it
        </span>
      </div>

      {blurryPhotos.length === 0 ? (
        <p className="empty-state">No blurry photos below sharpness {blurThreshold}.</p>
      ) : (
        <>
          <div className="thumb-grid">
            {shownPhotos.map((photo) => (
              <button
                key={photo.path}
                type="button"
                className="thumb-btn is-flagged"
                title={`${photo.path} — click to keep`}
                onClick={() => onToggleKeep(photo.path)}
              >
                {urls[photo.path] ? (
                  <img src={urls[photo.path]} alt={photo.name} loading="lazy" />
                ) : (
                  <div className="thumb-placeholder" aria-hidden="true" />
                )}
                <span className="thumb-badge flagged">
                  Sharpness {Math.round(photo.sharpness ?? 0)}
                </span>
              </button>
            ))}
          </div>
          {(effectiveStart > 0 || remaining > 0) && (
            <div className="show-more-wrap">
              {effectiveStart > 0 && (
                <button type="button" className="secondary-btn" onClick={handlePrev}>
                  ← Previous {BLURRY_PAGE_SIZE}
                </button>
              )}
              {remaining > 0 && (
                <button type="button" className="secondary-btn" onClick={handleShowMore}>
                  {canGrow ? `Show more (+${nextStep})` : `Next ${nextStep} →`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function PhotoGrid({
  folderName,
  groups,
  sceneGroups,
  peopleData,
  dupGroups,
  blurryPhotos,
  blurThreshold,
  faceEps,
  facesEdited,
  counts,
  sceneProgress,
  modelProgress,
  qualityProgress,
  faceProgress,
  clipDevice,
  faceBackend,
  isPaused,
  isPausing,
  canResume,
  failedPass,
  onBlurThresholdChange,
  onFaceEpsChange,
  onRegroupFaces,
  onRenamePerson,
  onMergePeople,
  onNotThisPerson,
  onToggleDupKeep,
  onToggleBlurryKeep,
  onPause,
  onResume,
  onRetryPass,
  onOpenReview,
  onStartOver,
}) {
  const [activeTab, setActiveTab] = useState('day')
  const badge = deviceLabel(clipDevice)
  const isCpuClip = clipDevice === 'wasm'
  const isCpuFace = faceBackend === 'cpu' || faceBackend === 'wasm'

  const scenePct =
    sceneProgress && sceneProgress.total > 0
      ? Math.min(100, Math.round((sceneProgress.done / sceneProgress.total) * 100))
      : 0
  const qualityPct =
    qualityProgress && qualityProgress.total > 0
      ? Math.min(100, Math.round((qualityProgress.done / qualityProgress.total) * 100))
      : 0
  const facePct =
    faceProgress && faceProgress.total > 0
      ? Math.min(100, Math.round((faceProgress.done / faceProgress.total) * 100))
      : 0

  const normalCount = groups.reduce((sum, g) => sum + g.photos.length, 0)
  const sceneCount = sceneGroups
    ? sceneGroups.reduce((sum, g) => sum + g.photos.length, 0)
    : null
  const peopleCount = peopleData ? peopleData.cards.length : null
  const dupCount = dupGroups
    ? dupGroups.reduce((sum, g) => sum + g.photos.filter((p) => !p.isBestInDup).length, 0)
    : null
  const blurryCount = blurryPhotos ? blurryPhotos.length : null

  const activePass = sceneProgress || qualityProgress || faceProgress

  return (
    <section className="results-screen">
      <div className="results-topbar">
        <div>
          <div className="title-row">
            <h2>{folderName}</h2>
            {badge && <span className="device-badge">{badge}</span>}
            {faceBackend && <span className="device-badge">Faces: {faceBackend}</span>}
          </div>
          <p className="results-summary">
            {normalCount.toLocaleString()} sorted ({counts.photos.toLocaleString()} scanned) across{' '}
            {groups.length} {groups.length === 1 ? 'day' : 'days'} · {counts.heic.toLocaleString()}{' '}
            HEIC skipped · {counts.videos.toLocaleString()} videos skipped ·{' '}
            {counts.errors.toLocaleString()} errors
          </p>
        </div>
        <div className="review-actions-top">
          {activePass && !isPaused && (
            <button type="button" className="secondary-btn" onClick={onPause} disabled={isPausing}>
              {isPausing ? 'Pausing…' : 'Pause'}
            </button>
          )}
          {isPaused && canResume && (
            <button type="button" onClick={onResume}>
              Resume
            </button>
          )}
          <button type="button" onClick={onOpenReview}>
            Review &amp; Create folders
          </button>
          <button type="button" className="secondary-btn" onClick={onStartOver}>
            Start over
          </button>
        </div>
      </div>

      {modelProgress?.visible && (
        <div className="pass-banner">
          <div className="pass-banner-head">
            <span>Downloading CLIP scene model (first visit only)…</span>
            <span>{modelProgress.percent}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${modelProgress.percent}%` }} />
          </div>
        </div>
      )}

      {sceneProgress && (
        <div className="pass-banner">
          <div className="pass-banner-head">
            <span>Tagging scenes{isPaused ? ' (paused)' : ''}</span>
            <span className="progress-text">
              {sceneProgress.progressText}
              {isCpuClip && ' · Running on CPU — this will be slower'}
            </span>
          </div>
          <div className="progress-track">
            <div
              className={
                !isPaused &&
                (sceneProgress.stage === 'loading-model' || sceneProgress.stage === 'labeling')
                  ? 'progress-fill indeterminate'
                  : 'progress-fill'
              }
              style={
                !isPaused &&
                (sceneProgress.stage === 'loading-model' || sceneProgress.stage === 'labeling')
                  ? undefined
                  : { width: `${scenePct}%` }
              }
            />
          </div>
        </div>
      )}

      {qualityProgress && (
        <div className="pass-banner">
          <div className="pass-banner-head">
            <span>Checking blur &amp; duplicates{isPaused ? ' (paused)' : ''}</span>
            <span className="progress-text">{qualityProgress.progressText}</span>
          </div>
          <div className="progress-track">
            <div
              className={
                !isPaused && qualityProgress.stage === 'duplicates'
                  ? 'progress-fill indeterminate'
                  : 'progress-fill'
              }
              style={!isPaused && qualityProgress.stage === 'duplicates' ? undefined : { width: `${qualityPct}%` }}
            />
          </div>
        </div>
      )}

      {faceProgress && (
        <div className="pass-banner">
          <div className="pass-banner-head">
            <span>Finding faces &amp; grouping people{isPaused ? ' (paused)' : ''}</span>
            <span className="progress-text">
              {faceProgress.progressText}
              {isCpuFace && ' · Running on CPU — this will be slower'}
            </span>
          </div>
          <div className="progress-track">
            <div
              className={
                !isPaused &&
                (faceProgress.stage === 'loading-model' || faceProgress.stage === 'clustering')
                  ? 'progress-fill indeterminate'
                  : 'progress-fill'
              }
              style={
                !isPaused &&
                (faceProgress.stage === 'loading-model' || faceProgress.stage === 'clustering')
                  ? undefined
                  : { width: `${facePct}%` }
              }
            />
          </div>
        </div>
      )}

      {failedPass && (
        <div className="warning error-banner pass-error-row">
          <span>
            <strong>{failedPass.passName} pass failed:</strong> {failedPass.message}
          </span>
          {canResume && (
            <button type="button" className="secondary-btn" onClick={onRetryPass}>
              Retry
            </button>
          )}
        </div>
      )}

      {groups.length === 0 ? (
        <p className="empty-state">
          No supported photos (.jpg, .jpeg, .png, .webp) were found in this folder.
        </p>
      ) : (
        <>
          <div className="tabs-bar" role="tablist" aria-label="View photos by">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'day'}
              className={activeTab === 'day' ? 'tab-btn active' : 'tab-btn'}
              onClick={() => setActiveTab('day')}
            >
              By Day ({normalCount.toLocaleString()})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'scene'}
              className={activeTab === 'scene' ? 'tab-btn active' : 'tab-btn'}
              onClick={() => setActiveTab('scene')}
            >
              {sceneCount === null ? 'By Scene' : `By Scene (${sceneCount.toLocaleString()})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'person'}
              className={activeTab === 'person' ? 'tab-btn active' : 'tab-btn'}
              onClick={() => setActiveTab('person')}
            >
              {peopleCount === null ? 'By Person' : `By Person (${peopleCount.toLocaleString()})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'duplicates'}
              className={activeTab === 'duplicates' ? 'tab-btn active' : 'tab-btn'}
              onClick={() => setActiveTab('duplicates')}
            >
              {dupCount === null ? 'Duplicates' : `Duplicates (${dupCount})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'blurry'}
              className={activeTab === 'blurry' ? 'tab-btn active' : 'tab-btn'}
              onClick={() => setActiveTab('blurry')}
            >
              {blurryCount === null ? 'Blurry' : `Blurry (${blurryCount})`}
            </button>
          </div>

          {activeTab === 'day' && (
            <BudgetedGroupList
              groups={groups}
              getKey={(g) => g.dateKey}
              getTitle={(g) => dayLabel(g.day, g.date)}
            />
          )}

          {activeTab === 'scene' && (
            sceneGroups ? (
              <BudgetedGroupList
                groups={sceneGroups}
                getKey={(g) => g.key}
                getTitle={(g) => g.title}
              />
            ) : (
              <p className="empty-state">Tagging scenes with CLIP… groups will appear here shortly.</p>
            )
          )}

          {activeTab === 'person' && (
            peopleData ? (
              <PeopleCards
                peopleData={peopleData}
                faceEps={faceEps}
                facesEdited={facesEdited}
                onFaceEpsChange={onFaceEpsChange}
                onRegroupFaces={onRegroupFaces}
                onRenamePerson={onRenamePerson}
                onMergePeople={onMergePeople}
                onNotThisPerson={onNotThisPerson}
              />
            ) : (
              <p className="empty-state">Detecting faces and grouping people… results will appear shortly.</p>
            )
          )}

          {activeTab === 'duplicates' && (
            dupGroups ? (
              <DuplicatesView dupGroups={dupGroups} onToggleKeep={onToggleDupKeep} />
            ) : (
              <p className="empty-state">Checking exact and near-duplicates… results will appear shortly.</p>
            )
          )}

          {activeTab === 'blurry' && (
            blurryPhotos ? (
              <BlurryView
                blurryPhotos={blurryPhotos}
                blurThreshold={blurThreshold}
                onThresholdChange={onBlurThresholdChange}
                onToggleKeep={onToggleBlurryKeep}
              />
            ) : (
              <p className="empty-state">Scoring photo sharpness… results will appear shortly.</p>
            )
          )}
        </>
      )}
    </section>
  )
}
