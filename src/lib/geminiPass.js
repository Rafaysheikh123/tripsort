// Gemini improvements on top of the laptop results (AI_MODES.md section 3). Each task sends
// 256 px thumbnails only, and every answer is saved in the "ai" store so nothing is sent twice.
import { pickBestPhotos } from './best.js'
import { dayLabel } from './days.js'
import { getAiAnswers, putAiAnswers } from './db.js'
import { BATCH_SIZE, askAboutPhotos, askForText, runBatches } from './gemini.js'
import { placement } from './placement.js'
import { SCENES } from './scenes.js'

// A CLIP label below this softmax score (or "Other") counts as unsure.
export const UNSURE_SCORE = 0.35
// Gemini looks again at blurry photos whose sharpness is within 20 % below the threshold.
const BORDERLINE = 0.8
const BEST_POOL = 60
const DAY_TITLE_PHOTOS = 3

export const MODES = ['gpu', 'hybrid', 'api']
export const MODE_NAMES = { gpu: 'On this laptop', hybrid: 'Laptop + Gemini', api: 'Gemini for every photo' }

// What the user lets Gemini look at (Connect Gemini dialog).
export const TASKS = [
  { id: 'story', label: 'Trip story, day titles and Best 20 captions' },
  { id: 'scenes', label: 'Unsure scenes and blurry photos (second opinion)' },
  { id: 'places', label: 'Place names for photos without GPS' },
  { id: 'chips', label: 'Search suggestions from your trip' },
  { id: 'captionAll', label: 'Caption every photo' },
]
export const DEFAULT_TASKS = { story: true, scenes: true, places: true, chips: true, captionAll: false }

const SCENE_LABELS = [...SCENES.map((s) => s.label), 'Other']

const isScanned = (p) => p.status === 'scanned'
const isNormal = (p) => isScanned(p) && placement(p) === 'normal'
// The photo fields Gemini may change (saved with patchPhotos, so other passes' fields stay intact).
export const GEMINI_PHOTO_FIELDS = ['scene', 'sceneScore', 'clipScene', 'clipSceneScore', 'sceneSource', 'isBlurry', 'blurOverride', 'blurSource']

const clipScene = (p) => p.clipScene ?? p.scene
const clipScore = (p) => p.clipSceneScore ?? p.sceneScore ?? 0
export const isUnsure = (p) => clipScene(p) === 'Other' || clipScore(p) < UNSURE_SCORE

// ---------- Saved answers ----------
export async function loadGeminiAnswers() {
  const [label, blur, dayTitle, place, trip] = await Promise.all([
    getAiAnswers('label'),
    getAiAnswers('blur'),
    getAiAnswers('dayTitle'),
    getAiAnswers('place'),
    getAiAnswers('trip'),
  ])
  return { label, blur, dayTitle, place, trip }
}

export const emptyAnswers = () => ({ label: new Map(), blur: new Map(), dayTitle: new Map(), place: new Map(), trip: new Map() })

// ---------- Applying answers to photos ----------
// Returns only the photos that changed: Gemini scenes (keeping the CLIP label in clipScene)
// and blurry photos Gemini says to keep. The laptop result stays wherever Gemini didn't answer.
export function applyGeminiToPhotos(photos, answers, mode) {
  const changed = []
  for (const photo of photos) {
    if (!isScanned(photo)) continue
    let next = photo
    const label = answers.label.get(photo.path)
    if (label?.scene && (mode === 'api' || isUnsure(photo)) && photo.scene !== label.scene) {
      next = { ...next, clipScene: clipScene(photo), clipSceneScore: clipScore(photo), scene: label.scene, sceneSource: 'gemini' }
    }
    const blur = answers.blur.get(photo.path)
    if (blur?.keep && photo.isBlurry && !photo.blurOverride) {
      next = { ...next, isBlurry: false, blurOverride: 'keep', blurSource: 'gemini' }
    }
    if (next !== photo) changed.push(next)
  }
  return changed
}

// Puts the laptop's scene back on every photo Gemini relabelled (used by "Finish on laptop").
export function revertGeminiScenes(photos) {
  return photos
    .filter((p) => p.sceneSource === 'gemini')
    .map((p) => ({ ...p, scene: p.clipScene, sceneScore: p.clipSceneScore, sceneSource: undefined }))
}

// ---------- Planning ----------
// Which photos each step would send, skipping anything already answered.
// `only` (a Set of paths) limits the plan to one folder for "Improve with Gemini".
export function planGemini({ mode, tasks, photos, dayGroups, blurThreshold, answers, only = null }) {
  const inScope = (p) => !only || only.has(p.path)
  const scanned = photos.filter((p) => isScanned(p) && inScope(p))
  const labelAll = mode === 'api' || tasks.captionAll
  const steps = []

  // 1. Labels + captions: every photo, or only the unsure ones.
  if (labelAll || tasks.scenes) {
    const want = labelAll ? scanned : scanned.filter((p) => isNormal(p) && isUnsure(p))
    const todo = want.filter((p) => !answers.label.has(p.path))
    steps.push({ id: 'label', name: labelAll ? 'Labels and captions for every photo' : 'Second opinion on unsure scenes', photos: todo, wanted: want.length })
  }

  // 2. Borderline blur: blurry by a small margin, not already decided by the user.
  if (tasks.scenes && mode !== 'gpu') {
    const want = scanned.filter(
      (p) => p.isBlurry && !p.blurOverride && (p.sharpness ?? 0) >= blurThreshold * BORDERLINE && placement(p) === 'blurry',
    )
    steps.push({ id: 'blur', name: 'Second opinion on borderline blur', photos: want.filter((p) => !answers.blur.has(p.path)), wanted: want.length })
  }

  // 3. Day titles from each day's 3 sharpest photos.
  if (tasks.story) {
    const days = dayGroups
      .filter((g) => !only || g.photos.some((p) => only.has(p.path)))
      .filter((g) => !answers.dayTitle.has(g.dateKey))
    const photosForDays = days.map((g) => ({ group: g, photos: sharpest(g.photos, DAY_TITLE_PHOTOS) }))
    steps.push({ id: 'dayTitle', name: 'Day titles', days: photosForDays, photos: photosForDays.flatMap((d) => d.photos), wanted: dayGroups.length * DAY_TITLE_PHOTOS })
  }

  // 4. Best 20: captions for the laptop's top 60, then a text-only rerank and the story.
  if (tasks.story && !only) {
    steps.push({ id: 'best', name: 'Best 20 captions and trip story', photos: [], pool: true })
  }

  // 5. Place guesses for photos without GPS: one sample per day + scene cluster, or every photo.
  if (tasks.places) {
    const noGps = scanned.filter((p) => isNormal(p) && !p.gps)
    const clusters = new Map()
    for (const p of noGps) {
      const key = `${p.day}|${p.scene}`
      if (!clusters.has(key)) clusters.set(key, [])
      clusters.get(key).push(p)
    }
    const samples = mode === 'api' ? noGps : [...clusters.values()].map((list) => sharpest(list, 1)[0])
    steps.push({ id: 'place', name: 'Place guesses for photos without GPS', photos: samples.filter((p) => !answers.place.has(p.path)), clusters, wanted: samples.length })
  }

  // 6. Search ideas, written from the captions (text only).
  if (tasks.chips && !only) steps.push({ id: 'chips', name: 'Search suggestions', photos: [] })

  return steps
}

function sharpest(list, n) {
  return [...list].sort((a, b) => (b.sharpness ?? 0) - (a.sharpness ?? 0)).slice(0, n)
}

// Thumbnails a plan will send. The Best 20 step adds captions for up to 60 photos not yet labelled.
export async function countPlan(steps, photos, answers) {
  let total = 0
  for (const step of steps) {
    if (step.pool) {
      const pool = await pickBestPhotos(photos, BEST_POOL)
      const labelling = new Set(steps.find((s) => s.id === 'label')?.photos.map((p) => p.path) || [])
      total += pool.filter((p) => !answers.label.has(p.path) && !labelling.has(p.path)).length
    } else {
      total += step.photos.length
    }
  }
  return total
}

// ---------- Prompts and schemas ----------
const itemsSchema = (properties) => ({
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: { type: 'object', properties: { photo: { type: 'integer' }, ...properties }, required: ['photo', ...Object.keys(properties)] },
    },
  },
  required: ['items'],
})

const LABEL_PROMPT = `These photos are from one trip. For each photo give:
- scene: the one label from this list that fits best: ${SCENE_LABELS.join(', ')}.
- caption: what the photo shows, in at most 8 plain words. Never name or guess who people are.`
const LABEL_SCHEMA = itemsSchema({ scene: { type: 'string', enum: SCENE_LABELS }, caption: { type: 'string' } })

const BLUR_PROMPT = `These photos scored low on a sharpness test. For each one, decide if it should stay with the good photos.
keep = true when the blur looks intentional or harmless (a motion shot, night lights, a soft background) and the moment is still clear.
keep = false when it is an accidental blurry shot.`
const BLUR_SCHEMA = itemsSchema({ keep: { type: 'boolean' } })

const DAY_PROMPT = `These are the 3 best photos from one day of a trip. Write a short title for the day in 2 to 5 words,
like "Fort and old churches" or "Beach day and seafood". No names of people and no dates.`
const DAY_SCHEMA = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] }

const PLACE_PROMPT = `For each photo, if you can recognise where it was taken (a well-known landmark, town or area),
give it as "Landmark, Town" or "Town, Region". If you cannot tell, give an empty string. Never use people to guess.`
const PLACE_SCHEMA = itemsSchema({ place: { type: 'string' } })

const RERANK_SCHEMA = { type: 'object', properties: { picks: { type: 'array', items: { type: 'integer' } } }, required: ['picks'] }
const STORY_SCHEMA = { type: 'object', properties: { title: { type: 'string' }, story: { type: 'string' } }, required: ['title', 'story'] }
const CHIPS_SCHEMA = { type: 'object', properties: { ideas: { type: 'array', items: { type: 'string' } } }, required: ['ideas'] }

// The text line about a photo: day, scene, place name and caption. Never a file name or GPS.
function describeLine(photo, { answers, placeName }) {
  const parts = [dayLabel(photo.day, new Date(photo.takenAt)), `scene: ${photo.scene || 'Other'}`]
  const place = placeName(photo)
  if (place) parts.push(`place: ${place}`)
  const caption = answers.label.get(photo.path)?.caption
  if (caption) parts.push(`shows: ${caption}`)
  return parts.join(', ')
}

// "Photo N" numbers in an answer map back to the batch (Gemini never sees a file name).
function byNumber(batch, items, pick) {
  const out = []
  for (const item of items || []) {
    const photo = batch[item.photo - 1]
    if (photo) out.push([photo.path, pick(item)])
  }
  return out
}

// ---------- Running ----------
// Runs the plan step by step. Every batch is saved the moment it arrives and passed to onAnswers,
// so the folders update photo by photo. onProgress({ step, done, total, failed }).
export async function runGeminiPlan(steps, ctx) {
  const { photos, answers, signal, onAnswers, onProgress, onQuota, shouldStop, placeName = () => null, storyLength = 150 } = ctx
  const total = await countPlan(steps, photos, answers)
  let done = 0
  let failed = 0
  const failedPaths = new Set()
  const report = (step) => onProgress?.({ step: step.name, done, total, failed })

  async function save(task, entries) {
    await putAiAnswers(task, entries)
    for (const [path, answer] of entries) answers[task].set(path, answer)
    onAnswers?.(task, entries)
  }

  async function labelPhotos(list, step) {
    await runBatches(list, (batch) => askAboutPhotos({ prompt: LABEL_PROMPT, photos: batch, schema: LABEL_SCHEMA, signal }), {
      signal,
      onQuota,
      shouldStop,
      onBatchDone: async (batch, result) => {
        await save('label', byNumber(batch, result.items, (i) => ({ scene: i.scene, caption: i.caption })))
        done += batch.length
        report(step)
      },
      onBatchFailed: (batch) => {
        failed += batch.length
        batch.forEach((p) => failedPaths.add(p.path))
        report(step)
      },
    })
  }

  for (const step of steps) {
    if (signal?.aborted || shouldStop?.()) break
    report(step)

    if (step.id === 'label') await labelPhotos(step.photos, step)

    if (step.id === 'blur') {
      await runBatches(step.photos, (batch) => askAboutPhotos({ prompt: BLUR_PROMPT, photos: batch, schema: BLUR_SCHEMA, signal }), {
        signal,
        onQuota,
        shouldStop,
        onBatchDone: async (batch, result) => {
          await save('blur', byNumber(batch, result.items, (i) => ({ keep: Boolean(i.keep) })))
          done += batch.length
          report(step)
        },
        onBatchFailed: (batch) => {
          failed += batch.length
          report(step)
        },
      })
    }

    if (step.id === 'dayTitle') {
      for (const { group, photos: dayPhotos } of step.days) {
        if (signal?.aborted || shouldStop?.()) break
        try {
          const result = await askAboutPhotos({ prompt: DAY_PROMPT, photos: dayPhotos, schema: DAY_SCHEMA, signal })
          const title = String(result.title || '').trim()
          if (title) await save('dayTitle', [[group.dateKey, { title }]])
        } catch (err) {
          if (err.name === 'AbortError') throw err
          failed += dayPhotos.length
        }
        done += dayPhotos.length
        report(step)
      }
    }

    if (step.id === 'best') {
      // Captions for the laptop's top 60, then Gemini picks 20 from the captions (no more photos sent).
      const pool = await pickBestPhotos(photos, BEST_POOL)
      await labelPhotos(pool.filter((p) => !answers.label.has(p.path)), step)
      if (signal?.aborted || shouldStop?.()) break
      const captioned = pool.filter((p) => answers.label.get(p.path)?.caption)
      if (captioned.length >= 2) {
        const count = Math.min(20, captioned.length)
        const lines = captioned.map((p, i) => `Photo ${i + 1}: ${describeLine(p, { answers, placeName })}`).join('\n')
        const rerank = await askForText({
          prompt: `Below are ${captioned.length} candidate photos from one trip, described in words. Pick the ${count} that together tell the trip best: varied moments, every day, no near-repeats. Answer with their numbers.\n${lines}`,
          schema: RERANK_SCHEMA,
          signal,
        })
        const picks = [...new Set((rerank.picks || []).map((n) => captioned[n - 1]?.path).filter(Boolean))].slice(0, count)
        if (picks.length) await save('trip', [['best', { paths: picks, from: pool.map((p) => p.path).sort().join('\n') }]])
        await writeTripStory({ answers, photos, placeName, signal, words: storyLength, save })
      }
    }

    if (step.id === 'place') {
      await runBatches(step.photos, (batch) => askAboutPhotos({ prompt: PLACE_PROMPT, photos: batch, schema: PLACE_SCHEMA, signal }), {
        signal,
        onQuota,
        shouldStop,
        onBatchDone: async (batch, result) => {
          const entries = byNumber(batch, result.items, (i) => ({ place: String(i.place || '').trim() }))
          // In Laptop + Gemini mode, the sample's guess covers its whole day + scene cluster.
          const spread = []
          for (const [path, answer] of entries) {
            const sample = batch.find((p) => p.path === path)
            const cluster = step.clusters.get(`${sample.day}|${sample.scene}`) || [sample]
            for (const member of cluster) if (member.path !== path && !answers.place.has(member.path)) spread.push([member.path, { ...answer, from: path }])
          }
          await save('place', [...entries, ...spread])
          done += batch.length
          report(step)
        },
        onBatchFailed: (batch) => {
          failed += batch.length
          report(step)
        },
      })
    }

    if (step.id === 'chips') {
      const best = answers.trip.get('best')?.paths || []
      const captions = best.map((path) => answers.label.get(path)?.caption).filter(Boolean)
      if (captions.length >= 3) {
        const result = await askForText({
          prompt: `These are captions of the best photos from one trip:\n- ${captions.join('\n- ')}\nWrite 5 short search ideas (2 to 5 words each) someone could type to find a moment from this trip, like "prawn curry on the table". No names of people.`,
          schema: CHIPS_SCHEMA,
          signal,
        })
        const ideas = (result.ideas || []).map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
        if (ideas.length) await save('trip', [['chips', { ideas }]])
      }
    }
  }

  return { total, done, failed, failedPaths: [...failedPaths] }
}

// Trip story from the Best 20 captions, days and places (text only, no photos sent).
export async function writeTripStory({ answers, photos, placeName = () => null, signal, words = 150, save }) {
  const paths = answers.trip.get('best')?.paths || []
  const byPath = new Map(photos.map((p) => [p.path, p]))
  const best = paths.map((p) => byPath.get(p)).filter(Boolean).sort((a, b) => a.takenAt - b.takenAt)
  if (best.length < 2) throw new Error('The Best 20 needs captions first.')
  const lines = best.map((p, i) => `Photo ${i + 1}: ${describeLine(p, { answers, placeName })}`).join('\n')
  const result = await askForText({
    prompt: `These are the best photos of one trip, in time order, described in words.\n${lines}\nWrite a warm trip story of about ${words} words in simple English, in one paragraph, and a short title of 3 to 7 words. Mention real things from the descriptions. Do not invent names of people or places that are not given.`,
    schema: STORY_SCHEMA,
    signal,
  })
  const story = { title: String(result.title || '').trim(), story: String(result.story || '').trim(), words }
  if (!story.story) throw new Error('Gemini did not return a story. Please try again.')
  if (save) await save('trip', [['story', story]])
  else await putAiAnswers('trip', [['story', story]])
  return story
}

export { BATCH_SIZE }

// By Place with Gemini guesses: photos in "Unknown place" that got a guess move to a folder named
// after it, marked guess: true ("Gemini guess" in the UI).
export function addPlaceGuesses(groups, placeAnswers, unknownTitle) {
  const unknown = groups.find((g) => g.title === unknownTitle)
  if (!unknown || !placeAnswers?.size) return groups
  const guessed = new Map()
  const rest = []
  for (const photo of unknown.photos) {
    const place = placeAnswers.get(photo.path)?.place
    if (!place) {
      rest.push(photo)
      continue
    }
    if (!guessed.has(place)) guessed.set(place, { key: `guess:${place}`, title: place, cells: [], photos: [], guess: true })
    guessed.get(place).photos.push(photo)
  }
  if (!guessed.size) return groups
  const others = groups.filter((g) => g !== unknown && !guessed.has(g.title))
  // A guess that matches a GPS place name joins that folder.
  for (const g of groups) {
    if (g !== unknown && guessed.has(g.title)) {
      others.push({ ...g, photos: [...g.photos, ...guessed.get(g.title).photos].sort((a, b) => a.takenAt - b.takenAt) })
      guessed.delete(g.title)
    }
  }
  const guessGroups = [...guessed.values()].sort((a, b) => b.photos.length - a.photos.length)
  return [...others, ...guessGroups, ...(rest.length ? [{ ...unknown, photos: rest }] : [])]
}
