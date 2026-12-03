# TripSort — rules for every agent

## What we are building
TripSort is a free website that sorts a big photo folder (up to 16,000 photos) into folders by day, scene, person, duplicates and blurry. All AI runs inside the user's browser, so photos are never uploaded. It is a college FAI project and must work in a live demo on Chrome or Edge, on Windows and Mac.

## Hard rules
- Frontend only: React + Vite, plain JavaScript (no TypeScript). No backend, no database server. Deployed on Vercel as a static site.
- Photos may leave the laptop only in `hybrid` or `api` mode (see AI_MODES.md), only as 256 px thumbnails, only after the user confirms the count. Never send face crops, face groups, full-size files, file names or embeddings. In `gpu` mode ("On this laptop") there are zero requests to Google; the only network requests are AI model downloads (Hugging Face / jsDelivr) and the opt-in OSM place lookup button.
- The Gemini key lives only in `localStorage` (`tripsort.geminiKey`): never in code, env files, the repo or IndexedDB.
- Never change, rename or delete the user's original photos. Copy is the default. Move happens only if the user picks it and confirms.
- Never keep a full-size image in memory. Decode one file at a time with `createImageBitmap(file, { resizeWidth, resizeQuality: 'medium' })`, make what you need, then call `bitmap.close()`.
- All AI work runs in Web Workers so the page never freezes. Workers are created with `new Worker(new URL('./workers/x.worker.js', import.meta.url), { type: 'module' })`.
- Process photos in batches of 32 and save results to IndexedDB after every batch, so a scan can resume after the tab closes.
- Chrome and Edge only. If `window.showDirectoryPicker` is missing, show: "Please open TripSort in Chrome or Edge on a laptop."
- Do not add COOP/COEP headers.
- UI follows DESIGN.md ("Darkroom") and the screens in `tripsort-design/design-source/`: tokens are CSS variables in `App.css`, dark by default with a light theme (`tripsort.theme` in localStorage). Inter and Space Grotesk are self-hosted in `public/fonts` (no font request to Google). Motion is CSS keyframes (transform/opacity) with a `prefers-reduced-motion` fallback.
- Keep code small and readable; a student explains it in a viva. Put a one-line comment above each AI function naming the concept (embedding, cosine similarity, zero-shot classification, DBSCAN, Laplacian variance).
- Don't add libraries beyond the stack below without asking.
- Check current library APIs with Context7 before using them (Transformers.js, Human, exifr, idb, density-clustering).

## Stack
| Job | Tool |
| --- | --- |
| UI | React + Vite, one `App.css`, no UI framework |
| Read and write folders | File System Access API, `showDirectoryPicker({ mode: 'readwrite' })` |
| Dates and GPS | `exifr` |
| Scenes, duplicates, text search | CLIP via `@huggingface/transformers`, model `Xenova/clip-vit-base-patch32`, `CLIPVisionModelWithProjection` + `CLIPTextModelWithProjection`, vision on device `webgpu` (fp16), fallback `wasm` with dtype `q4` (q8 drifted too far: scenes changed for 1 in 3 photos); text model on `wasm` `q8` |
| Faces | `@vladmandic/human`, face detector + description (embedding), `modelBasePath: 'https://cdn.jsdelivr.net/npm/@vladmandic/human/models/'` |
| Face grouping | DBSCAN from `density-clustering`, distance = 1 − similarity |
| Blur | Laplacian variance on a grayscale 256 px thumbnail (16 tiles, mean of the 3 sharpest), own code |
| Storage | IndexedDB via `idb` |
| Place names (Phase 7, opt-in) | OpenStreetMap Nominatim reverse geocoding with `fetch`, max 1 request/second, cached in IndexedDB |
| Gemini (AI modes, AI_MODES.md) | `@google/genai` SDK, loaded only when Gemini is used. `gemini-3.8-flash` for labels, captions, place guesses and search ideas (JSON with `responseJsonSchema`); trip story on `gemini-4-hydrogen`, falling back to flash. 8 thumbnails per request, 2 in flight, backoff on 429/5xx |

## Files
```
src/
  App.jsx                 screens and app state
  App.css
  lib/fs.js               pick folder, list photos, write output folders
  lib/exif.js             dates and GPS
  lib/thumbs.js           256 px thumbnails
  lib/db.js               IndexedDB wrapper
  lib/similarity.js       cosine similarity, top-k
  lib/blur.js             Laplacian variance
  lib/cluster.js          DBSCAN wrapper
  lib/search.js           text search: CLIP text embedding + top-k, plus Gemini captions in api mode
  lib/best.js             Best 20 picker (Phase 7b)
  lib/places.js           GPS cells + opt-in place names (Phase 7c)
  lib/story.js            prompts for the per-folder Gemini summaries (scene/place/search)
  lib/gemini.js           Gemini client: key, requests, retries, batches
  lib/geminiPass.js       AI modes: plan, run and apply Gemini improvements (scenes, blur, day titles,
                          Best 20 + captions + story, place guesses, search ideas)
  workers/clip.worker.js
  workers/face.worker.js
  lib/format.js           count formatting
  components/             FolderPicker (Home), ModeScreen (Choose AI mode), ConnectGemini, ModeBadge, SendConfirm,
                          GeminiJobScreen, useGemini.js, ProgressBar (Scanning), PhotoGrid (Folder dashboard),
                          PeopleCards (Who's who?), ReviewScreen (Create folders), PhotoTiles,
                          SearchView, BestView, PlacesView, AiSummary, ui.jsx (logo, icons, theme toggle),
                          steps.js, useThumbUrls.js, useCoverColours.js
```

## Data (IndexedDB database "tripsort")
- `photos` store, key = relative path:
  `{ path, name, size, lastModified, takenAt, gps, day, scene, sceneScore, sharpness, isBlurry, blurOverride, dupGroup, isBestInDup, faceIds, status }`
- `thumbs` store, key = path: 256 px JPEG Blob (quality 0.75)
- `embeddings` store, key = path: CLIP `Float32Array(512)`, L2-normalised
- `faces` store, key = faceId: `{ faceId, path, box, crop, embedding, personId }`
- `people` store, key = personId: `{ personId, name, coverFaceId, faceCount }`
- `meta` store: `{ folderName, dirHandle, totalPhotos, lastBatchIndex, phaseDone, blurThreshold, sharpnessMetric, faceEps, faceMetric, facesEdited, placeNames, mode, geminiTasks, geminiJob }`
- `ai` store (version 2), key = "task|path": Gemini answers, so nothing is sent twice: `label|<path>` `{ scene, caption }`, `blur|<path>` `{ keep }`, `dayTitle|<dateKey>` `{ title }`, `place|<path>` `{ place }`, `trip|best` `{ paths }`, `trip|story` `{ title, story }`, `trip|chips` `{ ideas }`
- A photo relabelled by Gemini keeps the CLIP result in `clipScene` / `clipSceneScore` and gets `sceneSource: 'gemini'`; a blurry photo Gemini says to keep gets `blurOverride: 'keep'`, `blurSource: 'gemini'`.
  (`placeNames` maps a rounded "lat,lon" cell to a name and survives Start over; the `...Metric` keys let a newer version redo old scores)

## Photo types
Process `.jpg .jpeg .png .webp`. Do not run AI on `.heic .heif` or videos (`.mp4 .mov`). Copy them untouched into `Unsorted/` and `Videos/`.

## Output (written inside the picked folder)
```
TripSort Sorted/
  By Day/Day 1 - 12 Nov 2026/
  By Scene/Beach/
  By Person/<name>/
  Duplicates/
  Blurry/
  Unsorted/
  Videos/
```
A non-best duplicate goes only to `Duplicates/`. A blurry photo goes only to `Blurry/`. Neither appears in the other groups.

## Phases (do ONLY the phase in my prompt)
0 Setup · 1 Read folder + group by day · 2 CLIP scenes · 3 Duplicates + blur · 4 Faces · 5 Review + create folders · 6 Scale to 16,000 + resume · 7 Extras · 8 Demo (no code)

## When you finish a phase
1. Run `npm run build` and fix every error and warning you caused.
2. Start `npm run dev` and use the browser subagent to load the page and check the console for errors. (Folder picking needs a human click, so I test that part myself.)
3. Stop. Print: files changed, how I should test, what is not done. Do not start the next phase.
