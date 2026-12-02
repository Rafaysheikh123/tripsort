// Grid of photo thumbnails with By Day and By Scene tabs.
import { useState } from 'react'
import { dayLabel } from '../lib/days.js'
import GroupView from './GroupView.jsx'

function deviceLabel(device) {
  if (device === 'webgpu') return 'Running on GPU (WebGPU)'
  if (device === 'wasm') return 'Running on CPU'
  return null
}

export default function PhotoGrid({
  folderName,
  groups,
  sceneGroups,
  counts,
  sceneProgress,
  modelProgress,
  clipDevice,
  sceneError,
  onStartOver,
}) {
  const [activeTab, setActiveTab] = useState('day')
  const badge = deviceLabel(clipDevice)
  const scenePct =
    sceneProgress && sceneProgress.total > 0
      ? Math.min(100, Math.round((sceneProgress.done / sceneProgress.total) * 100))
      : 0

  return (
    <section className="results-screen">
      <div className="results-topbar">
        <div>
          <div className="title-row">
            <h2>{folderName}</h2>
            {badge && <span className="device-badge">{badge}</span>}
          </div>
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
              By Day
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'scene'}
              className={activeTab === 'scene' ? 'tab-btn active' : 'tab-btn'}
              onClick={() => setActiveTab('scene')}
            >
              By Scene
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
        </>
      )}
    </section>
  )
}
