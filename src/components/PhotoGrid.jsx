// Grid of photo thumbnails with By Day, By Scene, By Person, Duplicates, and Blurry tabs.
import { useEffect, useRef, useState } from 'react'
import { dayLabel } from '../lib/days.js'
import { getThumb } from '../lib/db.js'
import GroupView from './GroupView.jsx'
import PeopleCards from './PeopleCards.jsx'

const BLURRY_PAGE_SIZE = 60
const DUP_GROUP_PAGE_SIZE = 20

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
    const missing = photos.filter((photo) => !urlsRef.current.has(photo.path))
    if (missing.length === 0) return

    async function load() {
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

    load()
    return () => {
      cancelled = true
    }
  }, [photos])

  return urls
}

function DuplicatesView({ dupGroups, onToggleKeep }) {
  const [visibleGroups, setVisibleGroups] = useState(DUP_GROUP_PAGE_SIZE)
  const shownGroups = dupGroups.slice(0, visibleGroups)
  const shownPhotos = shownGroups.flatMap((g) => g.photos)
  const urls = useThumbUrls(shownPhotos)

  if (dupGroups.length === 0) {
    return <p className="empty-state">No exact or near-duplicate photos found.</p>
  }

  const remaining = dupGroups.length - shownGroups.length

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
      {remaining > 0 && (
        <div className="show-more-wrap">
          <button
            type="button"
            className="secondary-btn"
            onClick={() => setVisibleGroups((c) => c + DUP_GROUP_PAGE_SIZE)}
          >
            Show more (+{Math.min(DUP_GROUP_PAGE_SIZE, remaining)} groups)
          </button>
        </div>
      )}
    </div>
  )
}

function BlurryView({ blurryPhotos, blurThreshold, onThresholdChange, onToggleKeep }) {
  const [visibleCount, setVisibleCount] = useState(BLURRY_PAGE_SIZE)
  const shownPhotos = blurryPhotos.slice(0, visibleCount)
  const urls = useThumbUrls(shownPhotos)
  const remaining = blurryPhotos.length - shownPhotos.length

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
          {remaining > 0 && (
            <div className="show-more-wrap">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setVisibleCount((c) => c + BLURRY_PAGE_SIZE)}
              >
                Show more (+{Math.min(BLURRY_PAGE_SIZE, remaining)})
              </button>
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
  sceneError,
  onBlurThresholdChange,
  onFaceEpsChange,
  onRegroupFaces,
  onRenamePerson,
  onMergePeople,
  onNotThisPerson,
  onToggleDupKeep,
  onToggleBlurryKeep,
  onOpenReview,
  onStartOver,
}) {
  const [activeTab, setActiveTab] = useState('day')
  const badge = deviceLabel(clipDevice)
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
            <span>Tagging scenes</span>
            <span className="progress-text">{sceneProgress.progressText}</span>
          </div>
          <div className="progress-track">
            <div
              className={
                sceneProgress.stage === 'loading-model' || sceneProgress.stage === 'labeling'
                  ? 'progress-fill indeterminate'
                  : 'progress-fill'
              }
              style={
                sceneProgress.stage === 'loading-model' || sceneProgress.stage === 'labeling'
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
            <span>Checking blur &amp; duplicates</span>
            <span className="progress-text">{qualityProgress.progressText}</span>
          </div>
          <div className="progress-track">
            <div
              className={
                qualityProgress.stage === 'duplicates'
                  ? 'progress-fill indeterminate'
                  : 'progress-fill'
              }
              style={qualityProgress.stage === 'duplicates' ? undefined : { width: `${qualityPct}%` }}
            />
          </div>
        </div>
      )}

      {faceProgress && (
        <div className="pass-banner">
          <div className="pass-banner-head">
            <span>Finding faces &amp; grouping people</span>
            <span className="progress-text">{faceProgress.progressText}</span>
          </div>
          <div className="progress-track">
            <div
              className={
                faceProgress.stage === 'loading-model' || faceProgress.stage === 'clustering'
                  ? 'progress-fill indeterminate'
                  : 'progress-fill'
              }
              style={
                faceProgress.stage === 'loading-model' || faceProgress.stage === 'clustering'
                  ? undefined
                  : { width: `${facePct}%` }
              }
            />
          </div>
        </div>
      )}

      {sceneError && <p className="warning error-banner">{sceneError}</p>}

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
            <div className="days-list">
              {groups.map((group) => (
                <GroupView
                  key={group.dateKey}
                  title={dayLabel(group.day, group.date)}
                  photos={group.photos}
                />
              ))}
            </div>
          )}

          {activeTab === 'scene' && (
            <div className="days-list">
              {sceneGroups ? (
                sceneGroups.map((group) => (
                  <GroupView key={group.key} title={group.title} photos={group.photos} />
                ))
              ) : (
                <p className="empty-state">Tagging scenes with CLIP… groups will appear here shortly.</p>
              )}
            </div>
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
