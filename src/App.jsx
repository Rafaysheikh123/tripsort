// Screens and app state for TripSort.
import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import FolderPicker from './components/FolderPicker.jsx'
import PhotoGrid from './components/PhotoGrid.jsx'
import ProgressBar from './components/ProgressBar.jsx'
import ReviewScreen from './components/ReviewScreen.jsx'
import { pickBestPhotos } from './lib/best.js'
import { DEFAULT_FACE_EPS } from './lib/cluster.js'
import { buildDayGroups } from './lib/days.js'
import {
  clearAll,
  putPeople,
  putPhotos,
  replacePeople,
  setMeta,
  updateFaceAssignments,
} from './lib/db.js'
import { buildPeopleViewData, clusterStoredFaces } from './lib/facePass.js'
import { ensureReadWritePermission } from './lib/fs.js'
import { loadSavedState, runPipeline } from './lib/pipeline.js'
import { buildPlaceGroups, loadPlaceNames } from './lib/places.js'
import {
  DEFAULT_BLUR_THRESHOLD,
  applyBlurThreshold,
  buildBlurryPhotos,
  buildDupGroups,
} from './lib/qualityPass.js'
import { buildSceneGroups } from './lib/scenePass.js'

// TripSort needs the File System Access API, which only Chrome and Edge have.
const isSupported = typeof window.showDirectoryPicker === 'function'

const INITIAL_PROGRESS = {
  stage: 'listing',
  done: 0,
  total: 0,
  progressText: 'Reading folder…',
  counts: { photos: 0, heic: 0, videos: 0, errors: 0 },
}

export default function App() {
  const [screen, setScreen] = useState('picker')
  const [dirHandle, setDirHandle] = useState(null)
  const [resumeInfo, setResumeInfo] = useState(null)
  const [folderName, setFolderName] = useState('')
  const [progress, setProgress] = useState(INITIAL_PROGRESS)
  const [scanResult, setScanResult] = useState(null)
  const [sceneGroups, setSceneGroups] = useState(null)
  const [sceneProgress, setSceneProgress] = useState(null)
  const [modelProgress, setModelProgress] = useState(null)
  const [clipDevice, setClipDevice] = useState(null)
  const [failedPass, setFailedPass] = useState(null)
  const [qualityProgress, setQualityProgress] = useState(null)
  const [blurThreshold, setBlurThreshold] = useState(DEFAULT_BLUR_THRESHOLD)
  const [scannedPhotos, setScannedPhotos] = useState([])
  const [dupGroups, setDupGroups] = useState(null)
  const [blurryPhotos, setBlurryPhotos] = useState(null)
  const [faceProgress, setFaceProgress] = useState(null)
  const [faceBackend, setFaceBackend] = useState(null)
  const [faces, setFaces] = useState([])
  const [people, setPeople] = useState([])
  const [faceEps, setFaceEps] = useState(DEFAULT_FACE_EPS)
  const [facesEdited, setFacesEdited] = useState(false)
  const [peopleData, setPeopleData] = useState(null)
  const [bestPhotos, setBestPhotos] = useState(null)
  const [placeNames, setPlaceNames] = useState({})
  const [isPaused, setIsPaused] = useState(false)
  const [isPausing, setIsPausing] = useState(false)
  const [error, setError] = useState(null)

  const abortRef = useRef(null)
  const pauseRequestedRef = useRef(false)
  const taskPromiseRef = useRef(null)
  const generationRef = useRef(0)
  const thresholdTimerRef = useRef(null)
  const faceEpsTimerRef = useRef(null)
  const clusterRunRef = useRef(0)
  const hasScenesRef = useRef(false)
  const hasQualityRef = useRef(false)
  const hasFacesRef = useRef(false)

  // By Place groups follow the photos (blur, duplicates) and any looked-up place names.
  const placeGroups = useMemo(
    () => buildPlaceGroups(scannedPhotos, placeNames),
    [scannedPhotos, placeNames],
  )

  // Best 20 needs CLIP embeddings (scenes) and the blur + duplicate pass, so it waits for both.
  const bestReady = Boolean(sceneGroups && dupGroups)
  useEffect(() => {
    if (!bestReady) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const picked = await pickBestPhotos(scannedPhotos)
      if (!cancelled) setBestPhotos(picked)
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [bestReady, scannedPhotos])

  function syncDerivedViews(photos, nextFaces = faces, nextPeople = people) {
    setScanResult((prev) => (prev ? { ...prev, groups: buildDayGroups(photos) } : prev))
    if (hasScenesRef.current) {
      setSceneGroups(buildSceneGroups(photos))
    }
    if (hasQualityRef.current) {
      setDupGroups(buildDupGroups(photos))
      setBlurryPhotos(buildBlurryPhotos(photos))
    }
    if (hasFacesRef.current) {
      setPeopleData(buildPeopleViewData(photos, nextFaces, nextPeople))
    }
  }

  useEffect(() => {
    let cancelled = false
    async function restore() {
      loadPlaceNames()
        .then((names) => !cancelled && setPlaceNames(names))
        .catch(() => {})
      const saved = await loadSavedState()
      if (cancelled || saved.status === 'empty') return

      if (saved.status === 'incomplete') {
        setResumeInfo(saved)
        return
      }

      hasScenesRef.current = true
      hasQualityRef.current = true
      hasFacesRef.current = true

      setDirHandle(saved.dirHandle)
      setFolderName(saved.folderName)
      setScannedPhotos(saved.scannedPhotos)
      setScanResult({
        folderName: saved.folderName,
        groups: saved.dayGroups,
        counts: saved.counts,
      })
      setSceneGroups(saved.sceneGroups)
      setBlurThreshold(saved.blurThreshold)
      setDupGroups(buildDupGroups(saved.scannedPhotos))
      setBlurryPhotos(buildBlurryPhotos(saved.scannedPhotos))
      setFaceEps(saved.faceEps)
      setFacesEdited(saved.facesEdited)
      setFaces(saved.faces)
      setPeople(saved.people)
      setPeopleData(saved.peopleData)
      setScreen('grid')
    }
    restore()
    return () => {
      cancelled = true
    }
  }, [])

  async function startPipelineRun(pickedHandle, { resume }) {
    const generation = ++generationRef.current
    abortRef.current?.abort()
    const prevTask = taskPromiseRef.current
    const controller = new AbortController()
    abortRef.current = controller
    pauseRequestedRef.current = false

    setResumeInfo(null)
    setError(null)
    setFailedPass(null)
    setIsPaused(false)
    setIsPausing(false)
    setDirHandle(pickedHandle)
    setFolderName(pickedHandle.name)

    if (!resume) {
      hasScenesRef.current = false
      hasQualityRef.current = false
      hasFacesRef.current = false
      setProgress(INITIAL_PROGRESS)
      setScanResult(null)
      setSceneGroups(null)
      setSceneProgress(null)
      setModelProgress(null)
      setClipDevice(null)
      setQualityProgress(null)
      setBlurThreshold(DEFAULT_BLUR_THRESHOLD)
      setScannedPhotos([])
      setDupGroups(null)
      setBlurryPhotos(null)
      setFaceProgress(null)
      setFaceBackend(null)
      setFaces([])
      setPeople([])
      setFaceEps(DEFAULT_FACE_EPS)
      setFacesEdited(false)
      setPeopleData(null)
      setBestPhotos(null)
      setScreen('scanning')
    } else if (!scanResult) {
      setProgress(INITIAL_PROGRESS)
      setScreen('scanning')
    }

    const run = (async () => {
      try {
        if (prevTask) await prevTask.catch(() => {})
        if (controller.signal.aborted || generation !== generationRef.current) return

        const outcome = await runPipeline(pickedHandle, {
          resume,
          shouldPause: () => pauseRequestedRef.current,
          signal: controller.signal,
          onScanProgress: setProgress,
          onDayReady: (res) => {
            if (generation !== generationRef.current) return
            setScanResult(res)
            setScreen('grid')
          },
          onSceneProgress: setSceneProgress,
          onModelProgress: setModelProgress,
          onClipDevice: setClipDevice,
          onSceneReady: (res) => {
            if (generation !== generationRef.current) return
            hasScenesRef.current = true
            setSceneGroups(res.sceneGroups)
            setSceneProgress(null)
          },
          onQualityProgress: setQualityProgress,
          onQualityReady: (res) => {
            if (generation !== generationRef.current) return
            hasQualityRef.current = true
            setBlurThreshold(res.blurThreshold)
            setScannedPhotos(res.scannedPhotos)
            syncDerivedViews(res.scannedPhotos)
            setQualityProgress(null)
          },
          onFaceProgress: setFaceProgress,
          onFaceBackend: setFaceBackend,
          onFaceReady: (res) => {
            if (generation !== generationRef.current) return
            hasFacesRef.current = true
            setFaces(res.faces)
            setPeople(res.people)
            setFaceEps(res.faceEps)
            setFacesEdited(res.facesEdited)
            setPeopleData(buildPeopleViewData(res.scannedPhotos, res.faces, res.people))
            setFaceProgress(null)
          },
          onPassError: (errInfo) => {
            if (generation !== generationRef.current) return
            setFailedPass(errInfo)
            setSceneProgress(null)
            setModelProgress(null)
            setQualityProgress(null)
            setFaceProgress(null)
          },
        })

        if (controller.signal.aborted || generation !== generationRef.current) return
        if (outcome?.paused) {
          setIsPausing(false)
          setIsPaused(true)
        }
      } catch (err) {
        if (controller.signal.aborted || generation !== generationRef.current) return
        console.error('Pipeline failed:', err)
        setError(err?.message || 'Failed to scan folder.')
        setScreen('picker')
      }
    })()

    taskPromiseRef.current = run
    await run
  }

  function handlePause() {
    pauseRequestedRef.current = true
    setIsPausing(true)
  }

  async function handleResumeInSession() {
    if (!dirHandle) return
    const granted = await ensureReadWritePermission(dirHandle)
    if (!granted) {
      setFailedPass({
        passName: 'Permission',
        message: 'Folder access permission is required to resume.',
      })
      return
    }
    startPipelineRun(dirHandle, { resume: true })
  }

  function handleBlurThresholdChange(nextThreshold) {
    setBlurThreshold(nextThreshold)
    const updated = applyBlurThreshold(
      scannedPhotos.map((p) => ({ ...p })),
      nextThreshold,
    )
    setScannedPhotos(updated)
    syncDerivedViews(updated)

    clearTimeout(thresholdTimerRef.current)
    thresholdTimerRef.current = setTimeout(() => {
      setMeta('blurThreshold', nextThreshold)
      putPhotos(updated)
    }, 250)
  }

  function handleFaceEpsChange(nextEps) {
    if (facesEdited) return
    setFaceEps(nextEps)
    clearTimeout(faceEpsTimerRef.current)
    faceEpsTimerRef.current = setTimeout(async () => {
      const generation = generationRef.current
      const run = ++clusterRunRef.current
      const clustered = await clusterStoredFaces(nextEps)
      if (!clustered || run !== clusterRunRef.current || generation !== generationRef.current) return
      setFaces(clustered.faces)
      setPeople(clustered.people)
      setFacesEdited(clustered.facesEdited)
      setPeopleData(buildPeopleViewData(scannedPhotos, clustered.faces, clustered.people))
    }, 250)
  }

  async function handleRegroupFaces() {
    const generation = generationRef.current
    await setMeta('facesEdited', false)
    const run = ++clusterRunRef.current
    const clustered = await clusterStoredFaces(faceEps)
    if (!clustered || run !== clusterRunRef.current || generation !== generationRef.current) return
    setFaces(clustered.faces)
    setPeople(clustered.people)
    setFacesEdited(false)
    setPeopleData(buildPeopleViewData(scannedPhotos, clustered.faces, clustered.people))
  }

  async function handleRenamePerson(personId, newName) {
    let changedPerson = null
    const nextPeople = people.map((p) => {
      if (p.personId !== personId) return p
      changedPerson = { ...p, name: newName }
      return changedPerson
    })
    if (!changedPerson) return
    setPeople(nextPeople)
    setFacesEdited(true)
    syncDerivedViews(scannedPhotos, faces, nextPeople)
    await putPeople([changedPerson])
    await setMeta('facesEdited', true)
  }

  async function handleMergePeople(personIds) {
    const selectedSet = new Set(personIds)
    const selectedPeople = people.filter((p) => selectedSet.has(p.personId))
    if (selectedPeople.length < 2) return

    const target = [...selectedPeople].sort((a, b) => b.faceCount - a.faceCount)[0]
    const customNamed = selectedPeople
      .filter((p) => !/^Person \d+$/.test(p.name))
      .sort((a, b) => b.faceCount - a.faceCount)
    const mergedName = customNamed.length > 0 ? customNamed[0].name : target.name
    const absorbedIds = new Set(
      selectedPeople.filter((p) => p.personId !== target.personId).map((p) => p.personId),
    )

    const faceUpdates = []
    const nextFaces = faces.map((f) => {
      if (!absorbedIds.has(f.personId)) return f
      faceUpdates.push({ faceId: f.faceId, personId: target.personId })
      return { ...f, personId: target.personId }
    })

    const targetFaces = nextFaces.filter((f) => f.personId === target.personId)
    let bestFace = targetFaces[0]
    for (const f of targetFaces) {
      if ((f.score ?? 0) > (bestFace?.score ?? -1)) bestFace = f
    }

    const nextPeople = people
      .filter((p) => !absorbedIds.has(p.personId))
      .map((p) =>
        p.personId === target.personId
          ? {
              ...p,
              name: mergedName,
              faceCount: targetFaces.length,
              coverFaceId: bestFace?.faceId || p.coverFaceId,
            }
          : p,
      )

    setFaces(nextFaces)
    setPeople(nextPeople)
    setFacesEdited(true)
    syncDerivedViews(scannedPhotos, nextFaces, nextPeople)

    await updateFaceAssignments(faceUpdates)
    await replacePeople(nextPeople)
    await setMeta('facesEdited', true)
  }

  async function handleNotThisPerson(faceId) {
    let changed = false
    let oldPersonId = null
    const nextFaces = faces.map((f) => {
      if (f.faceId !== faceId) return f
      oldPersonId = f.personId
      changed = true
      return { ...f, personId: null, manual: true }
    })
    if (!changed) return

    const remainingForOld = nextFaces.filter((f) => f.personId === oldPersonId)
    let bestFace = remainingForOld[0]
    for (const f of remainingForOld) {
      if ((f.score ?? 0) > (bestFace?.score ?? -1)) bestFace = f
    }

    const nextPeople = people
      .map((p) => {
        if (p.personId !== oldPersonId) return p
        if (remainingForOld.length === 0) return null
        return {
          ...p,
          faceCount: remainingForOld.length,
          coverFaceId: bestFace?.faceId || p.coverFaceId,
        }
      })
      .filter(Boolean)

    setFaces(nextFaces)
    setPeople(nextPeople)
    setFacesEdited(true)
    syncDerivedViews(scannedPhotos, nextFaces, nextPeople)

    await updateFaceAssignments([{ faceId, personId: null, manual: true }])
    await replacePeople(nextPeople)
    await setMeta('facesEdited', true)
  }

  async function handleToggleDupKeep(photoPath) {
    const target = scannedPhotos.find((p) => p.path === photoPath)
    if (!target || target.dupGroup == null) return
    const groupId = target.dupGroup

    const changed = []
    const updated = scannedPhotos.map((p) => {
      if (p.dupGroup !== groupId) return p
      const nextBest = p.path === photoPath
      if (p.isBestInDup === nextBest) return p
      const next = { ...p, isBestInDup: nextBest }
      changed.push(next)
      return next
    })
    if (!changed.length) return

    setScannedPhotos(updated)
    syncDerivedViews(updated)
    await putPhotos(changed)
  }

  async function handleToggleBlurryKeep(photoPath) {
    let changed = null
    const updated = scannedPhotos.map((p) => {
      if (p.path !== photoPath) return p
      const nextIsBlurry = !p.isBlurry
      changed = {
        ...p,
        isBlurry: nextIsBlurry,
        blurOverride: nextIsBlurry ? 'blurry' : 'keep',
      }
      return changed
    })
    if (!changed) return

    setScannedPhotos(updated)
    syncDerivedViews(updated)
    await putPhotos([changed])
  }

  async function handleStartOver() {
    const generation = ++generationRef.current
    clearTimeout(thresholdTimerRef.current)
    clearTimeout(faceEpsTimerRef.current)
    pauseRequestedRef.current = false
    abortRef.current?.abort()
    abortRef.current = null
    const pendingTask = taskPromiseRef.current
    taskPromiseRef.current = null
    hasScenesRef.current = false
    hasQualityRef.current = false
    hasFacesRef.current = false

    setScreen('picker')
    setResumeInfo(null)
    setDirHandle(null)
    setScanResult(null)
    setSceneGroups(null)
    setSceneProgress(null)
    setModelProgress(null)
    setClipDevice(null)
    setQualityProgress(null)
    setBlurThreshold(DEFAULT_BLUR_THRESHOLD)
    setScannedPhotos([])
    setDupGroups(null)
    setBlurryPhotos(null)
    setFaceProgress(null)
    setFaceBackend(null)
    setFaces([])
    setPeople([])
    setFaceEps(DEFAULT_FACE_EPS)
    setFacesEdited(false)
    setPeopleData(null)
    setBestPhotos(null)
    setIsPaused(false)
    setIsPausing(false)
    setFailedPass(null)
    setFolderName('')
    setProgress(INITIAL_PROGRESS)
    setError(null)

    if (pendingTask) await pendingTask.catch(() => {})
    if (generation !== generationRef.current) return
    await clearAll()
  }

  return (
    <main className={screen === 'grid' || screen === 'review' ? 'app app-wide' : 'app'}>
      {screen === 'picker' && (
        <FolderPicker
          isSupported={isSupported}
          resumeInfo={resumeInfo}
          error={error}
          onFolderPicked={(handle) => startPipelineRun(handle, { resume: false })}
          onResumeScan={(handle) => startPipelineRun(handle, { resume: true })}
          onStartFresh={handleStartOver}
          onError={setError}
        />
      )}
      {screen === 'scanning' && (
        <ProgressBar
          folderName={folderName}
          progress={progress}
          isPaused={isPaused}
          isPausing={isPausing}
          onPause={handlePause}
          onResume={handleResumeInSession}
          onStartOver={handleStartOver}
        />
      )}
      {screen === 'grid' && scanResult && (
        <PhotoGrid
          folderName={scanResult.folderName}
          dirHandle={dirHandle}
          scannedPhotos={scannedPhotos}
          groups={scanResult.groups}
          sceneGroups={sceneGroups}
          peopleData={peopleData}
          dupGroups={dupGroups}
          blurryPhotos={blurryPhotos}
          bestPhotos={bestReady ? bestPhotos : null}
          placeGroups={placeGroups}
          placeNames={placeNames}
          blurThreshold={blurThreshold}
          faceEps={faceEps}
          facesEdited={facesEdited}
          counts={scanResult.counts}
          sceneProgress={sceneProgress}
          modelProgress={modelProgress}
          qualityProgress={qualityProgress}
          faceProgress={faceProgress}
          clipDevice={clipDevice}
          faceBackend={faceBackend}
          isPaused={isPaused}
          isPausing={isPausing}
          canResume={Boolean(dirHandle)}
          failedPass={failedPass}
          onBlurThresholdChange={handleBlurThresholdChange}
          onFaceEpsChange={handleFaceEpsChange}
          onRegroupFaces={handleRegroupFaces}
          onRenamePerson={handleRenamePerson}
          onMergePeople={handleMergePeople}
          onNotThisPerson={handleNotThisPerson}
          onToggleDupKeep={handleToggleDupKeep}
          onToggleBlurryKeep={handleToggleBlurryKeep}
          onPlaceNames={setPlaceNames}
          onPause={handlePause}
          onResume={handleResumeInSession}
          onRetryPass={handleResumeInSession}
          onOpenReview={() => setScreen('review')}
          onStartOver={handleStartOver}
        />
      )}
      {screen === 'review' && scanResult && (
        <ReviewScreen
          folderName={scanResult.folderName}
          dirHandle={dirHandle}
          dayGroups={scanResult.groups}
          sceneGroups={sceneGroups}
          peopleData={peopleData}
          dupGroups={dupGroups}
          blurryPhotos={blurryPhotos}
          bestPhotos={bestReady ? bestPhotos : null}
          placeGroups={placeGroups}
          counts={scanResult.counts}
          blurThreshold={blurThreshold}
          faceEps={faceEps}
          clipDevice={clipDevice}
          faceBackend={faceBackend}
          faces={faces}
          people={people}
          scannedPhotos={scannedPhotos}
          onBack={() => setScreen('grid')}
          onStartOver={handleStartOver}
        />
      )}
    </main>
  )
}
