// Create folders: the folder tree that will be written, Copy or Move, size, and the write itself.
import { useEffect, useMemo, useRef, useState } from 'react'
import { getAllPhotos, putPhotos } from '../lib/db.js'
import { buildOutputPlan, ensureReadWritePermission, writeOutput } from '../lib/fs.js'
import { UNKNOWN_PLACE } from '../lib/places.js'
import { Icon, Logo, ThemeToggle } from './ui.jsx'
import { formatCount, plural } from '../lib/format.js'
import useThumbUrls from './useThumbUrls.js'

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
  modeBadge,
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
  const [writingTasks, setWritingTasks] = useState(null)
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
    setWritingTasks(latestPlan.tasks)
    measureRows()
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
      setWritingTasks(null)
    }
  }

  function handleCancelWrite() {
    abortRef.current?.abort()
  }

  const pct =
    writeProgress && writeProgress.total > 0
      ? Math.min(100, Math.round((writeProgress.done / writeProgress.total) * 100))
      : 0

  // Files per top-level folder, from the same plan that will be written.
  const planCounts = useMemo(() => {
    const map = {}
    for (const task of plan.tasks) map[task.segments[0]] = (map[task.segments[0]] || 0) + 1
    return map
  }, [plan])

  const isMove = mode === 'move'
  const sceneTotal = sceneGroups ? sceneGroups.reduce((s, g) => s + g.photos.length, 0) : 0
  const personTotal = peopleData ? peopleData.cards.reduce((s, c) => s + c.photos.length, 0) : 0
  const placeTotal = placeGroups.reduce((s, g) => s + g.photos.length, 0)
  const optionalRows = [
    { seg: 'By Day', detail: plural(dayGroups.length, 'day'), on: isMove || includeDay, set: setIncludeDay, locked: isMove, fallback: dayGroups.reduce((s, g) => s + g.photos.length, 0) },
    { seg: 'By Scene', detail: plural(sceneGroups?.length || 0, 'scene'), on: !isMove && includeScene, set: setIncludeScene, locked: isMove, fallback: sceneTotal },
    { seg: 'By Person', detail: plural(peopleData?.cards.length || 0, 'person', 'people'), on: !isMove && includePerson, set: setIncludePerson, locked: isMove, fallback: personTotal },
    { seg: 'Best 20', detail: bestList.length === 0 ? 'not picked yet' : null, on: !isMove && includeBest && bestList.length > 0, set: setIncludeBest, locked: isMove || bestList.length === 0, fallback: bestList.length },
    { seg: 'By Place', detail: plural(placeGroups.length, 'place'), on: !isMove && includePlace, set: setIncludePlace, locked: isMove, fallback: placeTotal },
  ]
  const fixedRows = [
    { seg: 'Duplicates', name: 'Duplicates' },
    { seg: 'Blurry', name: 'Blurry' },
    { seg: 'Unsorted', name: 'Unsorted · HEIC files' },
    { seg: 'Videos', name: 'Videos' },
  ]
  const sortedTotal = dayGroups.reduce((s, g) => s + g.photos.length, 0) + dupCount + blurryCount

  // Motion: a few real thumbnails of the files being written fly into their folder rows.
  // The sample changes every 8 files, so the animation never slows the writing.
  const treeRef = useRef(null)
  const rowRefs = useRef({})
  const [flyTargets, setFlyTargets] = useState(null)

  // Row positions are measured once when writing starts; the tree doesn't move while it writes.
  function measureRows() {
    const centers = {}
    for (const [seg, el] of Object.entries(rowRefs.current)) {
      if (el) centers[seg] = el.offsetTop + el.offsetHeight / 2 - 17
    }
    setFlyTargets({ centers, startY: (treeRef.current?.offsetHeight || 360) / 3 })
  }
  const sampleAt = writing && writeProgress ? Math.floor(writeProgress.done / 8) * 8 : -1
  const flying = useMemo(() => {
    if (sampleAt < 0 || !writingTasks) return []
    const picked = []
    const seen = new Set()
    for (const task of writingTasks.slice(sampleAt, sampleAt + 24)) {
      if (picked.length >= 4) break
      if (seen.has(task.path) || task.segments[0] === 'Videos' || task.segments[0] === 'Unsorted') continue
      seen.add(task.path)
      picked.push({ path: task.path, seg: task.segments[0] })
    }
    return picked
  }, [sampleAt, writingTasks])
  const flyUrls = useThumbUrls(flying)

  function flyStyle(item, i) {
    const rowCenter = flyTargets?.centers[item.seg] ?? 60
    const startY = flyTargets?.startY ?? 120
    return {
      top: 0,
      '--sx': '140px',
      '--sy': `${startY}px`,
      '--tx': '-24px',
      '--ty': `${rowCenter}px`,
      '--r': `${i % 2 ? 9 : -11}deg`,
      animationDelay: `${i * 0.6}s`,
    }
  }

  const writtenSoFar = writeProgress ? writeProgress.done : 0

  return (
    <main className="page create-screen">
      <div className="scan-top">
        <Logo suffix={folderName} />
        <div className="scan-top-right">
          {modeBadge}
          <button type="button" className="btn btn-ghost" onClick={onBack} disabled={writing}>
            <Icon name="back" size={18} />
            Back to photos
          </button>
          <ThemeToggle />
          <button type="button" className="btn btn-quiet" onClick={onStartOver} disabled={writing}>
            Start over
          </button>
        </div>
      </div>

      <h1 className="create-title">Ready to sort {formatCount(sortedTotal)} photos</h1>
      <p className="create-lede">
        This is what will appear inside your <strong>{folderName}</strong> folder.
      </p>

      <div className="create-layout">
        <section className="card tree-card" ref={treeRef} aria-label="Folders that will be created">
          <div className="tree-head">
            <Icon name="folder" size={20} />
            TripSort Sorted
            {(writing || writeResult) && (
              <span className="tree-written" aria-live="polite">
                Written {formatCount(writtenSoFar)} of {formatCount(writeProgress?.total)}
              </span>
            )}
          </div>
          {optionalRows.map((row) => (
            <label
              key={row.seg}
              ref={(el) => (rowRefs.current[row.seg] = el)}
              className={['tree-row', !row.on && 'is-off', writing && row.on && 'is-writing'].filter(Boolean).join(' ')}
            >
              <input
                type="checkbox"
                checked={row.on}
                disabled={row.locked || writing}
                onChange={(e) => row.set(e.target.checked)}
              />
              <span className="tree-name">
                {row.seg}
                {(row.detail || (isMove && row.seg !== 'By Day')) && (
                  <span className="muted"> · {isMove && row.seg !== 'By Day' ? 'skipped in Move mode' : row.detail}</span>
                )}
              </span>
              <span className="tree-count">{formatCount(planCounts[row.seg] ?? row.fallback)}</span>
            </label>
          ))}
          {fixedRows.map((row) => (
            <div
              key={row.seg}
              ref={(el) => (rowRefs.current[row.seg] = el)}
              className={writing ? 'tree-row is-fixed is-writing' : 'tree-row is-fixed'}
            >
              <span className="tree-name">{row.name}</span>
              <span className="tree-count">{formatCount(planCounts[row.seg] || 0)}</span>
            </div>
          ))}
          {flying.map((item, i) =>
            flyUrls[item.path] ? (
              <img key={`${sampleAt}-${item.path}`} className="write-print" src={flyUrls[item.path]} alt="" style={flyStyle(item, i)} />
            ) : null,
          )}
        </section>

        <div className="create-side">
          <section className="card">
            <fieldset className="mode-fieldset" disabled={writing}>
              <legend>How</legend>
              <label className={mode === 'copy' ? 'mode-card is-checked' : 'mode-card'}>
                <input type="radio" name="export-mode" checked={mode === 'copy'} onChange={() => handleModeChange('copy')} />
                <span>
                  <strong>Copy (recommended)</strong>
                  <span>Your originals stay exactly where they are.</span>
                </span>
              </label>
              <label className={mode === 'move' ? 'mode-card is-checked' : 'mode-card'}>
                <input type="radio" name="export-mode" checked={mode === 'move'} onChange={() => handleModeChange('move')} />
                <span>
                  <strong>Move</strong>
                  <span>One folder per photo. Originals are deleted after a size check.</span>
                </span>
              </label>
            </fieldset>
          </section>

          <section className="card">
            <div className="size-line">
              <span>{isMove ? 'Will be moved' : 'Will be copied'}</span>
              <strong>{plural(plan.tasks.length, 'file')}</strong>
            </div>
            <div className="size-line">
              <span>Total size</span>
              <strong>{formatBytes(plan.totalBytes)}</strong>
            </div>
          </section>

          {plan.totalBytes > FIVE_GB && (
            <p className="banner banner-warn">
              <Icon name="info" size={18} />
              <span>
                This is more than 5 GB ({formatBytes(plan.totalBytes)}). Make sure the disk has enough free space.
              </span>
            </p>
          )}

          {error && <p className="banner banner-error">{error}</p>}

          {writing ? (
            <div>
              <div
                className="bar"
                role="progressbar"
                aria-label="Files written"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="bar-fill" style={{ width: `${pct}%` }} />
              </div>
              <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 14 }} onClick={handleCancelWrite}>
                Cancel
              </button>
            </div>
          ) : (
            !writeResult && (
              <div>
                <button
                  type="button"
                  className="btn btn-primary btn-lg btn-block"
                  onClick={handleCreateFolders}
                  disabled={plan.tasks.length === 0 || movedDone}
                >
                  <Icon name="folder" size={20} />
                  Create folders
                </button>
                <p className="create-note">Chrome will ask once for permission to write to this folder.</p>
              </div>
            )
          )}

          {movedDone && (
            <p className="banner banner-warn">
              <span>Originals were moved. Choose the folder again or Start over.</span>
            </p>
          )}

          {writeResult && (
            <section className="card done-card" aria-live="polite">
              <h3>
                {writeResult.cancelled
                  ? `Cancelled after ${plural(writeResult.written, 'file')}`
                  : `Done! ${plural(writeResult.written, 'file')} written`}
              </h3>
              <p>
                Open <code>{folderName}/TripSort Sorted/</code> in Finder or File Explorer.
                {writeResult.alreadyThere > 0 && ` ${formatCount(writeResult.alreadyThere)} were already there.`}
              </p>
              {writeResult.failures.length > 0 && (
                <div className="banner banner-error">
                  <span>
                    <strong>{plural(writeResult.failures.length, 'file')} failed:</strong>
                    <ul>
                      {writeResult.failures.map((f, idx) => (
                        <li key={`${f.path}-${idx}`}>
                          <code>{f.path}</code>: {f.reason}
                        </li>
                      ))}
                    </ul>
                  </span>
                </div>
              )}
              <div className="btn-row" style={{ marginTop: 16 }}>
                {!movedDone && (
                  <button type="button" className="btn btn-ghost" onClick={handleCreateFolders}>
                    Write again
                  </button>
                )}
                <button type="button" className="btn btn-quiet" onClick={onBack}>
                  Back to photos
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  )
}
