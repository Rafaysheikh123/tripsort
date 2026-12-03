// Search + By place (Phase 7a, AI_MODES.md section 3): words matched to photos with CLIP on the laptop;
// in "Gemini for every photo" mode each photo's Gemini caption counts too.
import { useEffect, useMemo, useState } from 'react'
import { ensureReadWritePermission, sanitizeFolderName, writeOutput } from '../lib/fs.js'
import { UNKNOWN_PLACE } from '../lib/places.js'
import { searchPhotos } from '../lib/search.js'
import { Icon } from './ui.jsx'
import PhotoTiles from './PhotoTiles.jsx'
import AiSummary from './AiSummary.jsx'
import useCoverColours from './useCoverColours.js'

// Laptop-only ideas: the folder's biggest scenes and named places.
function laptopIdeas(sceneGroups, placeGroups) {
  const ideas = []
  for (const g of sceneGroups || []) {
    if (g.key === 'Other' || g.key === 'Screenshot' || g.key === 'Document') continue
    ideas.push(`${g.title.toLowerCase()} photos`)
    if (ideas.length >= 3) break
  }
  for (const g of placeGroups) {
    if (g.title === UNKNOWN_PLACE || g.title.startsWith('Near ') || g.guess) continue
    ideas.push(`photos in ${g.title.split(',')[0]}`)
    if (ideas.length >= 5) break
  }
  return ideas.length ? ideas : ['sunset at the beach', 'food on a table', 'group photo at night']
}

export default function SearchView({ photos, dirHandle, placeNames, sceneGroups, placeGroups, ready, query, onQuery, onOpenPlace, showSummary, gemini }) {
  // The last finished search: { words, found } or { words, error }.
  const [outcome, setOutcome] = useState(null)
  const [saving, setSaving] = useState(null)
  const [saveMessage, setSaveMessage] = useState(null)
  const [draft, setDraft] = useState(query || '')
  const [draftFor, setDraftFor] = useState(query)
  if (draftFor !== query) {
    setDraftFor(query)
    setDraft(query || '')
  }

  const geminiChips = gemini.mode !== 'gpu' ? gemini.answers.trip.get('chips')?.ideas : null
  const ideas = geminiChips?.length ? geminiChips : laptopIdeas(sceneGroups, placeGroups)
  // Caption search is part of "Gemini for every photo".
  const captions = useMemo(() => {
    if (gemini.mode !== 'api') return null
    return new Map([...gemini.answers.label].map(([path, a]) => [path, a.caption || '']))
  }, [gemini.mode, gemini.answers.label])

  const words = (query || '').trim()
  const searching = Boolean(ready && words && outcome?.words !== words)
  const searchedFor = outcome?.words || ''
  const results = searching ? null : outcome?.found || null
  const message = outcome?.error ? { error: true, text: outcome.error } : saveMessage?.words === searchedFor ? saveMessage : null
  const setMessage = (m) => setSaveMessage(m && { ...m, words: searchedFor })
  const shownPhotos = useMemo(() => (results || []).map((r) => r.photo), [results])
  const scoreByPath = useMemo(() => new Map((results || []).map((r) => [r.photo.path, r])), [results])

  // A new query from the top bar, this box or a chip runs a new search.
  useEffect(() => {
    if (!ready || !words) return
    let cancelled = false
    searchPhotos(words, photos, { captions })
      .then((found) => !cancelled && setOutcome({ words, found }))
      .catch((err) => !cancelled && setOutcome({ words, error: err?.message || 'Search failed.' }))
    return () => {
      cancelled = true
    }
    // Photos change when blur or duplicates are edited; a new search is only needed for new words.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, ready])

  const placeCovers = placeGroups.slice(0, 8).map((g) => g.photos[0]?.path).filter(Boolean)
  const colours = useCoverColours(placeCovers)

  if (!ready) {
    return <p className="empty-state">Search works once scenes, blur and duplicates have been checked.</p>
  }

  // Copies the results to "TripSort Sorted/Search - <query>/" with the same writer as Create folders.
  async function handleSave() {
    setMessage(null)
    if (!dirHandle || !(await ensureReadWritePermission(dirHandle))) {
      setMessage({ error: true, text: 'TripSort needs permission to write in the folder.' })
      return
    }
    const folder = sanitizeFolderName(`Search - ${searchedFor}`)
    const tasks = results.map(({ photo }) => ({ path: photo.path, name: photo.name, size: photo.size ?? 0, segments: [folder] }))
    setSaving({ done: 0, total: tasks.length })
    try {
      const result = await writeOutput(dirHandle, tasks, { baseFolders: [], onProgress: setSaving })
      const parts = [`Saved ${result.written} photos to TripSort Sorted/${folder}`]
      if (result.alreadyThere) parts.push(`${result.alreadyThere} were already there`)
      if (result.failures.length) parts.push(`${result.failures.length} failed`)
      setMessage({ error: result.failures.length > 0, text: parts.join(' · ') })
    } catch (err) {
      setMessage({ error: true, text: err?.message || 'Could not save the folder.' })
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="search-view">
      <form
        className="search-big"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          if (draft.trim()) onQuery(draft)
        }}
      >
        <Icon name="search" size={22} />
        <input
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Describe a moment: “sunset at the beach”"
          aria-label="Search photos in words"
        />
        <span className="hint">{captions ? 'CLIP + Gemini captions' : 'CLIP on your laptop'}</span>
      </form>

      <div className="chips" aria-label="Search ideas">
        <span className="hint">Ideas from your trip:</span>
        {ideas.map((idea) => (
          <button key={idea} type="button" className="chip" disabled={searching} onClick={() => onQuery(idea)}>
            {idea}
          </button>
        ))}
        {geminiChips?.length > 0 && <span className="chip-note">written by Gemini from your photos</span>}
      </div>

      {message && <p className={message.error ? 'banner banner-error' : 'banner banner-success'}>{message.text}</p>}

      <div className="best-layout">
        <div style={{ minWidth: 0 }}>
          {searching && <p className="muted" style={{ marginTop: 20 }}>Searching…</p>}
          {!searching && !results && <p className="empty-state">Type what you remember, or pick an idea.</p>}
          {results && !searching && (
            <>
              <div className="search-results-head">
                <span>
                  {results.length > 0
                    ? `${results.length} best ${results.length === 1 ? 'match' : 'matches'} for “${searchedFor}”`
                    : `Nothing matched “${searchedFor}” closely enough.`}
                </span>
                {results.length > 0 && (
                  <button type="button" className="btn btn-ghost" onClick={handleSave} disabled={Boolean(saving)}>
                    {saving ? `Saving ${saving.done} / ${saving.total}…` : 'Save as folder'}
                  </button>
                )}
              </div>
              {results.length > 0 && showSummary && (
                <AiSummary
                  key={searchedFor}
                  photos={shownPhotos}
                  kind="search"
                  label={searchedFor}
                  title={`AI summary · “${searchedFor}”`}
                  buttonText="Summarise these results"
                  placeNames={placeNames}
                  gemini={gemini}
                />
              )}
              <PhotoTiles
                key={searchedFor}
                photos={shownPhotos}
                compact
                tagFor={(photo) => {
                  const r = scoreByPath.get(photo.path)
                  // Cosine similarity of words and photo, shown as a match percentage (0.35+ is a very close match).
                  return r ? `${Math.min(99, Math.round((r.score / 0.35) * 100))}%${r.captionMatch ? ' · caption' : ''}` : null
                }}
                titleFor={(photo) => `${photo.path} · score ${scoreByPath.get(photo.path)?.score.toFixed(3)}`}
              />
            </>
          )}
        </div>

        <aside className="card place-side" aria-label="By place">
          <div className="story-side-head">
            <h2 className="side-title">By place</h2>
            <span className="hint">{placeGroups.length} {placeGroups.length === 1 ? 'place' : 'places'}</span>
          </div>
          {placeGroups.slice(0, 8).map((g) => {
            const tag = g.guess ? ['Gemini guess', 'badge-warn'] : g.title === UNKNOWN_PLACE ? ['No GPS', 'badge-plain'] : ['GPS', 'badge-success']
            const cover = g.photos[0]?.path
            return (
              <button key={g.key} type="button" className="place-row" onClick={() => onOpenPlace(g.key)}>
                <span className="place-thumb" style={colours[cover] ? { background: colours[cover] } : undefined} />
                <span className="place-text">
                  <strong>{g.title}</strong>
                  <span className="hint">{g.photos.length.toLocaleString()} photos</span>
                </span>
                <span className={`badge ${tag[1]}`}>{tag[0]}</span>
              </button>
            )
          })}
          <p className="hint" style={{ marginTop: 14, lineHeight: 1.5 }}>
            GPS places are looked up from map coordinates only. &quot;Gemini guess&quot; places come from the photo itself and need a key.
          </p>
        </aside>
      </div>
    </div>
  )
}
