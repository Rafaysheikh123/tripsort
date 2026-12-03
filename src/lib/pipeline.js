// Data-driven pipeline controller with Wake Lock, resume state, and batch-level pause.
import { SHARPNESS_METRIC } from './blur.js'
import { DEFAULT_FACE_EPS, FACE_METRIC } from './cluster.js'
import { buildDayGroups } from './days.js'
import {
  getAllFaceMeta,
  getAllPeople,
  getAllPhotos,
  getEmbeddingKeys,
  getMeta,
  putPhotos,
  setMeta,
} from './db.js'
import { buildPeopleViewData, clusterStoredFaces, runFacePass } from './facePass.js'
import { placement } from './placement.js'
import { DEFAULT_BLUR_THRESHOLD, runQualityPass } from './qualityPass.js'
import { scanFolder } from './scan.js'
import { buildSceneGroups, runScenePass } from './scenePass.js'

const EXCLUDED_FACE_SCENES = new Set(['Screenshot', 'Document'])

async function acquireWakeLock() {
  if (typeof navigator === 'undefined' || !navigator.wakeLock) return null
  try {
    return await navigator.wakeLock.request('screen')
  } catch {
    return null
  }
}

// Faces run on the laptop's own result: a Gemini scene or a Gemini "keep" on a blurry photo
// must not make a finished scan look unfinished.
function isFaceCandidate(photo) {
  // A photo Gemini kept was blurry on the laptop, and blurry photos skip face detection.
  if (photo.blurSource === 'gemini') return false
  const laptop = {
    ...photo,
    scene: photo.sceneSource === 'gemini' ? photo.clipScene : photo.scene,
    blurOverride: photo.blurSource === 'gemini' ? null : photo.blurOverride,
  }
  return placement(laptop) === 'normal' && !EXCLUDED_FACE_SCENES.has(laptop.scene)
}

export async function loadSavedState() {
  let [
    allPhotos,
    savedFolderName,
    savedDirHandle,
    savedTotalPhotos,
    savedPhase,
    savedBlurThreshold,
    savedFaceEps,
    savedFacesEdited,
    savedFaceMetric,
    savedSharpnessMetric,
    embKeys,
    faceMeta,
    people,
  ] = await Promise.all([
    getAllPhotos(),
    getMeta('folderName'),
    getMeta('dirHandle'),
    getMeta('totalPhotos'),
    getMeta('phaseDone'),
    getMeta('blurThreshold'),
    getMeta('faceEps'),
    getMeta('facesEdited'),
    getMeta('faceMetric'),
    getMeta('sharpnessMetric'),
    getEmbeddingKeys(),
    getAllFaceMeta(),
    getAllPeople(),
  ])

  if (!allPhotos.length && !savedDirHandle) {
    return { status: 'empty' }
  }

  // Sharpness scores from an older TripSort version (one variance for the whole photo) are cleared,
  // so the blur pass scores them again with the tile method and the new default threshold.
  if (savedSharpnessMetric !== SHARPNESS_METRIC && allPhotos.some((p) => p.sharpness != null)) {
    for (const photo of allPhotos) photo.sharpness = null
    await putPhotos(allPhotos)
    await setMeta('blurThreshold', DEFAULT_BLUR_THRESHOLD)
    savedBlurThreshold = DEFAULT_BLUR_THRESHOLD
  }

  // Faces grouped by an older TripSort version (Human's similarity score) are grouped again
  // with cosine similarity. This only needs the stored face embeddings, not the folder.
  if (faceMeta.length > 0 && savedFaceMetric !== FACE_METRIC) {
    const regrouped = await clusterStoredFaces(DEFAULT_FACE_EPS)
    faceMeta = regrouped.faces
    people = regrouped.people
    savedFaceEps = regrouped.faceEps
    savedFacesEdited = false
  }

  const phaseDone = typeof savedPhase === 'number' ? savedPhase : 0
  const scanned = allPhotos.filter((p) => p.status === 'scanned')
  const counts = {
    photos: scanned.length,
    heic: allPhotos.filter((p) => p.kind === 'heic').length,
    videos: allPhotos.filter((p) => p.kind === 'video').length,
    errors: allPhotos.filter((p) => p.status === 'error').length,
  }

  const embSet = new Set(embKeys)
  const needsScenes = scanned.some((p) => !embSet.has(p.path) || p.scene == null)
  const needsQuality = scanned.some((p) => p.sharpness == null)
  const faceCandidates = scanned.filter(
    isFaceCandidate,
  )
  const needsFaces = faceCandidates.some((p) => p.faceIds == null)

  if (phaseDone >= 4 && !needsScenes && !needsQuality && !needsFaces) {
    return {
      status: 'done',
      phaseDone,
      folderName: savedFolderName || 'Restored folder',
      dirHandle: savedDirHandle || null,
      counts,
      scannedPhotos: scanned,
      dayGroups: buildDayGroups(scanned),
      sceneGroups: buildSceneGroups(scanned),
      blurThreshold:
        typeof savedBlurThreshold === 'number' ? savedBlurThreshold : DEFAULT_BLUR_THRESHOLD,
      faceEps: typeof savedFaceEps === 'number' ? savedFaceEps : DEFAULT_FACE_EPS,
      facesEdited: Boolean(savedFacesEdited),
      faces: faceMeta,
      people,
      peopleData: buildPeopleViewData(scanned, faceMeta, people),
    }
  }

  if (!savedDirHandle) return { status: 'empty' }

  let done = 0
  let total = typeof savedTotalPhotos === 'number' ? savedTotalPhotos : scanned.length
  if (phaseDone < 1) {
    done = scanned.length + counts.errors
    total = Math.max(total, done)
  } else if (needsScenes) {
    done = scanned.filter((p) => embSet.has(p.path) && p.scene != null).length
    total = scanned.length
  } else if (needsQuality) {
    done = scanned.filter((p) => p.sharpness != null).length
    total = scanned.length
  } else if (needsFaces) {
    done = faceCandidates.filter((p) => p.faceIds != null).length
    total = faceCandidates.length
  }

  return {
    status: 'incomplete',
    phaseDone,
    folderName: savedFolderName || savedDirHandle.name || 'Folder',
    dirHandle: savedDirHandle,
    done,
    total,
  }
}

export async function runPipeline(
  dirHandle,
  {
    resume = false,
    shouldPause,
    signal,
    onScanProgress,
    onDayReady,
    onSceneProgress,
    onModelProgress,
    onClipDevice,
    onSceneReady,
    onQualityProgress,
    onQualityReady,
    onFaceProgress,
    onFaceBackend,
    onFaceReady,
    onPassError,
  } = {},
) {
  let wakeLock = await acquireWakeLock()
  const handleVisibility = async () => {
    if (document.visibilityState === 'visible' && !signal?.aborted && !shouldPause?.()) {
      wakeLock = await acquireWakeLock()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }

  try {
    const priorPhaseDone = resume ? ((await getMeta('phaseDone')) ?? 0) : 0

    // Pass 1: read + thumbs (on resume, verifies folder and scans only missing/changed files).
    const scanResult = await scanFolder(dirHandle, {
      resume,
      onProgress: onScanProgress,
      shouldPause,
      signal,
    })
    if (!scanResult || signal?.aborted) return { aborted: true }
    if (scanResult.paused) return { paused: true, phase: 1 }

    // Preserve higher phaseDone if resuming a folder whose files did not regress.
    if (priorPhaseDone > 1) {
      await setMeta('phaseDone', priorPhaseDone)
    } else {
      await setMeta('phaseDone', 1)
    }

    onDayReady?.(scanResult)

    const allPhotos = await getAllPhotos()
    let latestScanned = allPhotos.filter((p) => p.status === 'scanned')
    if (latestScanned.length === 0) {
      await setMeta('phaseDone', 4)
      return { paused: false, completed: true }
    }

    // Pass 2: scenes — run if any scanned photo has no embedding OR scene == null.
    const embKeys = new Set(await getEmbeddingKeys())
    const needsScenes = latestScanned.some((p) => !embKeys.has(p.path) || p.scene == null)
    let scenesRan = false

    if (needsScenes) {
      try {
        const sceneResult = await runScenePass({
          onProgress: onSceneProgress,
          onModelProgress,
          onDevice: onClipDevice,
          shouldPause,
          signal,
        })
        if (!sceneResult || signal?.aborted) return { aborted: true }
        if (sceneResult.paused) return { paused: true, phase: 2 }
        scenesRan = true
        await setMeta('phaseDone', 2)
        onSceneReady?.(sceneResult)
      } catch (err) {
        if (signal?.aborted) return { aborted: true }
        console.error('Scenes pass failed:', err)
        onPassError?.({
          passName: 'Scenes',
          message: err?.message || 'Scene tagging failed.',
        })
        return { failed: true, passName: 'Scenes' }
      }
    } else {
      onSceneReady?.({ sceneGroups: buildSceneGroups(latestScanned) })
    }

    // Reload latest scanned records in case scenes pass updated scene fields.
    latestScanned = (await getAllPhotos()).filter((p) => p.status === 'scanned')

    // Pass 3: quality (blur + duplicates) — run if sharpness == null OR scenes ran this run.
    const needsQuality = scenesRan || latestScanned.some((p) => p.sharpness == null)
    if (needsQuality) {
      try {
        const qualityResult = await runQualityPass(dirHandle, {
          onProgress: onQualityProgress,
          shouldPause,
          signal,
        })
        if (!qualityResult || signal?.aborted) return { aborted: true }
        if (qualityResult.paused) return { paused: true, phase: 3 }
        latestScanned = qualityResult.scannedPhotos
        await setMeta('phaseDone', 3)
        onQualityReady?.(qualityResult)
      } catch (err) {
        if (signal?.aborted) return { aborted: true }
        console.error('Blur & Duplicates pass failed:', err)
        onPassError?.({
          passName: 'Blur & Duplicates',
          message: err?.message || 'Blur and duplicate check failed.',
        })
        return { failed: true, passName: 'Blur & Duplicates' }
      }
    } else {
      const savedBlur = await getMeta('blurThreshold')
      onQualityReady?.({
        blurThreshold: typeof savedBlur === 'number' ? savedBlur : DEFAULT_BLUR_THRESHOLD,
        scannedPhotos: latestScanned,
      })
    }

    // Pass 4: faces — run if any eligible photo has faceIds == null, or faces were never grouped
    // with cosine similarity (a person can have zero cards when every face is unmatched).
    const [faceMeta, existingPeople, faceMetric] = await Promise.all([
      getAllFaceMeta(),
      getAllPeople(),
      getMeta('faceMetric'),
    ])
    const eligible = latestScanned.filter(isFaceCandidate)
    const needsFaces =
      eligible.some((p) => p.faceIds == null) ||
      (faceMeta.length > 0 && faceMetric !== FACE_METRIC)

    if (needsFaces) {
      try {
        const faceResult = await runFacePass(dirHandle, {
          onProgress: onFaceProgress,
          onBackend: onFaceBackend,
          shouldPause,
          signal,
        })
        if (!faceResult || signal?.aborted) return { aborted: true }
        if (faceResult.paused) return { paused: true, phase: 4 }
        await setMeta('phaseDone', 4)
        // Re-read the photos: the face pass saved faceIds, and the app must not keep (and later save) older copies.
        const withFaces = (await getAllPhotos()).filter((p) => p.status === 'scanned')
        onFaceReady?.({ ...faceResult, scannedPhotos: withFaces })
      } catch (err) {
        if (signal?.aborted) return { aborted: true }
        console.error('Faces pass failed:', err)
        onPassError?.({
          passName: 'Faces',
          message: err?.message || 'Face detection failed.',
        })
        return { failed: true, passName: 'Faces' }
      }
    } else {
      const [savedEps, savedEdited] = await Promise.all([
        getMeta('faceEps'),
        getMeta('facesEdited'),
      ])
      await setMeta('phaseDone', 4)
      onFaceReady?.({
        faces: faceMeta,
        people: existingPeople,
        faceEps: typeof savedEps === 'number' ? savedEps : DEFAULT_FACE_EPS,
        facesEdited: Boolean(savedEdited),
        scannedPhotos: latestScanned,
      })
    }

    return { paused: false, completed: true }
  } finally {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
    try {
      await wakeLock?.release()
    } catch {
      // Ignore already-released wake lock errors.
    }
  }
}
