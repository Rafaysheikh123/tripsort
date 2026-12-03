// Screens and app state for TripSort.
import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import ConnectGemini from './components/ConnectGemini.jsx'
import FolderPicker from './components/FolderPicker.jsx'
import GeminiJobScreen from './components/GeminiJobScreen.jsx'
import ModeBadge from './components/ModeBadge.jsx'
import ModeScreen from './components/ModeScreen.jsx'
import PhotoGrid from './components/PhotoGrid.jsx'
import ProgressBar from './components/ProgressBar.jsx'
import ReviewScreen from './components/ReviewScreen.jsx'
import SendConfirm from './components/SendConfirm.jsx'
import useGemini from './components/useGemini.js'
import { pickBestPhotos } from './lib/best.js'
import { DEFAULT_FACE_EPS } from './lib/cluster.js'
import { buildDayGroups } from './lib/days.js'
import {
  clearAll,
  putPeople,
  patchPhotos,
  putPhotos,
  replacePeople,
  setMeta,
  updateFaceAssignments,
} from './lib/db.js'
import { buildPeopleViewData, clusterStoredFaces } from './lib/facePass.js'
import { ensureReadWritePermission } from './lib/fs.js'
import { loadSavedState, runPipeline } from './lib/pipeline.js'
import { GEMINI_PHOTO_FIELDS, addPlaceGuesses, planGemini } from './lib/geminiPass.js'
import { UNKNOWN_PLACE, buildPlaceGroups, cellKey, loadPlaceNames } from './lib/places.js'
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
  const [pendingHandle, setPendingHandle] = useState(null)
  const [pickedMode, setPickedMode] = useState('gpu')
  const [geminiDue, setGeminiDue] = useState(0)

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
  // Latest values for the Gemini runner, which works outside React's render.
  const photosRef = useRef([])
  const dayGroupsRef = useRef([])
  const blurThresholdRef = useRef(DEFAULT_BLUR_THRESHOLD)
  const placeNamesRef = useRef({})
  useEffect(() => {
    photosRef.current = scannedPhotos
    dayGroupsRef.current = scanResult?.groups || []
    blurThresholdRef.current = blurThreshold
    placeNamesRef.current = placeNames
  }, [scannedPhotos, scanResult, blurThreshold, placeNames])

  // Gemini answers land photo by photo: save them and rebuild the folders.
  function applyPhotoChanges(changed) {
    const byPath = new Map(changed.map((p) => [p.path, p]))
    const updated = photosRef.current.map((p) => byPath.get(p.path) || p)
    photosRef.current = updated
    setScannedPhotos(updated)
    syncDerivedViews(updated)
    patchPhotos(changed, GEMINI_PHOTO_FIELDS)
  }

  const gemini = useGemini({
    getPhotos: () => photosRef.current,
    getDayGroups: () => dayGroupsRef.current,
    getBlurThreshold: () => blurThresholdRef.current,
    placeName: (photo) => placeNamesRef.current[cellKey(photo.gps)] || null,
    applyPhotoChanges,
  })
  const geminiOn = gemini.mode !== 'gpu'

  // After the laptop passes finish (or a mode switch), plan the Gemini work and ask first.
  useEffect(() => {
    if (geminiDue) gemini.prepare()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geminiDue])

  // A long Gemini job opens the Gemini analysis screen.
  const runIsLong = gemini.run?.long && gemini.run?.status === 'running'
  const [jobShownFor, setJobShownFor] = useState(null)
  if (runIsLong && gemini.run.startedAt !== jobShownFor) {
    setJobShownFor(gemini.run.startedAt)
    if (screen === 'grid' || screen === 'scanning') setScreen('gemini')
  }

  // By Place groups follow the photos (blur, duplicates) and any looked-up place names.
  const placeAnswers = gemini.answers.place
  const placeAnswerCount = placeAnswers.size
  const placeGroups = useMemo(
    () => {
      const groups = buildPlaceGroups(scannedPhotos, placeNames)
      return geminiOn ? addPlaceGuesses(groups, placeAnswers, UNKNOWN_PLACE) : groups
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scannedPhotos, placeNames, geminiOn, placeAnswerCount],
  )

  // Best 20: Gemini's rerank of the laptop's top 60 when it exists, otherwise the laptop's pick.
  const geminiBest = gemini.answers.trip.get('best')
  const shownBest = useMemo(() => {
    if (!geminiOn || !geminiBest || !bestPhotos) return bestPhotos
    const byPath = new Map(scannedPhotos.filter((p) => p.status === 'scanned' && !p.isBlurry && (p.dupGroup == null || p.isBestInDup)).map((p) => [p.path, p]))
    const picks = geminiBest.paths.map((path) => byPath.get(path)).filter(Boolean)
    return picks.length ? picks.sort((a, b) => a.takenAt - b.takenAt) : bestPhotos
  }, [geminiOn, geminiBest, bestPhotos, scannedPhotos])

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
      gemini.loadSaved().catch(() => {})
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

    let passFailed = false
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
            setScannedPhotos(res.scannedPhotos)
            syncDerivedViews(res.scannedPhotos)
            setPeopleData(buildPeopleViewData(res.scannedPhotos, res.faces, res.people))
            setFaceProgress(null)
          },
          onPassError: (errInfo) => {
            if (generation !== generationRef.current) return
            passFailed = true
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
        } else if (!passFailed) {
          // Every step is done: the Scanning screen hands over to the folder dashboard,
          // and in a Gemini mode the Gemini work is planned (and confirmed) next.
          setScreen((s) => (s === 'scanning' ? 'grid' : s))
          setGeminiDue((n) => n + 1)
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
    gemini.stop()
    gemini.clearRun()
    setPendingHandle(null)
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

  // Starts a fresh scan with the mode chosen on the Choose AI mode screen.
  function startWithMode(handle, mode, chosenTasks) {
    gemini.persistMode(mode, chosenTasks || gemini.tasks)
    setPendingHandle(null)
    startPipelineRun(handle, { resume: false })
  }

  // Counts for the Connect Gemini dialog: exact after a scan, rough before one.
  function connectCounts() {
    const photos = scannedPhotos
    if (!photos.length) {
      return {
        story: '20 photos + 3 per day',
        scenes: 'only unsure ones',
        places: '1 per day and scene',
        chips: 'uses Best 20',
        captionAll: 'every photo',
      }
    }
    const countFor = (taskSet) =>
      planGemini({ mode: gemini.connect?.mode || 'hybrid', tasks: taskSet, photos, dayGroups: scanResult?.groups || [], blurThreshold, answers: gemini.answers })
        .reduce((n, step) => n + step.photos.length + (step.pool ? 60 : 0), 0)
    const only = (id) => ({ story: false, scenes: false, places: false, chips: false, captionAll: false, [id]: true })
    const fmt = (n) => (n === 0 ? 'nothing left' : `about ${n.toLocaleString()} photos`)
    return {
      story: fmt(countFor(only('story'))),
      scenes: fmt(countFor(only('scenes'))),
      places: fmt(countFor(only('places'))),
      chips: 'uses Best 20',
      captionAll: fmt(countFor(only('captionAll'))),
      total: (taskSet) => countFor(taskSet),
    }
  }

  const modeBadge = (
    <ModeBadge
      key={gemini.keyVersion}
      mode={gemini.mode}
      onModeChange={gemini.setMode}
      onConnect={() => gemini.openConnect('run')}
      onRemoveKey={gemini.removeKey}
    />
  )

  const geminiProps = {
    mode: gemini.mode,
    answers: gemini.answers,
    run: gemini.run,
    modeBadge,
    onConnectGemini: () => gemini.openConnect('run'),
    onImprove: (paths) => gemini.prepare({ only: new Set(paths) }),
    onResumeGemini: () => gemini.prepare(),
    onStopGemini: gemini.stop,
    onShowGemini: () => setScreen('gemini'),
    onDismissGemini: gemini.clearRun,
    onRewriteStory: gemini.rewriteStory,
  }

  return (
    <>
      {screen === 'picker' && (
        <FolderPicker
          isSupported={isSupported}
          resumeInfo={resumeInfo}
          error={error}
          onFolderPicked={(handle) => {
            setPendingHandle(handle)
            setPickedMode('gpu')
            setScreen('mode')
          }}
          onResumeScan={(handle) => startPipelineRun(handle, { resume: true })}
          onStartFresh={handleStartOver}
          onError={setError}
        />
      )}
      {screen === 'mode' && pendingHandle && (
        <ModeScreen
          folderName={pendingHandle.name}
          mode={pickedMode}
          onModeChange={setPickedMode}
          onBack={() => {
            setPendingHandle(null)
            setScreen('picker')
          }}
          onNext={() => {
            if (pickedMode === 'gpu') startWithMode(pendingHandle, 'gpu')
            else gemini.openConnect('scan', pickedMode)
          }}
        />
      )}
      {screen === 'scanning' && (
        <ProgressBar
          folderName={folderName}
          progress={progress}
          scanResult={scanResult}
          sceneGroups={sceneGroups}
          dupGroups={dupGroups}
          peopleData={peopleData}
          sceneProgress={sceneProgress}
          modelProgress={modelProgress}
          qualityProgress={qualityProgress}
          faceProgress={faceProgress}
          clipDevice={clipDevice}
          faceBackend={faceBackend}
          isPaused={isPaused}
          isPausing={isPausing}
          failedPass={failedPass}
          modeBadge={modeBadge}
          onPause={handlePause}
          onResume={handleResumeInSession}
          onRetry={handleResumeInSession}
          onStartOver={handleStartOver}
          onViewSorted={() => setScreen('grid')}
        />
      )}
      {screen === 'gemini' && gemini.run && (
        <GeminiJobScreen
          run={gemini.run}
          modeBadge={modeBadge}
          onStop={gemini.stop}
          onSwitchHybrid={gemini.mode === 'api' || gemini.tasks.captionAll ? () => {
            gemini.stop()
            gemini.persistMode('hybrid', { ...gemini.tasks, captionAll: false })
            setGeminiDue((n) => n + 1)
          } : null}
          onKeepUsing={() => setScreen(scanResult ? 'grid' : 'picker')}
          onTryNow={gemini.tryNow}
          onFinishOnLaptop={gemini.finishOnLaptop}
          onResume={() => gemini.prepare()}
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
          bestPhotos={bestReady ? shownBest : null}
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
          gemini={geminiProps}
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
          onShowProgress={() => setScreen('scanning')}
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
          bestPhotos={bestReady ? shownBest : null}
          placeGroups={placeGroups}
          counts={scanResult.counts}
          blurThreshold={blurThreshold}
          faceEps={faceEps}
          clipDevice={clipDevice}
          faceBackend={faceBackend}
          faces={faces}
          people={people}
          scannedPhotos={scannedPhotos}
          modeBadge={modeBadge}
          onBack={() => setScreen('grid')}
          onStartOver={handleStartOver}
        />
      )}

      {gemini.connect && (
        <ConnectGemini
          mode={gemini.connect.mode}
          tasks={gemini.tasks}
          counts={connectCounts()}
          connectLabel={gemini.connect.reason === 'scan' ? 'Connect and start scanning' : 'Connect'}
          onClose={gemini.closeConnect}
          onSkip={() => {
            const reason = gemini.connect.reason
            gemini.closeConnect()
            if (reason === 'scan' && pendingHandle) startWithMode(pendingHandle, 'gpu')
          }}
          onConnect={(chosen) => {
            const reason = gemini.connect.reason
            const mode = gemini.connected(chosen)
            if (reason === 'scan' && pendingHandle) startWithMode(pendingHandle, mode, chosen)
          }}
        />
      )}
      {gemini.confirm && (
        <SendConfirm
          count={gemini.confirm.count}
          textOnly={gemini.confirm.textOnly}
          long={gemini.confirm.long}
          onCancel={gemini.cancelConfirm}
          onSend={() => gemini.start(gemini.confirm.steps, { long: gemini.confirm.long })}
          onOnlyUnsure={
            gemini.mode === 'api' || gemini.tasks.captionAll
              ? () => {
                  gemini.cancelConfirm()
                  gemini.persistMode('hybrid', { ...gemini.tasks, captionAll: false })
                  setGeminiDue((n) => n + 1)
                }
              : null
          }
        />
      )}
    </>
  )
}
