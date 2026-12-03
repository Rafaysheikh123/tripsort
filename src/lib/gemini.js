// Google Gemini client (official @google/genai SDK in the browser). Used only in the "Laptop + Gemini"
// and "Gemini for every photo" modes, or after the user clicks a Gemini button and confirms.
// Sends 256 px thumbnails only, labelled "Photo 1", "Photo 2"…: never file names, face crops,
// full-size photos or GPS coordinates.
import { getThumb } from './db.js'

// Flash-class model for labels, captions and guesses; the story uses the larger model when it answers.
export const LABEL_MODEL = 'gemini-3.8-flash'
export const STORY_MODEL = 'gemini-4-hydrogen'

export const BATCH_SIZE = 8
export const IN_FLIGHT = 2
const MAX_FAILURES = 5
const MAX_BACKOFF_MS = 60_000

// ---------- Key (localStorage only) ----------
const KEY_STORAGE = 'tripsort.geminiKey'
const OLD_KEY_STORAGE = 'tripsort.geminiApiKey'

export function getGeminiKey() {
  try {
    const key = localStorage.getItem(KEY_STORAGE)
    if (key) return key
    // A key saved by the older Trip story box moves to the new name.
    const old = localStorage.getItem(OLD_KEY_STORAGE)
    if (old) {
      localStorage.setItem(KEY_STORAGE, old)
      localStorage.removeItem(OLD_KEY_STORAGE)
    }
    return old || ''
  } catch {
    return ''
  }
}

export function saveGeminiKey(key) {
  localStorage.setItem(KEY_STORAGE, key.trim())
}

export function removeGeminiKey() {
  localStorage.removeItem(KEY_STORAGE)
  localStorage.removeItem(OLD_KEY_STORAGE)
}

export function keyEnding(key) {
  return key ? key.slice(-4) : ''
}

// The SDK loads only the first time Gemini is used, so "On this laptop" never downloads it.
let client = null
let clientKey = ''
async function getClient(apiKey) {
  if (!client || clientKey !== apiKey) {
    const { GoogleGenAI } = await import('@google/genai')
    client = new GoogleGenAI({ apiKey })
    clientKey = apiKey
  }
  return client
}

// ---------- Errors ----------
export class GeminiError extends Error {
  constructor(message, { status = 0, quota = false, retryAfterMs = 0 } = {}) {
    super(message)
    this.name = 'GeminiError'
    this.status = status
    this.quota = quota
    this.retryAfterMs = retryAfterMs
  }
}

// Turns an SDK error into: is it the quota / rate limit, is it worth retrying, how long to wait.
function toGeminiError(err) {
  if (err?.name === 'AbortError' || err instanceof GeminiError) return err
  const status = Number(err?.status) || 0
  const text = String(err?.message || '')
  const quota = status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(text)
  const delay = text.match(/retryDelay[\\"\s:]+(\d+(?:\.\d+)?)s/)
  let message = text
  if (status === 400 && /API key not valid|API_KEY_INVALID/i.test(text)) message = 'This API key is not valid. Check it in Google AI Studio.'
  else if (status === 403) message = 'This key is not allowed to use Gemini. Check it in Google AI Studio.'
  else if (quota) message = 'Your Gemini limit is used up for now.'
  else if (status >= 500) message = 'Gemini is busy right now.'
  return new GeminiError(message || 'Gemini request failed.', {
    status,
    quota,
    retryAfterMs: delay ? Math.ceil(Number(delay[1]) * 1000) : 0,
  })
}

const isRetryable = (err) => err.quota || err.status >= 500 || err.status === 0

export function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    })
  })
}

// ---------- Requests ----------
async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

// Builds the parts for a request: the instruction, then "Photo N: <line>" + the thumbnail for each photo.
async function photoParts(prompt, photos, describe) {
  const parts = [{ text: prompt }]
  for (const [index, photo] of photos.entries()) {
    parts.push({ text: `Photo ${index + 1}${describe ? `: ${describe(photo)}` : ''}` })
    const thumb = await getThumb(photo.path)
    if (thumb) parts.push({ inlineData: { mimeType: 'image/jpeg', data: await blobToBase64(thumb) } })
  }
  return parts
}

async function generate({ model, parts, schema, signal }) {
  const ai = await getClient(getGeminiKey())
  const config = { abortSignal: signal, thinkingConfig: { thinkingLevel: 'LOW' } }
  if (schema) {
    config.responseMimeType = 'application/json'
    config.responseJsonSchema = schema
  }
  const request = { model, contents: [{ role: 'user', parts }], config }
  let response
  try {
    response = await ai.models.generateContent(request)
  } catch (err) {
    // A model that does not accept the thinking setting gets the same request without it.
    if (err?.status === 400 && /thinking/i.test(String(err?.message))) {
      delete config.thinkingConfig
      response = await ai.models.generateContent(request)
    } else {
      throw err
    }
  }
  const text = (response.text || '').trim()
  if (!text) throw new GeminiError('Gemini sent an empty answer.', { status: 0 })
  return text
}

// One request with retries: 2 s, 4 s, 8 s… (max 60 s) on rate limits and busy errors.
async function withRetry(fn, { signal, tries = 4 } = {}) {
  let lastError
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await fn()
    } catch (raw) {
      const err = toGeminiError(raw)
      if (err.name === 'AbortError') throw err
      lastError = err
      if (!isRetryable(err) || attempt === tries - 1) break
      const backoff = Math.min(MAX_BACKOFF_MS, 2000 * 2 ** attempt)
      await wait(Math.max(backoff, Math.min(err.retryAfterMs, MAX_BACKOFF_MS)), signal)
    }
  }
  throw lastError
}

// Asks for JSON that follows `schema` about a few photos. Returns the parsed object.
export async function askAboutPhotos({ prompt, photos = [], describe, schema, model = LABEL_MODEL, signal }) {
  const parts = await photoParts(prompt, photos, describe)
  const text = await withRetry(() => generate({ model, parts, schema, signal }), { signal })
  try {
    return JSON.parse(text)
  } catch {
    throw new GeminiError('Gemini answered in the wrong format.', { status: 0 })
  }
}

// Asks for plain text (the trip story): the larger model first, the label model if it stays busy.
export async function askForText({ prompt, photos = [], describe, schema, signal }) {
  const parts = await photoParts(prompt, photos, describe)
  let lastError
  for (const model of [STORY_MODEL, LABEL_MODEL]) {
    try {
      const text = await withRetry(() => generate({ model, parts, schema, signal }), { signal, tries: 2 })
      return schema ? JSON.parse(text) : text
    } catch (err) {
      if (err.name === 'AbortError') throw err
      lastError = toGeminiError(err)
      if (!isRetryable(lastError)) break
    }
  }
  throw lastError
}

// One tiny text request (no photos) to check that a pasted key works.
// Returns { busy: false } when Gemini answered, or { busy: true } when Google accepted the key but its
// servers stayed busy (5xx / rate limit): a wrong key is refused with 400/403 before the model runs.
export async function testGeminiKey(key, signal) {
  const { GoogleGenAI } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey: key.trim() })
  try {
    await withRetry(
      () =>
        ai.models.generateContent({
          model: LABEL_MODEL,
          contents: 'Reply with the word OK.',
          // Thinking tokens count towards maxOutputTokens, so keep thinking low and leave room for the answer.
          config: { abortSignal: signal, maxOutputTokens: 256, thinkingConfig: { thinkingLevel: 'LOW' } },
        }),
      { signal, tries: 3 },
    )
    return { busy: false }
  } catch (raw) {
    const err = toGeminiError(raw)
    if (err.name !== 'AbortError' && (err.status >= 500 || err.quota)) return { busy: true, quota: err.quota }
    throw err
  }
}

// ---------- Batches ----------
// Runs `handle(batch)` over `items` in batches of 8 with 2 requests in flight.
// handle returns the answers to save; onBatchDone(batch, answers) saves them at once.
// After 5 failed batches in a row it stops and reports them. A quota error that won't clear
// is passed to onQuota(err), which can wait (pause) and return true to carry on.
export async function runBatches(items, handle, { signal, onBatchDone, onBatchFailed, onQuota, shouldStop } = {}) {
  const batches = []
  for (let i = 0; i < items.length; i += BATCH_SIZE) batches.push(items.slice(i, i + BATCH_SIZE))
  let next = 0
  let failuresInRow = 0
  let fatal = null

  async function worker() {
    while (next < batches.length && !fatal && !signal?.aborted && !shouldStop?.()) {
      const batch = batches[next++]
      try {
        const answers = await handle(batch)
        failuresInRow = 0
        await onBatchDone?.(batch, answers)
      } catch (err) {
        if (err.name === 'AbortError') return
        if (err.quota && onQuota) {
          // Put the batch back and let the caller decide whether to pause and carry on.
          batches.push(batch)
          const carryOn = await onQuota(err)
          if (!carryOn) {
            fatal = err
            return
          }
          continue
        }
        failuresInRow += 1
        await onBatchFailed?.(batch, err)
        if (failuresInRow >= MAX_FAILURES) fatal = new GeminiError(`Gemini failed ${MAX_FAILURES} times in a row: ${err.message}`, err)
      }
    }
  }

  await Promise.all(Array.from({ length: IN_FLIGHT }, worker))
  if (fatal) throw fatal
}
