// Progress bar and live file counts during folder scanning with Pause/Resume.

export default function ProgressBar({
  folderName,
  progress,
  isPaused,
  isPausing,
  onPause,
  onResume,
  onStartOver,
}) {
  const { stage, done, total, progressText, counts } = progress
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  const isIndeterminate = !isPaused && (stage === 'listing' || (stage === 'grouping' && total === 0))

  return (
    <section className="progress-screen">
      <h2>{isPaused ? `Paused — ${folderName}` : `Scanning ${folderName}`}</h2>
      <div
        className="progress-track"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={isIndeterminate ? 'progress-fill indeterminate' : 'progress-fill'}
          style={isIndeterminate ? undefined : { width: `${pct}%` }}
        />
      </div>
      <p className="progress-text">{isPaused ? `${done.toLocaleString()} / ${total.toLocaleString()} · paused` : progressText}</p>
      <dl className="counts-row">
        <div>
          <dt>Photos</dt>
          <dd>{counts.photos.toLocaleString()}</dd>
        </div>
        <div>
          <dt>HEIC skipped</dt>
          <dd>{counts.heic.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Videos skipped</dt>
          <dd>{counts.videos.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Errors</dt>
          <dd>{counts.errors.toLocaleString()}</dd>
        </div>
      </dl>
      <div className="review-actions-top">
        {isPaused ? (
          <button type="button" onClick={onResume}>
            Resume
          </button>
        ) : (
          <button type="button" className="secondary-btn" onClick={onPause} disabled={isPausing}>
            {isPausing ? 'Pausing…' : 'Pause'}
          </button>
        )}
        <button type="button" className="secondary-btn" onClick={onStartOver}>
          Start over
        </button>
      </div>
    </section>
  )
}
