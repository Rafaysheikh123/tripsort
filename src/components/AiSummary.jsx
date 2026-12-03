// Opt-in Gemini summary of one folder (scene, place or search results). Nothing is sent in
// "On this laptop" mode; in a Gemini mode it sends up to 20 thumbnails after a confirm.
import { useEffect, useRef, useState } from 'react'
import { dayLabel } from '../lib/days.js'
import { askForText } from '../lib/gemini.js'
import { cellKey } from '../lib/places.js'
import { pickStoryPhotos, storyPrompt } from '../lib/story.js'

export default function AiSummary({ photos, kind, label, title, buttonText, placeNames = {}, gemini }) {
  const [writing, setWriting] = useState(false)
  const [summary, setSummary] = useState('')
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)
  const abortRef = useRef(null)

  // Leaving the folder stops a request that is still running.
  useEffect(() => () => abortRef.current?.abort(), [])

  const chosen = pickStoryPhotos(photos)
  const geminiOn = gemini.mode !== 'gpu'

  // The line sent with each thumbnail: day, scene and the place name (never GPS coordinates or file names).
  function describe(photo) {
    const parts = [dayLabel(photo.day, new Date(photo.takenAt)), `scene: ${photo.scene || 'Other'}`]
    const place = placeNames[cellKey(photo.gps)]
    if (place) parts.push(`place: ${place}`)
    return parts.join(', ')
  }

  async function handleWrite() {
    if (!window.confirm(`About ${chosen.length} small thumbnails will be sent to Google Gemini.`)) return
    const controller = new AbortController()
    abortRef.current = controller
    setWriting(true)
    setError(null)
    setCopied(false)
    try {
      setSummary(await askForText({ prompt: storyPrompt(kind, label), photos: chosen, describe, signal: controller.signal }))
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err?.message || 'Could not write the summary.')
    } finally {
      abortRef.current = null
      setWriting(false)
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(summary)
      setCopied(true)
    } catch {
      setError('Could not copy. Select the text and copy it instead.')
    }
  }

  return (
    <section className="card story-box">
      <h3>{title}</h3>
      {geminiOn ? (
        <div className="story-actions">
          <button type="button" className="btn btn-primary" onClick={handleWrite} disabled={writing || chosen.length === 0}>
            {writing ? 'Gemini is writing…' : buttonText}
          </button>
        </div>
      ) : (
        <div className="story-actions">
          <button type="button" className="btn btn-primary" onClick={gemini.onConnectGemini}>
            Connect Gemini to write a summary
          </button>
        </div>
      )}
      <p className="story-note">
        {geminiOn
          ? `Gemini looks at ${chosen.length} small ${chosen.length === 1 ? 'thumbnail' : 'thumbnails'}${photos.length > chosen.length ? ` (spread across all ${photos.length} photos)` : ''} and writes a short summary. You confirm before anything is sent.`
          : 'You are using On this laptop: nothing is sent to Google. Connecting Gemini switches to Laptop + Gemini.'}
      </p>
      {error && <p className="banner banner-error">{error}</p>}
      {summary && (
        <div className="story-card">
          <p>{summary}</p>
          <button type="button" className="btn btn-ghost" onClick={handleCopy}>
            {copied ? 'Copied ✓' : 'Copy'}
          </button>
        </div>
      )}
    </section>
  )
}
