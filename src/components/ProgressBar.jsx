// Progress bar and live file counts during folder scanning.

export default function ProgressBar({ folderName, progress, onStartOver }) {
  const { stage, done, total, progressText, counts } = progress
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  const isIndeterminate = stage === 'listing' || (stage === 'grouping' && total === 0)

  return (
    <section className="progress-screen">
      <h2>Scanning {folderName}</h2>
      <div className="progress-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={isIndeterminate ? 'progress-fill indeterminate' : 'progress-fill'}
          style={isIndeterminate ? undefined : { width: `${pct}%` }}
        />
      </div>
      <p className="progress-text">{progressText}</p>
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
      <button type="button" className="secondary-btn" onClick={onStartOver}>
        Start over
      </button>
    </section>
  )
}
