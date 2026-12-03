// Prompts for the opt-in Gemini summaries of a scene, place or search folder (Phase 7d).
// The trip story itself is written in geminiPass.js from the Best 20 captions.

// Gemini gets at most this many thumbnails per summary, which keeps free-tier requests small.
export const STORY_PHOTO_LIMIT = 20

const SHARED_RULES = `Each photo comes after a line with its day, scene and place. Write in simple
English, in one warm, friendly paragraph. Mention real things you can see in the photos. Do not
invent names of people or places that are not given, and do not guess who anyone is.`

// The opening line tells Gemini what this set of photos is.
export function storyPrompt(kind, label) {
  const openings = {
    scene: `These photos from one trip were sorted into the scene "${label}", in time order. Describe what happened in these moments in about 100 words.`,
    place: `These photos from one trip were taken in or near ${label}, in time order. Describe the visit to this place in about 100 words.`,
    search: `These photos matched the search "${label}" in the user's trip photos. Describe what they show in about 100 words.`,
  }
  return `${openings[kind] || openings.search}\n${SHARED_RULES}`
}

// Up to `limit` photos spread evenly through a time-sorted list, so a long group is fairly covered.
export function pickStoryPhotos(photos, limit = STORY_PHOTO_LIMIT) {
  if (photos.length <= limit) return photos
  return Array.from({ length: limit }, (_, i) => photos[Math.floor((i * photos.length) / limit)])
}
