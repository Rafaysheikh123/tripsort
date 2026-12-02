// Search tab (Phase 7a): type a few words and CLIP finds the matching photos.
import { useMemo, useState } from 'react'
import { ensureReadWritePermission, sanitizeFolderName, writeOutput } from '../lib/fs.js'
import { EXAMPLE_QUERIES, SEARCH_MIN_SCORE, searchPhotos } from '../lib/search.js'
import AiSummary from './AiSummary.jsx'
import useThumbUrls from './useThumbUrls.js'

export default function SearchView({ photos, dirHandle, placeNames, ready }) {
  const [query, setQuery] = useState('')
  const [searchedFor, setSearchedFor] = useState('')
  const [results, setResults] = useState(null)
  const [searching, setSearching] = useState(false)
  const [saving, setSaving] = useState(null)
  const [message, setMessage] = useState(null)
  const shownPhotos = useMemo(() => (results || []).map((r) => r.photo), [results])
  const urls = useThumbUrls(shownPhotos)

  if (!ready) {
    return (
      <p className="empty-state">Search works once scenes, blur and duplicates have been checked.</p>
    )
  }

  async function runSearch(text) {
    const words = text.trim()
    if (!words || searching) return
    setQuery(words)
    setSearching(true)
    setMessage(null)
    try {
      setResults(await searchPhotos(words, photos))
      setSearchedFor(words)
    } catch (err) {
      setMessage({ error: true, text: err?.message || 'Search failed.' })
    } finally {
      setSearching(false)
    }
  }

  // Copies the results to "TripSort Sorted/Search - <query>/" with the same writer as Create folders.
  async function handleSave() {
    setMessage(null)
    if (!dirHandle || !(await ensureReadWritePermission(dirHandle))) {
      setMessage({ error: true, text: 'TripSort needs permission to write in the folder.' })
      return
    }
    const folder = sanitizeFolderName(`Search - ${searchedFor}`)
    const tasks = results.map(({ photo }) => ({
      path: photo.path,
      name: photo.name,
      size: photo.size ?? 0,
      segments: [folder],
    }))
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
        className="search-bar"
        onSubmit={(e) => {
          e.preventDefault()
          runSearch(query)
        }}
      >
        <input
          type="search"
          value={query}
          placeholder="Describe a photo, e.g. sunset at the beach"
          aria-label="Search photos"
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" disabled={searching || !query.trim()}>
          {searching ? 'Searching…' : 'Search'}
        </button>
      </form>

      <div className="chips">
        {EXAMPLE_QUERIES.map((example) => (
          <button
            key={example}
            type="button"
            className="chip"
            disabled={searching}
            onClick={() => runSearch(example)}
          >
            {example}
          </button>
        ))}
      </div>

      {message && <p className={message.error ? 'warning' : 'done-banner'}>{message.text}</p>}

      {results && (
        <>
          <div className="search-results-head">
            <span>
              {results.length > 0
                ? `Top ${results.length} for “${searchedFor}” · score = cosine similarity of the words and the photo`
                : `No photos matched “${searchedFor}” with a score of ${SEARCH_MIN_SCORE} or more.`}
            </span>
            {results.length > 0 && (
              <button type="button" className="secondary-btn" onClick={handleSave} disabled={Boolean(saving)}>
                {saving ? `Saving ${saving.done} / ${saving.total}…` : 'Save as folder'}
              </button>
            )}
          </div>
          {results.length > 0 && (
            <AiSummary
              key={searchedFor}
              photos={shownPhotos}
              kind="search"
              label={searchedFor}
              title={`AI summary · “${searchedFor}”`}
              buttonText="Summarise these results"
              placeNames={placeNames}
            />
          )}
          <div className="thumb-grid">
            {results.map(({ photo, score }) => (
              <figure key={photo.path} className="thumb-card has-badge" title={photo.path}>
                {urls[photo.path] ? (
                  <img src={urls[photo.path]} alt={photo.name} loading="lazy" />
                ) : (
                  <div className="thumb-placeholder" aria-hidden="true" />
                )}
                <span className="thumb-badge score">{score.toFixed(2)}</span>
              </figure>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
