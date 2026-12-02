# TripSort

Sort up to 16,000 trip photos into folders (`By Day`, `By Scene`, `By Person`, `Duplicates`, `Blurry`, `Unsorted`, `Videos`) completely inside Chrome or Edge — your photos never leave your laptop.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173/` in Chrome or Edge on a laptop.

## Stress test

To verify stability, memory usage, and resume behavior on a large folder (e.g. 4,000–16,000 photos):

1. **Build a large test dataset** (without touching your originals):
   - Use distinct photos (e.g. an exported phone camera roll). Copied folders are exact duplicates and skip the face pass, so they don't test scale.
2. **Monitor memory and worker tensors during the run**:
   - Open Chrome DevTools → **Console** and **Performance / Memory**.
   - Start a scan and confirm:
     - Progress shows a moving-average ETA and throughput (`about 14 min left · 9 photos/sec`).
     - `Human tensors after batch: …` stays flat across batches (no tensor leak).
     - React state holds metadata only, and the grid keeps rendered thumbnails bounded (`<= 300`).
     - If WebGPU is unavailable and CLIP falls back to CPU (`wasm`), the banner displays `Running on CPU — this will be slower`.
3. **Test Pause, Resume, and closing the tab**:
   - Click **Pause** mid-scan; verify the current 32-photo batch finishes before pausing, then click **Resume**.
   - During a pass, close the browser tab completely, reopen `http://localhost:5173/`, and confirm the landing screen shows `Resume scan of <folder> (X / Y done)` + **Resume scan** and **Start fresh**.
   - Click **Resume scan**, grant folder permission, and confirm previously completed files (`path + size + lastModified`) are skipped without re-scanning.
4. **Verify output**:
   - Run **Review & Create folders** in **Copy** mode, then verify `TripSort Sorted/` and `tripsort-log.txt` are written cleanly while original file counts and byte sizes stay identical.
