# TripSort — AI modes spec (laptop, laptop + Gemini, Gemini for every photo)

Put this file in the repo root next to AGENTS.md and DESIGN.md. It replaces the "never send photos" rule with an opt-in one (see Privacy).

## 1. The three modes
Chosen on the **Choose AI mode** screen, right after the user picks a folder (before scanning). Stored in IndexedDB `meta.mode` and shown as a badge in the top bar, where the user can switch mode or connect/remove a key at any time.

| Mode id | Name in UI | Badge | Needs key | What goes to Google |
| --- | --- | --- | --- | --- |
| `gpu` | On this laptop | Recommended (default, preselected) | No | Nothing |
| `hybrid` | Laptop + Gemini | Best results | Yes | A few hundred 256 px thumbnails, only where Gemini helps |
| `api` | Gemini for every photo | Uses most quota | Yes | One 256 px thumbnail per photo |

All three modes give all 8 sorts: By Day, By Scene, By Person, Duplicates, Blurry, Best 20, By Place, Search. Modes only change *who* does parts of the work.

## 2. What always stays on the laptop (every mode)
- Reading files, EXIF dates and GPS, thumbnails.
- CLIP image embeddings (needed for duplicates, search and Best 20 even in `api` mode).
- Duplicates (hash + CLIP cosine), blur (Laplacian variance).
- Faces and person groups (Human + DBSCAN). **Face crops and face groups are never sent to any API.**
- Writing output folders.

## 3. Feature by feature
| Feature | `gpu` (laptop) | `hybrid` adds | `api` changes |
| --- | --- | --- | --- |
| By Day | EXIF date groups, "Day 1 · 12 Nov" | Day titles from that day's 3 best photos, e.g. "Day 2 · Fort and old churches" | same as hybrid |
| By Scene | CLIP zero-shot labels | Gemini relabels only photos with sceneScore < 0.35 or "Other" | Gemini labels every photo (CLIP is the fallback if a call fails) |
| By Person | Laptop only | — | — |
| Duplicates | Laptop only | — | — |
| Blurry | Laplacian score | Gemini checks only borderline photos (score within ±20 % of threshold): "intentional motion/night shot, keep?" | same as hybrid |
| Best 20 | Laptop picks (sharp, no repeats, spread over days and scenes) | Gemini reranks the laptop's top 60 to 20 and writes a one-line caption for each | same as hybrid |
| Trip story | Shows "Connect Gemini to write a trip story" | 150-word story from Best 20 + days + places; Copy, Write again, Shorter | same |
| By Place | GPS → reverse geocode of rounded coordinates (opt-in button, coordinates only) | Gemini guesses the place for photos without GPS, one sample per day/scene cluster, tagged "Gemini guess" | Gemini guesses for every no-GPS photo |
| Search | CLIP text→image search; suggestion chips built from the folder's top scene labels and places | Chips written by Gemini from Best 20 captions ("prawn curry on the table") | Also matches each photo's Gemini caption (CLIP score + caption match combined) |

On-demand everywhere: in `gpu` mode with a key connected, each folder view gets an **"Improve with Gemini"** button that runs the `hybrid` step for that folder only, after a confirm showing how many thumbnails will be sent.

## 4. Gemini client (`src/lib/gemini.js`)
- Use the official `@google/genai` SDK in the browser. Check the current model names and request format with Context7. Use a Flash-class model for labels and captions, and the same for the story unless a better one is clearly available on a free key.
- Key: pasted by the user in the Connect Gemini dialog, tested with one tiny request, saved only in `localStorage` (`tripsort.geminiKey`). Never in code, env files, the repo or IndexedDB exports. "Remove key" clears it.
- Always ask for **structured JSON output** with a response schema, e.g. `{ items: [{ path, scene, caption, place, keep }] }`.
- Batch: up to 8 thumbnails per request, 2 requests in flight, exponential backoff on 429/5xx, stop after 5 failures and tell the user.
- Cache every answer in a new IndexedDB store `ai` (key = path + task) so nothing is ever sent twice, and a closed tab resumes.
- Show progress for API work like the other passes, with a "Stop sending" button. If quota runs out, keep laptop results and show which photos weren't improved.

## 4b. Long Gemini jobs: stop, pause and resume (any time Gemini analyses many photos)
Applies to `api` mode, "Caption every photo", and any "Improve with Gemini" run over more than 200 photos. Screen: **8 · Gemini analysis** in the design.
- **Job record** in IndexedDB `meta.geminiJob`: `{ task, total, done, failed, status: 'running'|'paused-quota'|'stopped'|'done', resumeAt, startedAt }`. Each photo's answer is saved to the `ai` store the moment it arrives, so nothing is ever sent twice.
- **Before it starts:** confirm dialog with the count and an honest note: "On a free key this can take several hours and may pause at your daily limit." Buttons: Send all · Only unsure photos (switches to hybrid) · Cancel.
- **While running:** big counter "5,120 of 16,284 analysed", amber bar, time left from a moving average, Done / Waiting / Failed-will-retry counts, flying-thumbnail animation. Buttons: Stop sending · Switch to Laptop + Gemini · Keep using the app. The app stays fully usable: laptop results show first and Gemini answers replace them photo by photo.
- **Quota or rate limit (HTTP 429 / RESOURCE_EXHAUSTED):** back off (2 s, 4 s, 8 s… max 60 s). If it keeps failing for 5 minutes, set `paused-quota`, read any retry delay the error gives, else retry in 1 hour; show "Paused: your free Gemini limit is used up for now… will try again at HH:MM" with Try now and Finish the rest on laptop.
- **Stop or closed tab:** status `stopped`. On the next visit show a banner "Gemini analysis stopped at N of M. Resume?" Resume continues from photos with no `ai` entry.
- **Other errors** (bad image, safety block): mark that photo failed, keep its laptop result, retry failed ones once at the end.
- **Done:** summary "16,268 analysed · 16 kept laptop labels" with a link to the improved folders.
- Keep the screen awake with `navigator.wakeLock` while running; warn that closing the laptop lid pauses it.

## 5. Privacy and consent
- New AGENTS.md hard rule: *"Photos may leave the laptop only in `hybrid` or `api` mode, only as 256 px thumbnails, only after the user confirms the count. Never send face crops, face groups, full-size files or file names."*
- Before any batch: confirm dialog "About N small thumbnails will be sent to Google Gemini." with Send / Cancel.
- The Connect Gemini dialog lists what Gemini may look at as checkboxes (trip story + captions, unsure scenes, places without GPS, search suggestions, caption every photo) with counts. Unticked tasks are skipped.

## 6. UI to build (see the design screenshots)
1. **Choose AI mode** screen (3 radio cards, On this laptop preselected and marked Recommended).
2. **Connect Gemini** dialog (key field, Test key, task checkboxes with counts, amber privacy note, "Skip, use laptop only" / "Connect and start scanning").
3. Top-bar mode badge on every screen: "On this laptop · Connect Gemini" or "Laptop + Gemini · key ends in 4f2a".
4. Dashboard sidebar groups: Days, Highlights (Best 20), Places, Scenes, People, Clean up. Each folder header says how it was found ("CLIP on your laptop", "From GPS", "Gemini guess").
5. **Best 20 + trip story** screen.
6. **Search + By place** screen with suggestion chips (and a small "written by Gemini" label when they came from Gemini).

## 7. Build order (one commit each)
A. Mode screen, mode badge, Connect Gemini dialog, `gemini.js`, `ai` store, AGENTS.md rule update.
B. Scenes (hybrid/api), day titles, borderline blur check.
C. Best 20 rerank + captions, trip story, place guesses.
D. Search chips and caption search, "Improve with Gemini" per folder.
E. Long Gemini jobs: stop, pause on quota, resume (section 4b) and the Gemini analysis screen.
Done when, for each step: works in all three modes on test-photos, and `gpu` mode sends zero network requests to Google (check DevTools → Network).
