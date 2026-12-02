// Opt-in Gemini summary box (Phase 7d), shared by the Best 20, By Scene, By Person, By Place and
// Search tabs. Nothing is sent until the user saves their own key, clicks the button and confirms.
import { useEffect, useRef, useState } from 'react'
import { dayLabel } from '../lib/days.js'
import { cellKey } from '../lib/places.js'
import {
  forgetGeminiKey,
  getSavedGeminiKey,
  pickStoryPhotos,
  saveGeminiKey,
  storyPrompt,
  writeStory,
} from '../lib/story.js'

export default function AiSummary({ photos, kind, label, title, buttonText, placeNames = {} }) {
  const [apiKey, setApiKey] = useState(getSavedGeminiKey)
  const [keyInput, setKeyInput] = useState('')
  const [writing, setWriting] = useState(false)
  const [story, setStory] = useState('')
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)
  const abortRef = useRef(null)

  // Leaving the tab (or picking another group) stops a request that is still running.
  useEffect(() => () => abortRef.current?.abort(), [])

  const chosen = pickStoryPhotos(photos)

  // The line sent with each thumbnail: day, scene and the place name (never GPS coordinates).
  function describe(photo) {
    const parts = [dayLabel(photo.day, new Date(photo.takenAt)), `scene: ${photo.scene || 'Other'}`]
    const place = placeNames[cellKey(photo.gps)]
    if (place) parts.push(`place: ${place}`)
    return parts.join(', ')
  }

  function handleSaveKey(e) {
    e.preventDefault()
    saveGeminiKey(keyInput)
    setApiKey(keyInput.trim())
    setKeyInput('')
  }

  function handleForgetKey() {
    forgetGeminiKey()
    setApiKey('')
  }

  async function handleWrite() {
    if (!window.confirm(`This sends ${chosen.length} small thumbnails to Google Gemini.`)) return
    const controller = new AbortController()
    abortRef.current = controller
    setWriting(true)
    setError(null)
    setCopied(false)
    try {
      const prompt = storyPrompt(kind, label)
      setStory(await writeStory(chosen, describe, apiKey, { prompt, signal: controller.signal }))
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err?.message || 'Could not write the summary.')
    } finally {
      abortRef.current = null
      setWriting(false)
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(story)
      setCopied(true)
    } catch {
      setError('Could not copy. Select the text and copy it instead.')
    }
  }

  return (
    <section className="story-box">
      <h3>{title}</h3>
      {apiKey ? (
        <div className="story-actions">
          <button type="button" onClick={handleWrite} disabled={writing || chosen.length === 0}>
            {writing ? 'Gemini is writing…' : buttonText}
          </button>
          <button type="button" className="secondary-btn" onClick={handleForgetKey} disabled={writing}>
            Forget my key
          </button>
        </div>
      ) : (
        <form className="story-key-form" onSubmit={handleSaveKey}>
          <input
            type="password"
            autoComplete="off"
            value={keyInput}
            placeholder="Paste your Gemini API key"
            aria-label="Gemini API key"
            onChange={(e) => setKeyInput(e.target.value)}
          />
          <button type="submit" disabled={!keyInput.trim()}>
            Save key
          </button>
        </form>
      )}
      <p className="review-note">
        Optional. Gemini looks at {chosen.length} small {chosen.length === 1 ? 'thumbnail' : 'thumbnails'}
        {photos.length > chosen.length && ` (spread across all ${photos.length} photos)`} and writes a
        short summary. Your key is saved only in this browser. Get a free key in{' '}
        <a href="https://aistudio.google.com/" target="_blank" rel="noreferrer">
          Google AI Studio
        </a>
        .
      </p>
      {error && <p className="warning">{error}</p>}
      {story && (
        <div className="story-card">
          <p>{story}</p>
          <button type="button" className="secondary-btn" onClick={handleCopy}>
            {copied ? 'Copied ✓' : 'Copy'}
          </button>
        </div>
      )}
    </section>
  )
}

// A picker for tabs with many groups (scenes, people, places), plus the summary box for the chosen one.
export function GroupSummary({ groups, kind, noun, placeNames }) {
  const [selectedKey, setSelectedKey] = useState(null)
  if (groups.length === 0) return null
  const group = groups.find((g) => g.key === selectedKey) || groups[0]

  return (
    <div className="group-summary">
      <label className="story-picker">
        AI summary for {noun}:{' '}
        <select value={group.key} onChange={(e) => setSelectedKey(e.target.value)}>
          {groups.map((g) => (
            <option key={g.key} value={g.key}>
              {g.title} ({g.photos.length})
            </option>
          ))}
        </select>
      </label>
      <AiSummary
        key={group.key}
        photos={group.photos}
        kind={kind}
        label={group.title}
        title={`AI summary · ${group.title}`}
        buttonText={`Summarise “${group.title}”`}
        placeNames={placeNames}
      />
    </div>
  )
}
