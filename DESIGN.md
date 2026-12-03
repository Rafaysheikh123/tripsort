# TripSort — "Darkroom" UI spec

Dark, photo-first, one warm accent. Photos are the colour; the UI stays quiet around them.

## Tokens (put these in :root in App.css)
| Token | Value | Use |
| --- | --- | --- |
| --bg | #0E0F11 | page background |
| --surface | #16171A | cards, panels |
| --surface-2 | #1D1F23 | tiles inside cards, selected sidebar row (#1F2125) |
| --border | #24262B | card borders; #2A2C31 for buttons and inputs |
| --text | #EDEDEA | main text |
| --text-2 | #B4B4AE | secondary text |
| --text-3 | #8A8A85 | labels, counts, hints |
| --accent | #F5A524 | primary buttons, progress, focus, active step (text on it: #16120A) |
| --accent-soft | #1E1A12 / #221C10 | selected option background, warning banner (text #F8D58B) |
| --success | #86EFAC on #16231A | "done" ticks, "Running on GPU" badge |
| --select | #5B8DEF on #141B2B | multi-select (merge people) |

Fonts (Google Fonts): **Space Grotesk** 600–700 for headings and big numbers, **Inter** 400–600 for everything else.
Sizes: hero 64, page title 40–44, big number 72, card title 16–18, body 15–17, labels 12–14.
Radius: cards 20–24, buttons and inputs 12–14, photo tiles 10–12, pills 999.
Spacing: 8 px grid; page max-width 1240 with 32 px side padding; card padding 24.
Buttons and inputs at least 44 px tall. No gradients, no emoji, inline stroke SVG icons (2 px).

## Screens
1. **Home** — logo (two stacked frames), hero headline, one-line privacy promise, amber "Choose photo folder" button, "Works in Chrome and Edge" note. Right side: a preview card of sorted folders (each a 2×2 mosaic of thumbnails, name, count). Below: 3 numbered steps.
2. **Scanning** — big live counter "9,812 of 16,284", amber progress bar, "about 7 min left · 24 photos/sec". A step list: Read dates ✓ → Scene AI % → Duplicates and blur → Faces (done = green tick, active = amber ring, waiting = grey ring). Side cards: "Found so far" (days, scenes, duplicates, screenshots) and "Just labelled" thumbnails with scene tags. GPU/CPU badge top right. Pause button.
3. **Folder dashboard** (main screen, idea from the "click any folder and see every picture" demo) — top bar: logo, search box ("Search in words, like 'sunset at the beach'"), amber "Create folders". Left sidebar grouped: Days, Scenes, People, Clean up (Duplicates, Blurry), each row = colour dot from its cover photo, name, count; selected row highlighted. Main: group label, folder title, "N photos · how it was found" line, actions; for Duplicates/Blurry an amber info banner; then a 6-column square thumbnail grid ("Best shot" badge on the kept photo of each duplicate set, other duplicates dimmed).
4. **People** — "Who's who?" title, strictness slider (left = fewer, bigger groups; right = stricter). 4-column cards: 2–3 round face crops, name input (filled name gets amber border), photo count. Selecting two cards shows a blue bar "Same person in both cards? Merge into one person". Footer: "Next: create folders".
5. **Create folders** — left: tree preview of "TripSort Sorted" with checkboxes for By Day / By Scene / By Person and fixed rows for Duplicates, Blurry, Unsorted, Videos with counts. Right: Copy (recommended) / Move radio cards, size to copy vs free space with a bar, big amber "Create folders" button, note about Chrome's permission prompt. After writing: success state with "Open folder" hint and list of any failed files.

6. **Choose AI mode** (after choosing a folder) — "How should TripSort look at your photos?". Three radio cards: On this laptop (Recommended, green badge, preselected), Laptop + Gemini (Best results, amber badge), Gemini for every photo (Uses most quota, grey badge). Each lists green ✓ for what it does and amber + for what Gemini adds, plus a one-line footnote. Selected card: amber 2 px border on #1E1A12. Button changes to "Start scanning" or "Next: connect Gemini".
7. **Connect Gemini** (dialog over a dimmed, blurred dashboard) — key field (password) + Test key, green "Key works · ends in 4f2a", checkboxes for what Gemini may look at with counts, amber privacy note, "Skip, use laptop only" and "Connect and start scanning".
8. **Best 20 + trip story** — 4-column grid of photos with one-line captions; right card: trip story title and text, Copy / Write again / Shorter. Without a key the card shows a "Connect Gemini to write a trip story" button.
9. **Search + By place** — big search field with amber border, suggestion chips ("Ideas from your trip"), result grid with match % badges, "Save as folder"; right card lists places with a source tag: GPS (green), Gemini guess (amber), No GPS (grey).
Top bar on every screen after scanning carries the mode badge: "On this laptop · Connect Gemini" or "Laptop + Gemini · key ends in 4f2a".

## Motion: "flying photos"
Photos look like little prints (5 px radius, 2 px off-white #EDEDEA border, soft shadow) and fly into folders. CSS keyframes only, transform + opacity only (GPU-smooth), no animation library.

1. **Home: photos fly into folders.** 8 small prints (46×34) start outside the preview card to the left, scattered and rotated (–20° to +22°), and fly into the six folder mosaics, shrinking to 50 % and fading out on arrival. 5.6 s loop, 0.7 s stagger, ease cubic-bezier(.45,0,.2,1). Keyframes: 0 % at start offset + rotation, opacity 0 → 10 % opacity 1 → 68 % at target, scale .5 → 80–100 % scale .2, opacity 0. Use CSS variables per print: --sx, --sy, --r.
2. **Home: drifting prints.** 3 bigger prints (≈70×52, 3 px border) sit on the card corners and drift 10 px up and down while rotating gently. 7 s ease-in-out loop, different negative delays.
3. **Scanning: photo stream.** An 88 px dark band inside the progress card: prints slide left → right into an amber folder icon that pulses (scale 1 → 1.12, 1.4 s). 4.2 s loop, 0.6 s stagger. In the real app, use the actual thumbnails being processed instead of colour blocks.
4. **Scanning: "Just labelled".** Each new thumbnail pops in (scale .6 → 1.04 → 1, rises 16 px, 0.4 s) with its scene tag.
5. **Dashboard: grid rise.** When a folder opens, tiles rise in (translateY 18 px → 0, scale .94 → 1, 0.45 s, 35 ms stagger per tile; cap the stagger at the first 24 tiles).
6. **Create folders (in the app):** while writing, the same flying prints go from the summary card into each folder row, and the row's count ticks up.

Everything else: 150–200 ms ease-out on hover and selection. Always add `@media (prefers-reduced-motion: reduce)` that turns these animations off. Pause the Home loops when the tab is hidden (the browser does this for CSS animations automatically).
