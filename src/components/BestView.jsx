// Best 20 + trip story (Phase 7b/7d, AI_MODES.md section 3). The laptop picks the 20; in a Gemini mode
// Gemini reranks the laptop's top 60, writes a caption for each and a trip story from the captions.
import { useMemo, useState } from 'react'
import { BEST_COUNT } from '../lib/best.js'
import { ensureReadWritePermission, writeOutput } from '../lib/fs.js'
import useThumbUrls from './useThumbUrls.js'

const NO_PHOTOS = []

export default function BestView({ bestPhotos, dirHandle, gemini }) {
  const urls = useThumbUrls(bestPhotos || NO_PHOTOS)
  const [busy, setBusy] = useState(null)
  const [message, setMessage] = useState(null)
  const geminiOn = gemini.mode !== 'gpu'
  const captions = gemini.answers.label
  const story = geminiOn ? gemini.answers.trip.get('story') : null
  const byGemini = geminiOn && Boolean(gemini.answers.trip.get('best'))
  const dayCount = useMemo(() => new Set((bestPhotos || []).map((p) => p.day)).size, [bestPhotos])

  if (!bestPhotos) {
    return <p className="empty-state">The best photos are picked once scenes, blur and duplicates have been checked.</p>
  }
  if (bestPhotos.length === 0) return <p className="empty-state">No photos to pick from yet.</p>

  async function handleSave() {
    setMessage(null)
    if (!dirHandle || !(await ensureReadWritePermission(dirHandle))) {
      setMessage({ error: true, text: 'TripSort needs permission to write in the folder.' })
      return
    }
    setBusy('save')
    try {
      const tasks = bestPhotos.map((p) => ({ path: p.path, name: p.name, size: p.size ?? 0, segments: ['Best 20'] }))
      const result = await writeOutput(dirHandle, tasks, { baseFolders: [] })
      setMessage({ error: result.failures.length > 0, text: `Saved ${result.written} photos to TripSort Sorted/Best 20${result.alreadyThere ? ` (${result.alreadyThere} were already there)` : ''}.` })
    } catch (err) {
      setMessage({ error: true, text: err?.message || 'Could not save the folder.' })
    } finally {
      setBusy(null)
    }
  }

  async function handleStory(words) {
    setBusy(words === 70 ? 'shorter' : 'again')
    setMessage(null)
    try {
      await gemini.onRewriteStory(words)
    } catch (err) {
      setMessage({ error: true, text: err?.message || 'Could not write the story.' })
    } finally {
      setBusy(null)
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(`${story.title}\n\n${story.story}`)
      setMessage({ error: false, text: 'Story copied.' })
    } catch {
      setMessage({ error: true, text: 'Could not copy. Select the text and copy it instead.' })
    }
  }

  return (
    <div className="best-view">
      <div className="folder-head" style={{ marginTop: 8 }}>
        <p className="folder-sub" style={{ margin: 0 }}>
          Picked on your laptop: sharp, no repeats, spread across {dayCount === 1 ? 'the day' : `all ${dayCount} days`}.
          {byGemini ? ' Reranked and captioned by Gemini.' : ''}
          {bestPhotos.length < BEST_COUNT && ` Only ${bestPhotos.length} photos are different enough.`}
        </p>
        <button type="button" className="btn btn-ghost" onClick={handleSave} disabled={busy === 'save'}>
          {busy === 'save' ? 'Saving…' : 'Save as Best 20 folder'}
        </button>
      </div>
      {message && <p className={message.error ? 'banner banner-error' : 'banner banner-success'}>{message.text}</p>}

      <div className="best-layout">
        <div className="best-grid">
          {bestPhotos.map((photo, i) => {
            const caption = geminiOn ? captions.get(photo.path)?.caption : null
            return (
              <figure key={photo.path} className="best-tile rise" style={{ animationDelay: `${i * 40}ms` }} title={photo.path}>
                <div className="best-img">{urls[photo.path] && <img src={urls[photo.path]} alt={caption || photo.name} loading="lazy" />}</div>
                <figcaption>{caption || `Day ${photo.day} · ${(photo.scene || 'Other').toLowerCase()}`}</figcaption>
              </figure>
            )
          })}
        </div>

        <aside className="card story-card-side" aria-live="polite">
          <div className="story-side-head">
            <span className="text-accent" style={{ fontWeight: 600, fontSize: 13 }}>Trip story</span>
            <span className="hint">{geminiOn ? 'Written by Gemini from your Best 20' : 'Needs Gemini'}</span>
          </div>
          {!geminiOn ? (
            <>
              <p className="muted" style={{ margin: '14px 0 0', lineHeight: 1.6 }}>
                Best 20 works without a key. Connect Gemini and it writes a short story of the trip from these photos.
              </p>
              <button type="button" className="btn btn-primary" style={{ marginTop: 18 }} onClick={gemini.onConnectGemini}>
                Connect Gemini to write a trip story
              </button>
            </>
          ) : story ? (
            <>
              <h2 className="story-title">{story.title}</h2>
              <p className="story-text">{story.story}</p>
              <div className="btn-row" style={{ marginTop: 20 }}>
                <button type="button" className="btn btn-primary" onClick={handleCopy}>
                  Copy story
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => handleStory(150)} disabled={Boolean(busy)}>
                  {busy === 'again' ? 'Writing…' : 'Write again'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => handleStory(70)} disabled={Boolean(busy)}>
                  {busy === 'shorter' ? 'Writing…' : 'Shorter'}
                </button>
              </div>
              <p className="hint" style={{ marginTop: 14 }}>Written from captions, days and place names: no photos are sent for the story.</p>
            </>
          ) : (
            <p className="muted" style={{ margin: '14px 0 0' }}>
              {gemini.run?.status === 'running' ? 'Gemini is captioning the best photos; the story follows.' : 'The story is written once Gemini has captioned the best photos.'}
            </p>
          )}
        </aside>
      </div>
    </div>
  )
}
