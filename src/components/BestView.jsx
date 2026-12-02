// Best 20 tab (Phase 7b) with the opt-in Trip story button (Phase 7d).
import { useState } from 'react'
import { BEST_COUNT } from '../lib/best.js'
import { dayLabel } from '../lib/days.js'
import { cellKey } from '../lib/places.js'
import { forgetGeminiKey, getSavedGeminiKey, saveGeminiKey, writeTripStory } from '../lib/story.js'
import useThumbUrls from './useThumbUrls.js'

const NO_PHOTOS = []

export default function BestView({ bestPhotos, placeNames }) {
  const urls = useThumbUrls(bestPhotos || NO_PHOTOS)
  const [apiKey, setApiKey] = useState(getSavedGeminiKey)
  const [keyInput, setKeyInput] = useState('')
  const [writing, setWriting] = useState(false)
  const [story, setStory] = useState('')
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)

  if (!bestPhotos) {
    return (
      <p className="empty-state">
        The best photos are picked once scenes, blur and duplicates have been checked.
      </p>
    )
  }

  const dayCount = new Set(bestPhotos.map((p) => p.day)).size
  const sceneCount = new Set(bestPhotos.map((p) => p.scene)).size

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

  async function handleStory() {
    if (!window.confirm(`This sends ${bestPhotos.length} small thumbnails to Google Gemini.`)) return
    setWriting(true)
    setError(null)
    setCopied(false)
    try {
      setStory(await writeTripStory(bestPhotos, describe, apiKey))
    } catch (err) {
      setError(err?.message || 'Could not write the story.')
    } finally {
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
    <div className="best-view">
      <div className="blur-controls">
        <span>
          {bestPhotos.length === 0
            ? 'No photos to pick from yet.'
            : `${bestPhotos.length} sharp photos across ${dayCount} ${dayCount === 1 ? 'day' : 'days'} and ${sceneCount} ${sceneCount === 1 ? 'scene' : 'scenes'}, with no near-repeats`}
          {bestPhotos.length > 0 && bestPhotos.length < BEST_COUNT &&
            ` (only ${bestPhotos.length} photos are different enough)`}
        </span>
      </div>

      <div className="thumb-grid">
        {bestPhotos.map((photo) => (
          <figure key={photo.path} className="thumb-card has-badge" title={photo.path}>
            {urls[photo.path] ? (
              <img src={urls[photo.path]} alt={photo.name} loading="lazy" />
            ) : (
              <div className="thumb-placeholder" aria-hidden="true" />
            )}
            <span className="thumb-badge score">
              Day {photo.day} · {photo.scene || 'Other'}
            </span>
          </figure>
        ))}
      </div>

      <section className="story-box">
        <h3>Trip story</h3>
        {apiKey ? (
          <div className="story-actions">
            <button type="button" onClick={handleStory} disabled={writing || bestPhotos.length === 0}>
              {writing ? 'Writing your trip story…' : 'Trip story'}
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
          Optional. Gemini writes a short story from these thumbnails. Your key is saved only in this
          browser. Get a free key in{' '}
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
    </div>
  )
}
