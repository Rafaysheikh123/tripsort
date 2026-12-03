// Gemini analysis screen (AI_MODES.md section 4b): long Gemini jobs with stop, pause on quota and resume.
import { useMemo } from 'react'
import { formatCount } from '../lib/format.js'
import { BATCH_SIZE } from '../lib/gemini.js'
import { Logo, ThemeToggle, Icon } from './ui.jsx'
import useThumbUrls from './useThumbUrls.js'

function formatLeft(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null
  const min = Math.round(ms / 60000)
  if (min < 1) return 'less than a minute'
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)} h ${min % 60} min`
}

const timeOf = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export default function GeminiJobScreen({ run, modeBadge, onStop, onSwitchHybrid, onKeepUsing, onTryNow, onFinishOnLaptop, onResume }) {
  const { status, done = 0, total = 0, failed = 0, samples = [], recent = [], resumeAt, step, message } = run
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  const waiting = Math.max(0, total - done - failed)

  // Time left from a moving average over the last few batches.
  const left = useMemo(() => {
    if (samples.length < 2) return null
    const a = samples[0]
    const b = samples[samples.length - 1]
    const rate = (b.done - a.done) / (b.t - a.t)
    return rate > 0 ? formatLeft(waiting / rate) : null
  }, [samples, waiting])

  const thumbPhotos = useMemo(() => recent.slice(0, 4).map((path) => ({ path })), [recent])
  const urls = useThumbUrls(thumbPhotos)
  const running = status === 'running'

  return (
    <main className="page gemini-screen">
      <div className="scan-top">
        <Logo suffix="Gemini analysis" />
        <div className="scan-top-right">
          {modeBadge}
          <ThemeToggle />
        </div>
      </div>

      <div className="scan-layout">
        <section className="card scan-main" aria-live="polite">
          <div className="gemini-head">
            <div>
              <div className="card-label">
                {running ? 'Sending small thumbnails to Gemini' : status === 'paused-quota' ? 'Paused' : status === 'done' ? 'Finished' : 'Stopped'}
                {step && running ? ` · ${step}` : ''}
              </div>
              <div className="big-count">
                <span className="big-number">{formatCount(done)}</span>
                <span className="big-of">of {formatCount(total)} analysed</span>
              </div>
            </div>
            <div className={running ? 'up-box' : 'up-box is-paused'} aria-hidden="true">
              {thumbPhotos.map((p, i) =>
                urls[p.path] ? (
                  <img key={p.path} className="up-print" src={urls[p.path]} alt="" style={{ left: 10 + i * 36, '--r': `${[-12, 10, -6, 14][i]}deg`, animationDelay: `${i * 0.9}s` }} />
                ) : null,
              )}
              <div className="up-chip">AI</div>
            </div>
          </div>

          <div className="bar bar-thick" role="progressbar" aria-label="Photos analysed by Gemini" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="bar-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="scan-meta">
            <span>
              {running && left ? `About ${left} left at this speed · ` : ''}
              {BATCH_SIZE} photos per request
            </span>
            <span>Saved after every answer</span>
          </div>

          <div className="stat-grid">
            <div className="stat">
              <div className="stat-label">Done</div>
              <div className="stat-num text-success">{formatCount(done)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Waiting</div>
              <div className="stat-num">{formatCount(waiting)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Failed, will retry</div>
              <div className="stat-num text-warn">{formatCount(failed)}</div>
            </div>
          </div>

          {status === 'paused-quota' && (
            <div className="banner banner-warn" style={{ marginTop: 24 }}>
              <Icon name="clock" size={18} />
              <span>
                Paused: your free Gemini limit is used up for now. {formatCount(done)} photos are done and saved.
                {resumeAt ? ` TripSort will try again at ${timeOf(resumeAt)}.` : ''}
              </span>
            </div>
          )}
          {message && status !== 'paused-quota' && <p className="banner banner-error" style={{ marginTop: 24 }}>{message}</p>}
          {status === 'done' && (
            <p className="banner banner-success" style={{ marginTop: 24 }}>
              {formatCount(done)} analysed · {formatCount(total - done)} kept laptop labels.
            </p>
          )}

          <div className="btn-row" style={{ marginTop: 26 }}>
            {running && (
              <button type="button" className="btn btn-primary" onClick={onStop}>
                Stop sending
              </button>
            )}
            {status === 'paused-quota' && (
              <>
                <button type="button" className="btn btn-primary" onClick={onTryNow}>
                  Try now
                </button>
                <button type="button" className="btn btn-ghost" onClick={onFinishOnLaptop}>
                  Finish the rest on laptop
                </button>
              </>
            )}
            {status === 'stopped' && (
              <button type="button" className="btn btn-primary" onClick={onResume}>
                Resume Gemini analysis
              </button>
            )}
            {(running || status === 'paused-quota') && onSwitchHybrid && (
              <button type="button" className="btn btn-ghost" onClick={onSwitchHybrid}>
                Switch to Laptop + Gemini
              </button>
            )}
            <button type="button" className="btn btn-quiet" onClick={onKeepUsing}>
              {running ? 'Keep using the app while it runs' : 'Back to photos'}
            </button>
          </div>
          <p className="muted" style={{ fontSize: 14, marginTop: 18 }}>
            Your folders already work with laptop results. Gemini answers replace them photo by photo as they arrive.
            Keep the laptop open: closing the lid pauses it.
          </p>
        </section>

        <div className="scan-side">
          <section className="card">
            <div className="card-label">When Google&apos;s limit is hit</div>
            <p className="muted" style={{ margin: '10px 0 0' }}>
              TripSort waits and tries again (2 s, 4 s, 8 s… up to a minute). If it keeps failing for 5 minutes it pauses, keeps
              everything done so far, and tries again later.
            </p>
          </section>
          <section className="card">
            <div className="card-label">When you stop or close the tab</div>
            <p className="muted" style={{ margin: '10px 0 0' }}>
              Next time you open TripSort it offers to resume from where it stopped. Nothing is sent twice.
            </p>
          </section>
        </div>
      </div>
    </main>
  )
}
