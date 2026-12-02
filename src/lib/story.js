// Trip story (Phase 7d): opt-in call to Google Gemini with the Best 20 thumbnails.
import { getThumb } from './db.js'

export const GEMINI_MODEL = 'gemini-4-hydrogen'
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`
// The user's own key lives only in this browser's localStorage, never in the code or the repo.
const KEY_STORAGE = 'tripsort.geminiApiKey'

const PROMPT = `These are the best photos from one trip, in time order. Each photo comes after a line
with its day, scene and place. Write a warm, friendly summary of the trip in simple English, about
150 words, in one paragraph. Mention real things you can see in the photos. Do not invent names of
people or places that are not given.`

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

async function callGemini(apiKey, body, signal) {
  const res = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal,
  })
  const data = await res.json().catch(() => null)
  return { ok: res.ok, status: res.status, data }
}

// describe(photo) gives the text line for one photo, e.g. "Day 2 · 14 Nov 2026, scene: Beach".
// Sends the 256 px thumbnails only: never the original photos and never GPS coordinates.
export async function writeTripStory(photos, describe, apiKey, { signal } = {}) {
  const parts = [{ text: PROMPT }]
  for (const [index, photo] of photos.entries()) {
    parts.push({ text: `Photo ${index + 1}: ${describe(photo)}` })
    const thumb = await getThumb(photo.path)
    if (thumb) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: await blobToBase64(thumb) } })
    }
  }

  const request = {
    contents: [{ role: 'user', parts }],
    // Low thinking keeps a short story fast.
    generationConfig: { thinkingConfig: { thinkingLevel: 'LOW' } },
  }
  let result = await callGemini(apiKey, request, signal)
  // If the API does not accept the thinking setting, ask again with the default setting.
  if (result.status === 400 && /thinking/i.test(result.data?.error?.message || '')) {
    delete request.generationConfig
    result = await callGemini(apiKey, request, signal)
  }

  if (!result.ok) {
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
