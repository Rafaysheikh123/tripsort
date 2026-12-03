// Folder dashboard: sidebar of folders (days, scenes, people, places, highlights, clean up),
// top bar with search and Create folders, and a square grid for the open folder.
import { useMemo, useState } from 'react'
import { dayLabel } from '../lib/days.js'
import { UNKNOWN_PLACE } from '../lib/places.js'
import { MAX_BLUR_THRESHOLD, MIN_BLUR_THRESHOLD } from '../lib/qualityPass.js'
import AiSummary from './AiSummary.jsx'
import BestView from './BestView.jsx'
import PeopleCards from './PeopleCards.jsx'
import PhotoTiles, { Tile } from './PhotoTiles.jsx'
import PlacesView from './PlacesView.jsx'
import { DeviceBadges } from './ProgressBar.jsx'
import { buildSteps } from './steps.js'
import SearchView from './SearchView.jsx'
import { Icon, Logo, ThemeToggle } from './ui.jsx'
import { formatCount, plural } from '../lib/format.js'
import useCoverColours from './useCoverColours.js'
import useThumbUrls from './useThumbUrls.js'

const SIDEBAR_CAP = 8
const MAX_DUP_PAGE_THUMBS = 300

const HOW = {
  person: 'Faces grouped with DBSCAN on your laptop',
  unknown: 'Faces that matched nobody; these photos get no person folder',
  best: 'Sharpest photos, spread across days and scenes',
  search: 'Your words matched to photos with CLIP text embeddings',
  duplicates: 'Near-identical shots, grouped by CLIP cosine similarity',
  blurry: 'Low Laplacian variance sharpness score',
}

const shortDate = (date) => new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

// Every folder in the sidebar, grouped into sections (AI_MODES.md section 6 order).
// Sections without data yet show a waiting line. Each folder says how it was found.
function buildSections({ groups, sceneGroups, peopleData, placeGroups, bestPhotos, dupGroups, blurryPhotos, dayTitles }) {
  const sections = []

  sections.push({
    label: 'Days',
    rows: groups.map((g) => {
      const title = dayTitles?.get(g.dateKey)?.title
      return {
        id: `day:${g.dateKey}`,
        kind: 'day',
        kicker: title ? `Days · ${shortDate(g.date)}` : 'Days',
        name: title ? `Day ${g.day} · ${title}` : dayLabel(g.day, g.date),
        photos: g.photos,
        how: title ? 'From the date each photo was taken · title by Gemini' : 'From the date each photo was taken',
        improve: !title,
      }
    }),
  })

  sections.push({
    label: 'Highlights',
    rows: [
      { id: 'best', kind: 'best', kicker: 'Highlights', name: 'Best 20', icon: 'star', count: bestPhotos ? bestPhotos.length : null },
      { id: 'search', kind: 'search', kicker: 'Highlights', name: 'Search', icon: 'search', count: null },
    ],
  })

  if (placeGroups.length > 0) {
    sections.push({
      label: 'Places',
      rows: placeGroups.map((g) => {
        const unknown = g.title === UNKNOWN_PLACE
        return {
          id: `place:${g.key}`,
          kind: 'place',
          kicker: 'Places',
          name: g.title,
          photos: g.photos,
          tag: g.guess ? 'Gemini guess' : null,
          how: g.guess ? 'Gemini guess from the photos themselves' : unknown ? 'No GPS in these photos' : 'From GPS · areas of about 1 km',
          summary: unknown ? null : { kind: 'place', label: g.title },
          improve: unknown,
        }
      }),
    })
  }

  sections.push({
    label: 'Scenes',
    waiting: sceneGroups ? null : 'Tagging scenes…',
    rows: (sceneGroups || []).map((g) => {
      const checked = g.photos.filter((p) => p.sceneSource === 'gemini').length
      return {
        id: `scene:${g.key}`,
        kind: 'scene',
        kicker: 'Scenes',
        name: g.title,
        photos: g.photos,
        how: checked ? `CLIP on your laptop · ${checked} relabelled by Gemini` : 'CLIP on your laptop · zero-shot classification',
        summary: g.key === 'Other' ? null : { kind: 'scene', label: g.title },
        improve: true,
      }
    }),
  })

  const peopleRows = []
  if (peopleData) {
    peopleRows.push({ id: 'people', kind: 'people', name: "Who's who?", icon: 'users', count: peopleData.cards.length })
    // Person folders never get a Gemini summary: face groups are never sent to any API.
    for (const card of peopleData.cards) {
      if (card.photos.length === 0) continue
      peopleRows.push({ id: `person:${card.person.personId}`, kind: 'person', kicker: 'People', name: card.person.name, photos: card.photos })
    }
    if (peopleData.unknownPhotos.length > 0) {
      peopleRows.push({ id: 'unknown', kind: 'unknown', kicker: 'People', name: 'Unknown', photos: peopleData.unknownPhotos })
    }
  }
  sections.push({ label: 'People', waiting: peopleData ? null : 'Finding faces…', rows: peopleRows })

  const dupCount = dupGroups ? dupGroups.reduce((sum, g) => sum + g.photos.filter((p) => !p.isBestInDup).length, 0) : null
  sections.push({
    label: 'Clean up',
    rows: [
      { id: 'duplicates', kind: 'duplicates', kicker: 'Clean up', name: 'Duplicates', icon: 'info', count: dupCount },
      { id: 'blurry', kind: 'blurry', kicker: 'Clean up', name: 'Blurry', icon: 'info', count: blurryPhotos ? blurryPhotos.length : null, improve: true },
    ],
  })

  return sections
}

function rowCount(row) {
  if (row.photos) return row.photos.length
  return row.count
}

function DuplicateSets({ dupGroups, onToggleKeep }) {
  const [pageStart, setPageStart] = useState(0)
  const safeStart = pageStart >= dupGroups.length ? 0 : pageStart

  // A page holds whole sets, up to ~300 thumbnails.
  const pageEnd = useMemo(() => {
    let thumbs = 0
    let idx = safeStart
    while (idx < dupGroups.length) {
      const count = dupGroups[idx].photos.length
      if (idx > safeStart && thumbs + count > MAX_DUP_PAGE_THUMBS) break
      thumbs += count
      idx += 1
    }
    return idx
  }, [dupGroups, safeStart])

  const shownGroups = useMemo(() => dupGroups.slice(safeStart, pageEnd), [dupGroups, safeStart, pageEnd])
  const shownPhotos = useMemo(() => shownGroups.flatMap((g) => g.photos), [shownGroups])
  const urls = useThumbUrls(shownPhotos)

  if (dupGroups.length === 0) {
    return <p className="empty-state">No exact or near-duplicate photos found.</p>
  }

  function handlePrev() {
    let thumbs = 0
    let idx = safeStart
    while (idx > 0) {
      const count = dupGroups[idx - 1].photos.length
      if (idx < safeStart && thumbs + count > MAX_DUP_PAGE_THUMBS) break
      thumbs += count
      idx -= 1
    }
    setPageStart(idx)
    window.scrollTo({ top: 0 })
  }

  // Running tile number across the sets, for the rise stagger.
  const firstIndex = []
  shownGroups.reduce((n, g, i) => ((firstIndex[i] = n), n + g.photos.length), 0)
  return (
    <>
      {shownGroups.map((group, i) => (
        <section key={group.dupGroup} className="dup-set">
          <div className="dup-set-head">
            <span>
              Set {safeStart + i + 1} · {group.photos.length} photos
            </span>
            <span>Click a photo to keep it instead</span>
          </div>
          <div className="tile-grid">
            {group.photos.map((photo, j) => (
              <Tile
                key={photo.path}
                photo={photo}
                url={urls[photo.path]}
                index={firstIndex[i] + j}
                best={photo.isBestInDup}
                dim={!photo.isBestInDup}
                title={photo.isBestInDup ? `${photo.path}: kept` : `${photo.path}: click to keep this one instead`}
                onClick={(p) => onToggleKeep(p.path)}
              />
            ))}
          </div>
        </section>
      ))}
      {(safeStart > 0 || pageEnd < dupGroups.length) && (
        <div className="pager">
          {safeStart > 0 && (
            <button type="button" className="btn btn-ghost" onClick={handlePrev}>
              Previous sets
            </button>
          )}
          {pageEnd < dupGroups.length && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setPageStart(pageEnd)
                window.scrollTo({ top: 0 })
              }}
            >
              Next sets ({dupGroups.length - pageEnd} left)
            </button>
          )}
        </div>
      )}
    </>
  )
}

export default function PhotoGrid({
  folderName,
  dirHandle,
  scannedPhotos,
  groups,
  sceneGroups,
  peopleData,
  dupGroups,
  blurryPhotos,
  bestPhotos,
  placeGroups,
  placeNames,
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
  gemini,
  onBlurThresholdChange,
  onFaceEpsChange,
  onRegroupFaces,
  onRenamePerson,
  onMergePeople,
  onNotThisPerson,
  onToggleDupKeep,
  onToggleBlurryKeep,
  onPlaceNames,
  onPause,
  onResume,
  onRetryPass,
  onShowProgress,
  onOpenReview,
  onStartOver,
}) {
  const [selectedId, setSelectedId] = useState(null)
  const [openSections, setOpenSections] = useState(() => new Set())
  const [summaryFor, setSummaryFor] = useState(null)
  const [searchText, setSearchText] = useState('')
  const [query, setQuery] = useState('')
  const geminiOn = gemini.mode !== 'gpu'
  const dayTitles = gemini.answers.dayTitle
  const grun = gemini.run

  const sections = useMemo(
    () => buildSections({ groups, sceneGroups, peopleData, placeGroups, bestPhotos, dupGroups, blurryPhotos, dayTitles: geminiOn ? dayTitles : null }),
    [groups, sceneGroups, peopleData, placeGroups, bestPhotos, dupGroups, blurryPhotos, geminiOn, dayTitles],
  )
  const allRows = useMemo(() => sections.flatMap((s) => s.rows), [sections])
  // A folder can disappear (a merged person, a kept blurry photo); then the first day opens.
  const current = allRows.find((r) => r.id === selectedId) || allRows.find((r) => r.kind === 'day') || null

  // Rows shown in the sidebar: the first few of each section, all of them after "Show all",
  // and always the open folder.
  const visibleSections = sections.map((section) => {
    const showAll = openSections.has(section.label) || section.rows.length <= SIDEBAR_CAP + 1
    const rows = showAll
      ? section.rows
      : section.rows.filter((row, i) => i < SIDEBAR_CAP || row.id === current?.id)
    return { ...section, visibleRows: rows, hidden: section.rows.length - rows.length }
  })
  const coverPaths = visibleSections.flatMap((s) => s.visibleRows.filter((r) => r.photos?.length).map((r) => r.photos[0].path))
  const colours = useCoverColours(coverPaths)

  const steps = buildSteps({ progress: null, scanResult: { counts }, sceneGroups, dupGroups, peopleData, sceneProgress, modelProgress, qualityProgress, faceProgress, failedPass })
  const runningStep = steps.find((s) => s.active && !s.done)
  const live = runningStep?.progress
  const livePct = live && live.total > 0 ? Math.min(100, Math.round((live.done / live.total) * 100)) : 0
  const liveIndeterminate =
    !isPaused && (!live || live.total === 0 || ['loading-model', 'labeling', 'duplicates', 'clustering'].includes(live.stage))

  const totalSorted = groups.reduce((sum, g) => sum + g.photos.length, 0)
  const showSummary = current && summaryFor === current.id

  // The photos "Improve with Gemini" may look at for this folder (only the unsure ones are sent).
  function improvePaths(folder) {
    if (folder.kind === 'blurry') return (blurryPhotos || []).map((p) => p.path)
    return (folder.photos || []).map((p) => p.path)
  }

  function select(id) {
    setSelectedId(id)
    window.scrollTo({ top: 0 })
  }

  function runSearch(words) {
    const trimmed = words.trim()
    if (!trimmed) return
    setSearchText(trimmed)
    setQuery(trimmed)
    select('search')
  }

  function renderFolder() {
    if (!current) {
      return <p className="empty-state">No supported photos (.jpg, .jpeg, .png, .webp) were found in this folder.</p>
    }
    switch (current.kind) {
      case 'people':
        return (
          <PeopleCards
            peopleData={peopleData}
            faceEps={faceEps}
            facesEdited={facesEdited}
            onFaceEpsChange={onFaceEpsChange}
            onRegroupFaces={onRegroupFaces}
            onRenamePerson={onRenamePerson}
            onMergePeople={onMergePeople}
            onNotThisPerson={onNotThisPerson}
            onOpenPerson={(personId) => select(`person:${personId}`)}
            onNext={onOpenReview}
          />
        )
      case 'best':
        return <BestView bestPhotos={bestPhotos} dirHandle={dirHandle} gemini={gemini} />
      case 'search':
        return (
          <SearchView
            photos={scannedPhotos}
            dirHandle={dirHandle}
            placeNames={placeNames}
            ready={Boolean(sceneGroups && blurryPhotos)}
            query={query}
            onQuery={runSearch}
            showSummary={showSummary}
            sceneGroups={sceneGroups}
            placeGroups={placeGroups}
            onOpenPlace={(key) => select(`place:${key}`)}
            gemini={gemini}
          />
        )
      case 'duplicates':
        return dupGroups ? (
          <>
            <p className="banner banner-warn">
              <Icon name="info" size={18} />
              <span>
                The best shot of each set stays in your other folders. The rest go only to Duplicates/.
              </span>
            </p>
            <DuplicateSets dupGroups={dupGroups} onToggleKeep={onToggleDupKeep} />
          </>
        ) : (
          <p className="empty-state">Checking for duplicates… they appear here when the step finishes.</p>
        )
      case 'blurry':
        return blurryPhotos ? (
          <>
            <p className="banner banner-warn">
              <Icon name="info" size={18} />
              <span>Blurry photos go only to Blurry/. Click a photo to keep it with the others.</span>
            </p>
            <div className="folder-tools">
              <label htmlFor="blur-strictness">
                Blur strictness <strong>{blurThreshold}</strong>
                <input
                  id="blur-strictness"
                  type="range"
                  min={MIN_BLUR_THRESHOLD}
                  max={MAX_BLUR_THRESHOLD}
                  step={10}
                  value={blurThreshold}
                  onChange={(e) => onBlurThresholdChange(Number(e.target.value))}
                />
              </label>
            </div>
            {blurryPhotos.length === 0 ? (
              <p className="empty-state">No photos are below sharpness {blurThreshold}.</p>
            ) : (
              <PhotoTiles
                photos={blurryPhotos}
                onTileClick={(photo) => onToggleBlurryKeep(photo.path)}
                tagFor={(photo) => `sharpness ${Math.round(photo.sharpness ?? 0)}`}
                titleFor={(photo) => `${photo.path}: click to keep`}
              />
            )}
          </>
        ) : (
          <p className="empty-state">Scoring sharpness… blurry photos appear here when the step finishes.</p>
        )
      default:
        return (
          <>
            {current.kind === 'place' && (
              <PlacesView placeGroups={placeGroups} placeNames={placeNames} onPlaceNames={onPlaceNames} />
            )}
            {current.summary && showSummary && (
              <AiSummary
                key={`summary-${current.id}`}
                photos={current.photos}
                kind={current.summary.kind}
                label={current.summary.label}
                title={`AI summary · ${current.summary.label}`}
                buttonText={`Summarise ${current.summary.label}`}
                placeNames={placeNames}
                gemini={gemini}
              />
            )}
            <PhotoTiles key={current.id} photos={current.photos} />
          </>
        )
    }
  }

  const canSummarise = current && (current.summary || current.kind === 'search')

  return (
    <div className="dash">
      <header className="dash-top">
        <Logo />
        <form
          className="dash-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            runSearch(searchText)
          }}
        >
          <Icon name="search" size={18} />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search your photos: “sunset at the beach”"
            aria-label="Search photos with words"
          />
        </form>
        <div className="dash-top-right">
          {gemini.modeBadge}
          <DeviceBadges clipDevice={clipDevice} faceBackend={faceBackend} />
          <ThemeToggle />
          <button type="button" className="btn btn-primary" onClick={onOpenReview}>
            <Icon name="folder" size={18} />
            Create folders
          </button>
          <button type="button" className="btn btn-quiet" onClick={onStartOver}>
            Start over
          </button>
        </div>
      </header>

      {(runningStep || isPaused) && (
        <div className="run-strip" aria-live="polite">
          <span>
            <strong>{isPaused ? 'Paused' : runningStep?.name || 'Working'}</strong>
            {live?.progressText && ` · ${live.progressText}`}
            {runningStep?.activeText && ` · ${runningStep.activeText}`}
          </span>
          <div className="bar" role="progressbar" aria-label="Progress of the current step" aria-valuenow={livePct} aria-valuemin={0} aria-valuemax={100}>
            <div className={liveIndeterminate ? 'bar-fill indeterminate' : 'bar-fill'} style={liveIndeterminate ? undefined : { width: `${livePct}%` }} />
          </div>
          {isPaused
            ? canResume && (
                <button type="button" className="btn btn-primary" onClick={onResume}>
                  Resume
                </button>
              )
            : (
                <button type="button" className="btn btn-ghost" onClick={onPause} disabled={isPausing}>
                  {isPausing ? 'Pausing…' : 'Pause'}
                </button>
              )}
          <button type="button" className="btn btn-quiet" onClick={onShowProgress}>
            Show progress
          </button>
        </div>
      )}

      {grun && (
        <div className="run-strip gemini-strip" aria-live="polite">
          {grun.status === 'running' && (
            <>
              <span>
                <strong>Gemini</strong> · {grun.step || 'Starting'} · {formatCount(grun.done)} of {formatCount(grun.total)} thumbnails
              </span>
              <div className="bar" role="progressbar" aria-label="Gemini progress" aria-valuenow={grun.total ? Math.round((grun.done / grun.total) * 100) : 0} aria-valuemin={0} aria-valuemax={100}>
                <div className={grun.total ? 'bar-fill' : 'bar-fill indeterminate'} style={grun.total ? { width: `${Math.round((grun.done / grun.total) * 100)}%` } : undefined} />
              </div>
              <button type="button" className="btn btn-primary" onClick={gemini.onStopGemini}>
                Stop sending
              </button>
              {grun.long && (
                <button type="button" className="btn btn-quiet" onClick={gemini.onShowGemini}>
                  Show details
                </button>
              )}
            </>
          )}
          {grun.status === 'paused-quota' && (
            <>
              <span>
                <strong>Gemini paused:</strong> your free limit is used up for now. {formatCount(grun.done)} photos are done and saved.
                {grun.resumeAt ? ` Trying again at ${new Date(grun.resumeAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ''}
              </span>
              <button type="button" className="btn btn-ghost" onClick={gemini.onShowGemini}>
                Details
              </button>
            </>
          )}
          {grun.status === 'stopped' && (
            <>
              <span>
                {grun.message || `Gemini analysis stopped at ${formatCount(grun.done)} of ${formatCount(grun.total)}. Resume?`}
              </span>
              {geminiOn && (
                <button type="button" className="btn btn-primary" onClick={gemini.onResumeGemini}>
                  Resume
                </button>
              )}
              <button type="button" className="btn btn-quiet" onClick={gemini.onDismissGemini}>
                Dismiss
              </button>
            </>
          )}
          {grun.status === 'done' && (
            <>
              <span>
                <strong>Gemini done:</strong> {formatCount(grun.done)} analysed
                {grun.total > grun.done ? ` · ${formatCount(grun.total - grun.done)} kept laptop labels` : ''}.
              </span>
              <button type="button" className="btn btn-quiet" onClick={gemini.onDismissGemini}>
                Dismiss
              </button>
            </>
          )}
        </div>
      )}

      {failedPass && (
        <div className="run-strip">
          <span className="banner banner-error" style={{ margin: 0, flex: 1 }}>
            <span>
              <strong>{failedPass.passName} step failed:</strong> {failedPass.message}
            </span>
            {canResume && (
              <button type="button" className="btn btn-ghost" onClick={onRetryPass}>
                Retry
              </button>
            )}
          </span>
        </div>
      )}

      <div className="dash-body">
        <nav className="sidebar" aria-label="Folders">
          <div className="side-folder">
            <div className="side-folder-name">{folderName}</div>
            <div className="side-folder-meta">
              {formatCount(totalSorted)} sorted of {formatCount(counts.photos)} photos · {formatCount(counts.heic)} HEIC and{' '}
              {formatCount(counts.videos)} videos copied as they are
              {counts.errors > 0 && ` · ${plural(counts.errors, 'error')}`}
            </div>
          </div>
          {visibleSections.map((section) => (
            <div key={section.label} className="side-group">
              <div className="side-label">{section.label}</div>
              {section.waiting && <div className="side-more">{section.waiting}</div>}
              {section.visibleRows.map((row) => {
                const count = rowCount(row)
                const isActive = current?.id === row.id
                return (
                  <button
                    key={row.id}
                    type="button"
                    className={isActive ? 'side-row is-active' : 'side-row'}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => select(row.id)}
                  >
                    {row.icon ? (
                      <Icon name={row.icon} size={16} />
                    ) : (
                      <span className="side-dot" style={colours[row.photos?.[0]?.path] ? { background: colours[row.photos[0].path] } : undefined} />
                    )}
                    <span className="side-name">{row.name}</span>
                    {count != null && <span className="side-count">{formatCount(count)}</span>}
                  </button>
                )
              })}
              {section.hidden > 0 && (
                <button
                  type="button"
                  className="side-row side-show-all"
                  onClick={() => setOpenSections((prev) => new Set(prev).add(section.label))}
                >
                  Show all {formatCount(section.rows.length)}
                </button>
              )}
            </div>
          ))}
        </nav>

        <main className="dash-main" id="main">
          {current && current.kind !== 'people' && (
            <div className="folder-head">
              <div>
                <div className="folder-kicker">{current.kicker}</div>
                <h1 className="folder-title">{current.name}</h1>
                <p className="folder-sub">
                  {rowCount(current) != null && `${plural(rowCount(current), 'photo')} · `}
                  {current.how || HOW[current.kind]}
                  {current.tag && <span className="badge badge-warn" style={{ marginLeft: 10 }}>{current.tag}</span>}
                </p>
              </div>
              <div className="btn-row">
              {current.improve && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={grun?.status === 'running'}
                  onClick={() => (geminiOn ? gemini.onImprove(improvePaths(current)) : gemini.onConnectGemini())}
                >
                  <Icon name="sparkle" size={18} />
                  {geminiOn ? 'Improve with Gemini' : 'Improve with Gemini…'}
                </button>
              )}
              {canSummarise && (
                <button
                  type="button"
                  className={showSummary ? 'btn btn-ghost is-on' : 'btn btn-ghost'}
                  aria-pressed={Boolean(showSummary)}
                  onClick={() => setSummaryFor(showSummary ? null : current.id)}
                >
                  <Icon name="sparkle" size={18} />
                  AI summary
                </button>
              )}
              </div>
            </div>
          )}
          {renderFolder()}
        </main>
      </div>
    </div>
  )
}
