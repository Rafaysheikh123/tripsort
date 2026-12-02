// AI summaries (Phase 7d): opt-in call to Google Gemini with up to 20 thumbnails, used on the
// Best 20, By Scene, By Person, By Place and Search tabs.
import { getThumb } from './db.js'

export const GEMINI_MODEL = 'gemini-4-hydrogen'
// Used only when the main model stays busy ("high demand" errors).
const FALLBACK_MODEL = 'gemini-3.8-flash'
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
// Busy or rate-limited: worth waiting a moment and asking again.
const BUSY_STATUS = new Set([429, 500, 503])
const RETRY_WAIT_MS = 3000
// The user's own key lives only in this browser's localStorage, never in the code or the repo.
const KEY_STORAGE = 'tripsort.geminiApiKey'

// Gemini gets at most this many thumbnails per summary, which keeps free-tier requests small.
export const STORY_PHOTO_LIMIT = 20

const SHARED_RULES = `Each photo comes after a line with its day, scene and place. Write in simple
English, in one warm, friendly paragraph. Mention real things you can see in the photos. Do not
invent names of people or places that are not given, and do not guess who anyone is.`

// The opening line tells Gemini what this set of photos is.
export function storyPrompt(kind, label) {
  const openings = {
    best: 'These are the best photos from one trip, in time order. Summarise the whole trip in about 150 words.',
    scene: `These photos from one trip were sorted into the scene "${label}", in time order. Describe what happened in these moments in about 100 words.`,
    person: `These photos from one trip all show the same person, whom the user named "${label}", in time order. Describe what ${label} did on the trip in about 100 words.`,
    place: `These photos from one trip were taken in or near ${label}, in time order. Describe the visit to this place in about 100 words.`,
    search: `These photos matched the search "${label}" in the user's trip photos. Describe what they show in about 100 words.`,
  }
  return `${openings[kind] || openings.best}\n${SHARED_RULES}`
}

// Up to `limit` photos spread evenly through a time-sorted list, so a long group is fairly covered.
export function pickStoryPhotos(photos, limit = STORY_PHOTO_LIMIT) {
  if (photos.length <= limit) return photos
  return Array.from({ length: limit }, (_, i) => photos[Math.floor((i * photos.length) / limit)])
}

export function getSavedGeminiKey() {
  try {
    return localStorage.getItem(KEY_STORAGE) || ''
  } catch {
    return ''
  }
}

export function saveGeminiKey(key) {
  localStorage.setItem(KEY_STORAGE, key.trim())
}

export function forgetGeminiKey() {
  localStorage.removeItem(KEY_STORAGE)
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    })
  })
}

async function callGemini(model, apiKey, body, signal) {
  const res = await fetch(`${API_BASE}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal,
  })
  const data = await res.json().catch(() => null)
  return { ok: res.ok, status: res.status, data }
}

async function askModel(model, contents, apiKey, signal) {
  // Low thinking keeps a short story fast.
  const withThinking = { contents, generationConfig: { thinkingConfig: { thinkingLevel: 'LOW' } } }
  const result = await callGemini(model, apiKey, withThinking, signal)
  // If the model does not accept the thinking setting, ask again with its default setting.
  if (result.status === 400 && /thinking/i.test(result.data?.error?.message || '')) {
    return callGemini(model, apiKey, { contents }, signal)
  }
  return result
}

// describe(photo) gives the text line for one photo, e.g. "Day 2 · 14 Nov 2026, scene: Beach".
// Sends the 256 px thumbnails only: never the original photos and never GPS coordinates.
export async function writeStory(photos, describe, apiKey, { prompt = storyPrompt('best'), signal } = {}) {
  const parts = [{ text: prompt }]
  for (const [index, photo] of photos.entries()) {
    parts.push({ text: `Photo ${index + 1}: ${describe(photo)}` })
    const thumb = await getThumb(photo.path)
    if (thumb) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: await blobToBase64(thumb) } })
    }
  }

  const contents = [{ role: 'user', parts }]
  // Each model gets two tries; if the main model is still busy, the fallback model gets two.
  let result = null
  for (const model of [GEMINI_MODEL, FALLBACK_MODEL]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await wait(RETRY_WAIT_MS, signal)
      result = await askModel(model, contents, apiKey, signal)
      if (!BUSY_STATUS.has(result.status)) break
    }
    if (!BUSY_STATUS.has(result.status)) break
  }

  if (!result.ok) {
    if (BUSY_STATUS.has(result.status)) {
      throw new Error('Gemini is very busy right now. Please wait a minute and click Trip story again.')
    }
    throw new Error(result.data?.error?.message || `Gemini request failed (HTTP ${result.status}).`)
  }
  const story = (result.data?.candidates?.[0]?.content?.parts || [])
    .filter((part) => typeof part.text === 'string' && !part.thought)
    .map((part) => part.text)
    .join('')
    .trim()
  if (!story) throw new Error('Gemini did not return a story. Please try again.')
  return story
}
