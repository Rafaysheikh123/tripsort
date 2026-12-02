// Final review before creating the output folders.
import { useEffect, useMemo, useRef, useState } from 'react'
import { dayLabel } from '../lib/days.js'
import { getAllPhotos, putPhotos } from '../lib/db.js'
import { buildOutputPlan, ensureReadWritePermission, writeOutput } from '../lib/fs.js'
import { UNKNOWN_PLACE } from '../lib/places.js'

const FIVE_GB = 5 * 1024 * 1024 * 1024

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export default function ReviewScreen({
  folderName,
  dirHandle,
  dayGroups,
  sceneGroups,
  peopleData,
  dupGroups,
  blurryPhotos,
  bestPhotos,
  placeGroups,
  counts,
  blurThreshold,
  faceEps,
  clipDevice,
  faceBackend,
  faces,
  people,
  scannedPhotos,
  onBack,
  onStartOver,
}) {
  const [mode, setMode] = useState('copy')
  const [includeDay, setIncludeDay] = useState(true)
  const [includeScene, setIncludeScene] = useState(true)
  const [includePerson, setIncludePerson] = useState(true)
  const [includeBest, setIncludeBest] = useState(true)
  // By Place is ticked by default only when some photos have GPS.
  const [includePlace, setIncludePlace] = useState(() =>
    placeGroups.some((g) => g.title !== UNKNOWN_PLACE),
  )
  const [allDbPhotos, setAllDbPhotos] = useState(null)
  const [writing, setWriting] = useState(false)
  const [writeProgress, setWriteProgress] = useState(null)
  const [writeResult, setWriteResult] = useState(null)
  const [movedDone, setMovedDone] = useState(false)
  const [error, setError] = useState(null)
  const abortRef = useRef(null)

  const dupCount = dupGroups
    ? dupGroups.reduce((sum, g) => sum + g.photos.filter((p) => !p.isBestInDup).length, 0)
    : 0
  const blurryCount = blurryPhotos ? blurryPhotos.length : 0

  // Load skipped (HEIC/video) records lazily once when entering review for exact size calculation.
  useEffect(() => {
    let cancelled = false
    getAllPhotos()
      .then((rows) => {
        if (!cancelled) setAllDbPhotos(rows)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const effectivePhotos = allDbPhotos ?? scannedPhotos
  const bestList = bestPhotos || []

  // The same choices are used for the size preview and for the real write.
  function planFor(allPhotos) {
    return buildOutputPlan({
      allPhotos,
      faces,
      people,
      mode,
      includeDay: mode === 'move' ? true : includeDay,
      includeScene: mode === 'move' ? false : includeScene,
      includePerson: mode === 'move' ? false : includePerson,
      bestPhotos: bestList,
      includeBest: mode === 'copy' && includeBest,
      placeGroups,
      includePlace: mode === 'copy' && includePlace,
    })
  }

  const plan = useMemo(
    () => planFor(effectivePhotos),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectivePhotos, faces, people, mode, includeDay, includeScene, includePerson, includeBest, includePlace, bestPhotos, placeGroups],
  )

  function handleModeChange(nextMode) {
    if (nextMode === mode) return
    if (nextMode === 'move') {
      const ok = window.confirm(
        'Move mode moves each original file into one folder (Duplicates, Blurry, Unsorted, Videos, or By Day) and deletes the original after verifying the copied size. By Scene, By Person, Best 20 and By Place are skipped. Continue?',
      )
      if (!ok) return
    }
    setMode(nextMode)
  }

  function buildLogText(result) {
    const lines = [
      'TripSort Export Log',
      `Timestamp: ${new Date().toISOString()}`,
      `Folder: ${folderName}`,
      `Mode: ${mode}`,
      `Sets: By Day=${mode === 'move' || includeDay}, By Scene=${mode === 'copy' && includeScene}, By Person=${mode === 'copy' && includePerson}, Best 20=${mode === 'copy' && includeBest}, By Place=${mode === 'copy' && includePlace}`,
      `Settings: blurThreshold=${blurThreshold}, faceEps=${faceEps}, clipDevice=${clipDevice || 'n/a'}, faceBackend=${faceBackend || 'n/a'}`,
      '',
      'Counts:',
      `  By Day (${dayGroups.length} days): ${dayGroups.reduce((s, g) => s + g.photos.length, 0)}`,
      ...(sceneGroups
        ? [`  By Scene (${sceneGroups.length} scenes): ${sceneGroups.reduce((s, g) => s + g.photos.length, 0)}`]
        : []),
      ...(peopleData
        ? [`  By Person (${peopleData.cards.length} people): ${peopleData.cards.reduce((s, c) => s + c.photos.length, 0)}`]
        : []),
      `  Best 20: ${bestList.length}`,
      `  By Place (${placeGroups.length} places): ${placeGroups.reduce((s, g) => s + g.photos.length, 0)}`,
      `  Duplicates: ${dupCount}`,
      `  Blurry: ${blurryCount}`,
      `  Unsorted (HEIC): ${counts.heic}`,
      `  Videos: ${counts.videos}`,
      `  Scan errors: ${counts.errors}`,
      '',
      `Files written: ${result?.written ?? plan.tasks.length}`,
      `Already there: ${result?.alreadyThere ?? 0}`,
      `Failed: ${result?.failures?.length ?? 0}`,
    ]
    if (result?.failures?.length) {
      lines.push('', 'Failures:')
      for (const f of result.failures) {
        lines.push(`  - ${f.path} -> ${f.dest}: ${f.reason}`)
      }
    }
    return lines.join('\n') + '\n'
  }

  async function handleCreateFolders() {
    setError(null)
    if (!dirHandle) {
      setError('Folder handle is unavailable. Please choose the folder again.')
      return
    }
    const granted = await ensureReadWritePermission(dirHandle)
    if (!granted) {
      setError('Read/write permission was not granted for this folder.')
      return
    }

    const latestPhotos = await getAllPhotos()
    const latestPlan = planFor(latestPhotos)

    if (mode === 'move') {
      const confirmedMove = window.confirm(
        `This will delete ${latestPlan.tasks.length.toLocaleString()} original files after copying them. Continue?`,
      )
      if (!confirmedMove) return
    }

    const controller = new AbortController()
    abortRef.current = controller
    setWriting(true)
    setWriteResult(null)
    setWriteProgress({ done: 0, total: latestPlan.tasks.length })

    try {
      const prelimLog = buildLogText(null)
      const result = await writeOutput(dirHandle, latestPlan.tasks, {
        mode,
        logText: prelimLog,
        onProgress: setWriteProgress,
        signal: controller.signal,
      })

      // Update tripsort-log.txt with final written & failure counts.
      try {
        const rootOut = await dirHandle.getDirectoryHandle('TripSort Sorted', { create: true })
        const logHandle = await rootOut.getFileHandle('tripsort-log.txt', { create: true })
        const writable = await logHandle.createWritable()
        await writable.write(buildLogText(result))
        await writable.close()
      } catch (logErr) {
        console.warn('Could not update final tripsort-log.txt:', logErr)
      }

      if (mode === 'move' && result.movedPaths.length > 0) {
        const movedSet = new Set(result.movedPaths)
        const updatedAll = latestPhotos.map((p) =>
          movedSet.has(p.path) ? { ...p, status: 'moved' } : p,
        )
        const movedRecords = updatedAll.filter((p) => movedSet.has(p.path))
        await putPhotos(movedRecords)
        setAllDbPhotos(updatedAll)
        setMovedDone(true)
      }

      setWriteResult(result)
    } catch (err) {
      setError(err?.message || 'Failed while creating output folders.')
    } finally {
      abortRef.current = null
      setWriting(false)
    }
  }

  function handleCancelWrite() {
    abortRef.current?.abort()
  }

  const pct =
    writeProgress && writeProgress.total > 0
      ? Math.min(100, Math.round((writeProgress.done / writeProgress.total) * 100))
      : 0

  return (
    <section className="review-screen">
      <div className="results-topbar">
        <div>
          <h2>Review &amp; Create folders — {folderName}</h2>
          <p className="results-summary">
            Output folder: <code>{folderName}/TripSort Sorted/</code>
          </p>
        </div>
        <div className="review-actions-top">
          <button type="button" className="secondary-btn" onClick={onBack} disabled={writing}>
            ← Back to photos
          </button>
          <button type="button" className="secondary-btn" onClick={onStartOver} disabled={writing}>
            Start over
          </button>
        </div>
      </div>

      <div className="review-grid">
        <section className="review-card">
          <h3>Summary counts</h3>
          <ul className="review-counts">
            <li>
              <span>By Day ({dayGroups.length} days)</span>
              <strong>{dayGroups.reduce((s, g) => s + g.photos.length, 0).toLocaleString()}</strong>
            </li>
            <li>
              <span>By Scene ({sceneGroups ? sceneGroups.length : 0} scenes)</span>
              <strong>
                {(sceneGroups ? sceneGroups.reduce((s, g) => s + g.photos.length, 0) : 0).toLocaleString()}
              </strong>
            </li>
            <li>
              <span>By Person ({peopleData ? peopleData.cards.length : 0} people)</span>
              <strong>
                {(peopleData
                  ? peopleData.cards.reduce((s, c) => s + c.photos.length, 0)
                  : 0
                ).toLocaleString()}
              </strong>
            </li>
            <li>
              <span>Best 20</span>
              <strong>{bestList.length.toLocaleString()}</strong>
            </li>
            <li>
              <span>By Place ({placeGroups.length} places)</span>
              <strong>
                {placeGroups.reduce((s, g) => s + g.photos.length, 0).toLocaleString()}
              </strong>
            </li>
            <li>
              <span>Duplicates (always created)</span>
              <strong>{dupCount.toLocaleString()}</strong>
            </li>
            <li>
              <span>Blurry (always created)</span>
              <strong>{blurryCount.toLocaleString()}</strong>
            </li>
            <li>
              <span>Unsorted / HEIC (always created)</span>
              <strong>{counts.heic.toLocaleString()}</strong>
            </li>
            <li>
              <span>Videos (always created)</span>
              <strong>{counts.videos.toLocaleString()}</strong>
            </li>
          </ul>

          <div className="review-breakdowns">
            {dayGroups.length > 0 && (
              <details>
                <summary>Per-day breakdown ({dayGroups.length})</summary>
                <ul>
                  {dayGroups.map((g) => (
                    <li key={g.dateKey}>
                      {dayLabel(g.day, g.date)} — {g.photos.length}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {sceneGroups && sceneGroups.length > 0 && (
              <details>
                <summary>Per-scene breakdown ({sceneGroups.length})</summary>
                <ul>
                  {sceneGroups.map((g) => (
                    <li key={g.key}>
                      {g.title} — {g.photos.length}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {peopleData && peopleData.cards.length > 0 && (
              <details>
                <summary>Per-person breakdown ({peopleData.cards.length})</summary>
                <ul>
                  {peopleData.cards.map((c) => (
                    <li key={c.person.personId}>
                      {c.person.name} — {c.photos.length} photos ({c.person.faceCount} faces)
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </section>

        <section className="review-card">
          <h3>Export settings</h3>

          <fieldset className="review-fieldset" disabled={writing}>
            <legend>Mode</legend>
            <label className="radio-row">
              <input
                type="radio"
                name="export-mode"
                checked={mode === 'copy'}
                onChange={() => handleModeChange('copy')}
              />
              <span>Copy (recommended — originals stay untouched)</span>
            </label>
            <label className="radio-row">
              <input
                type="radio"
                name="export-mode"
                checked={mode === 'move'}
                onChange={() => handleModeChange('move')}
              />
              <span>Move (one folder per photo, deletes originals after size check)</span>
            </label>
          </fieldset>

          <fieldset className="review-fieldset" disabled={writing}>
            <legend>Folders to create</legend>
            <label className="check-row">
              <input
                type="checkbox"
                checked={mode === 'move' || includeDay}
                disabled={mode === 'move'}
                onChange={(e) => setIncludeDay(e.target.checked)}
              />
              <span>By Day</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={mode === 'copy' && includeScene}
                disabled={mode === 'move'}
                onChange={(e) => setIncludeScene(e.target.checked)}
              />
              <span>By Scene {mode === 'move' && '(skipped in Move mode)'}</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={mode === 'copy' && includePerson}
                disabled={mode === 'move'}
                onChange={(e) => setIncludePerson(e.target.checked)}
              />
              <span>By Person {mode === 'move' && '(skipped in Move mode)'}</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={mode === 'copy' && includeBest && bestList.length > 0}
                disabled={mode === 'move' || bestList.length === 0}
                onChange={(e) => setIncludeBest(e.target.checked)}
              />
              <span>
                Best 20 {mode === 'move' ? '(skipped in Move mode)' : bestList.length === 0 && '(not picked yet)'}
              </span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={mode === 'copy' && includePlace}
                disabled={mode === 'move'}
                onChange={(e) => setIncludePlace(e.target.checked)}
              />
              <span>By Place {mode === 'move' && '(skipped in Move mode)'}</span>
            </label>
            <p className="review-note">
              Duplicates, Blurry, Unsorted, and Videos are always created.
            </p>
          </fieldset>

          <div className="size-summary">
            <span>
              {plan.tasks.length.toLocaleString()} file {mode === 'move' ? 'moves' : 'copies'} ·{' '}
              <strong>{formatBytes(plan.totalBytes)}</strong>
            </span>
          </div>

          {plan.totalBytes > FIVE_GB && (
            <p className="warning">
              Warning: total size to copy exceeds 5 GB ({formatBytes(plan.totalBytes)}). Make sure
              you have enough free disk space.
            </p>
          )}

          {error && <p className="warning">{error}</p>}

          {writing ? (
            <div className="pass-banner">
              <div className="pass-banner-head">
                <span>Writing files…</span>
                <span className="progress-text">
                  {writeProgress?.done.toLocaleString()} / {writeProgress?.total.toLocaleString()}
                </span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <div>
                <button type="button" className="secondary-btn" onClick={handleCancelWrite}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleCreateFolders}
              disabled={plan.tasks.length === 0 || movedDone}
            >
              Create folders
            </button>
          )}

          {movedDone && (
            <p className="warning">Originals were moved. Choose the folder again or Start over.</p>
          )}

          {writeResult && (
            <div className="write-result">
              <p className="done-banner">
                {writeResult.cancelled ? 'Cancelled' : 'Done'} —{' '}
                {writeResult.written.toLocaleString()} files written
                {writeResult.alreadyThere > 0
                  ? `, ${writeResult.alreadyThere.toLocaleString()} already there`
                  : ''}{' '}
                to TripSort Sorted
              </p>
              {writeResult.failures.length > 0 && (
                <div className="warning">
                  <strong>{writeResult.failures.length} files failed:</strong>
                  <ul>
                    {writeResult.failures.map((f, idx) => (
                      <li key={`${f.path}-${idx}`}>
                        <code>{f.path}</code>: {f.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </section>
  )
}
