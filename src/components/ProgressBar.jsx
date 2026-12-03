// Scanning screen: live counter, the four AI steps, real thumbnails streaming into a folder,
// "Found so far" and "Just labelled". Pause, Resume and Start over live here too.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon, Logo, ThemeToggle } from './ui.jsx'
import { formatCount } from '../lib/format.js'
import { buildSteps } from './steps.js'
import useThumbUrls from './useThumbUrls.js'

const STREAM_SLOTS = 7

function percent(p) {
  return p && p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0
}

export function DeviceBadges({ clipDevice, faceBackend }) {
  return (
    <>
      {clipDevice === 'webgpu' && (
        <span className="badge badge-success">
          <Icon name="chip" size={16} />
          Running on your GPU (WebGPU)
        </span>
      )}
      {clipDevice === 'wasm' && (
        <span className="badge badge-cpu">
          <Icon name="chip" size={16} />
          Running on CPU — this will be slower
        </span>
      )}
      {faceBackend && <span className="badge badge-plain">Faces: {faceBackend}</span>}
    </>
  )
}

export default function ProgressBar({
  folderName,
  progress,
  scanResult,
  sceneGroups,
  dupGroups,
  peopleData,
  sceneProgress,
  modelProgress,
  qualityProgress,
  faceProgress,
  clipDevice,
  faceBackend,
  isPaused,
  isPausing,
  failedPass,
  onPause,
  onResume,
  onRetry,
  onStartOver,
  onViewSorted,
  modeBadge,
}) {
  const steps = buildSteps({ progress, scanResult, sceneGroups, dupGroups, peopleData, sceneProgress, modelProgress, qualityProgress, faceProgress, failedPass })
  const current = steps.find((s) => s.active && !s.done) || null
  const live = current?.progress || null
  const indeterminate =
    !isPaused &&
    (!live ||
      live.total === 0 ||
      ['listing', 'grouping', 'loading-model', 'labeling', 'duplicates', 'clustering'].includes(live.stage))
  const pct = percent(live)

  // Thumbnails for the stream: the latest batch from whichever step reports them.
  // The scene batch is kept after the scene step ends, so "Just labelled" doesn't go empty.
  const [lastLabelled, setLastLabelled] = useState(null)
  const sceneRecent = sceneProgress?.recent
  if (sceneRecent?.length && sceneRecent !== lastLabelled) setLastLabelled(sceneRecent)
  const labelled = useMemo(() => lastLabelled || [], [lastLabelled])
  const scanRecent = progress?.recent
  const streamPaths = useMemo(
    () => (lastLabelled ? lastLabelled.map((r) => r.path) : scanRecent || []).slice(0, STREAM_SLOTS),
    [lastLabelled, scanRecent],
  )

  const thumbPhotos = useMemo(() => {
    const paths = new Set([...streamPaths, ...labelled.map((r) => r.path)])
    return [...paths].map((path) => ({ path }))
  }, [streamPaths, labelled])
  const urls = useThumbUrls(thumbPhotos)

  // The stream's travel distance follows the band's width.
  const trackRef = useRef(null)
  const [travel, setTravel] = useState(480)
  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setTravel(Math.max(120, entry.contentRect.width - 40)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const dupCount = dupGroups ? dupGroups.reduce((sum, g) => sum + g.photos.filter((p) => !p.isBestInDup).length, 0) : null
  const screenshotCount = sceneGroups ? sceneGroups.find((g) => g.key === 'Screenshot')?.photos.length ?? 0 : null
  const found = [
    scanResult && { label: 'days', value: scanResult.groups.length },
    sceneGroups && { label: 'scenes', value: sceneGroups.filter((g) => g.key !== 'Other').length },
    dupCount != null && { label: 'duplicates', value: dupCount, accent: true },
    screenshotCount != null && { label: 'screenshots', value: screenshotCount },
    peopleData && { label: 'people', value: peopleData.cards.length },
  ].filter(Boolean)
  const counts = progress?.counts || scanResult?.counts

  const streamImages = streamPaths.map((path) => urls[path]).filter(Boolean)

  return (
    <main className="page scan-screen">
      <div className="scan-top">
        <Logo suffix={folderName} />
        <div className="scan-top-right">
          {modeBadge}
          <DeviceBadges clipDevice={clipDevice} faceBackend={faceBackend} />
          <ThemeToggle />
        </div>
      </div>

      <div className="scan-layout">
        <section className="card scan-main" aria-live="polite">
          <div className="card-label">
            {isPaused ? 'Paused' : current ? `${current.name} on your laptop` : 'Finishing up…'}
          </div>
          <div className="big-count">
            {live && live.total > 0 ? (
              <>
                <span className="big-number">{formatCount(live.done)}</span>
                <span className="big-of">of {formatCount(live.total)} photos</span>
              </>
            ) : (
              <span className="big-number">{current?.activeText ? '…' : '0'}</span>
            )}
          </div>

          <div className={isPaused ? 'stream-band is-paused' : 'stream-band'} aria-hidden="true">
            <div className="stream-track" ref={trackRef} style={{ '--travel': `${travel}px` }}>
              {streamImages.map((url, i) => (
                <img
                  key={`${i}-${url}`}
                  className="stream-print"
                  src={url}
                  alt=""
                  style={{ '--r': `${i % 2 ? 10 + i * 2 : -14 + i}deg`, animationDelay: `${i * 0.6}s` }}
                />
              ))}
            </div>
            <div className="stream-folder">
              <Icon name="folder" size={28} />
            </div>
          </div>

          <div
            className="bar"
            role="progressbar"
            aria-label="Progress of the current step"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className={indeterminate ? 'bar-fill indeterminate' : 'bar-fill'} style={indeterminate ? undefined : { width: `${pct}%` }} />
          </div>
          <div className="scan-meta">
            <span>
              {isPaused
                ? `${formatCount(live?.done)} / ${formatCount(live?.total)} · paused`
                : current?.activeText || live?.progressText || 'Getting ready…'}
            </span>
            <span>Progress saves every 32 photos</span>
          </div>

          <div className="step-list">
            {steps.map((step) => {
              const state = step.failed ? 'is-failed' : step.done ? 'is-done' : step.active ? 'is-active' : 'is-waiting'
              return (
                <div key={step.name} className={`step-row ${state}`}>
                  <span className="step-icon">{step.done && <Icon name="check" size={16} />}</span>
                  <span className="step-name">
                    {step.name}
                    {step.detail && <span className="step-detail"> · {step.detail}</span>}
                  </span>
                  <span className="step-state">
                    {step.failed
                      ? 'Failed'
                      : step.done
                        ? step.doneText
                        : step.active
                          ? step.activeText || (step.progress?.total ? `${percent(step.progress)}%` : 'Starting…')
                          : 'Waiting'}
                  </span>
                </div>
              )
            })}
          </div>

          {failedPass && (
            <div className="banner banner-error">
              <span>
                <strong>{failedPass.passName} step failed:</strong> {failedPass.message}
              </span>
              <button type="button" className="btn btn-ghost" onClick={onRetry}>
                Retry
              </button>
            </div>
          )}

          <div className="btn-row" style={{ marginTop: 24 }}>
            {isPaused ? (
              <button type="button" className="btn btn-primary" onClick={onResume}>
                Resume
              </button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={onPause} disabled={isPausing}>
                {isPausing ? 'Pausing…' : 'Pause'}
              </button>
            )}
            {scanResult && (
              <button type="button" className="btn btn-quiet" onClick={onViewSorted}>
                Look at what&apos;s sorted so far
              </button>
            )}
            <button type="button" className="btn btn-quiet" onClick={onStartOver}>
              Start over
            </button>
          </div>
        </section>

        <div className="scan-side">
          <section className="card">
            <div className="card-label">Found so far</div>
            {found.length > 0 ? (
              <div className="found-grid">
                {found.map((f) => (
                  <div key={f.label}>
                    <div className={f.accent ? 'found-num is-accent' : 'found-num'}>{formatCount(f.value)}</div>
                    <div className="found-label">{f.label}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted" style={{ margin: '12px 0 0' }}>Counts appear as each step finishes.</p>
            )}
            {counts && (
              <p className="muted" style={{ margin: '16px 0 0', fontSize: 13 }}>
                {formatCount(counts.photos)} photos · {formatCount(counts.heic)} HEIC and {formatCount(counts.videos)}{' '}
                videos copied as they are · {formatCount(counts.errors)} {counts.errors === 1 ? 'error' : 'errors'}
              </p>
            )}
          </section>

          <section className="card">
            <div className="card-label">Just labelled</div>
            {labelled.length > 0 ? (
              <div className="labelled-grid">
                {labelled.map((item) => (
                  <div key={item.path} className="labelled-tile pop-in">
                    {urls[item.path] && <img src={urls[item.path]} alt="" />}
                    <span className="tile-tag">{(item.scene || 'Other').toLowerCase()}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted" style={{ margin: '12px 0 0' }}>Scene labels appear here once the scene AI starts.</p>
            )}
          </section>

          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            You can close this tab. Next time you open TripSort, it carries on from here.
          </p>
        </div>
      </div>
    </main>
  )
}
