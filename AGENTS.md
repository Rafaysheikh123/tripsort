# TripSort — rules for every agent

## What we are building
TripSort is a free website that sorts a big photo folder (up to 16,000 photos) into folders by day, scene, person, duplicates and blurry. All AI runs inside the user's browser, so photos are never uploaded. It is a college FAI project and must work in a live demo on Chrome or Edge, on Windows and Mac.

## Hard rules
- Frontend only: React + Vite, plain JavaScript (no TypeScript). No backend, no database server. Deployed on Vercel as a static site.
- Never send photos, thumbnails or embeddings to any server. The only network requests allowed are AI model downloads (Hugging Face / jsDelivr). Phase 7 extras that need the network must be opt-in with a clear button.
- Never change, rename or delete the user's original photos. Copy is the default. Move happens only if the user picks it and confirms.
- Never keep a full-size image in memory. Decode one file at a time with `createImageBitmap(file, { resizeWidth, resizeQuality: 'medium' })`, make what you need, then call `bitmap.close()`.
- All AI work runs in Web Workers so the page never freezes. Workers are created with `new Worker(new URL('./workers/x.worker.js', import.meta.url), { type: 'module' })`.
- Process photos in batches of 32 and save results to IndexedDB after every batch, so a scan can resume after the tab closes.
- Chrome and Edge only. If `window.showDirectoryPicker` is missing, show: "Please open TripSort in Chrome or Edge on a laptop."
- Do not add COOP/COEP headers.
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
| Trip story + AI summaries (Phase 7, opt-in) | Google Gemini `gemini-4-hydrogen` REST `generateContent` with `fetch` (retries when busy, then falls back to `gemini-3.8-flash`); the user's own key lives only in localStorage |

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
  lib/search.js           text search: CLIP text embedding + top-k (Phase 7a)
  lib/best.js             Best 20 picker (Phase 7b)
  lib/places.js           GPS cells + opt-in place names (Phase 7c)
  lib/story.js            opt-in Gemini trip story + summaries for scene/person/place/search (Phase 7d)
  workers/clip.worker.js
  workers/face.worker.js
  components/             FolderPicker, ProgressBar, PhotoGrid, GroupView, PeopleCards, ReviewScreen,
                          SearchView, BestView, PlacesView, AiSummary
```

## Data (IndexedDB database "tripsort")
- `photos` store, key = relative path:
  `{ path, name, size, lastModified, takenAt, gps, day, scene, sceneScore, sharpness, isBlurry, blurOverride, dupGroup, isBestInDup, faceIds, status }`
- `thumbs` store, key = path: 256 px JPEG Blob (quality 0.75)
- `embeddings` store, key = path: CLIP `Float32Array(512)`, L2-normalised
- `faces` store, key = faceId: `{ faceId, path, box, crop, embedding, personId }`
- `people` store, key = personId: `{ personId, name, coverFaceId, faceCount }`
- `meta` store: `{ folderName, dirHandle, totalPhotos, lastBatchIndex, phaseDone, blurThreshold, sharpnessMetric, faceEps, faceMetric, facesEdited, placeNames }`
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
