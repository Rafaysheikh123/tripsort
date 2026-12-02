// Screens and app state for TripSort.
import { useEffect, useRef, useState } from 'react'
import './App.css'
import FolderPicker from './components/FolderPicker.jsx'
import PhotoGrid from './components/PhotoGrid.jsx'
import ProgressBar from './components/ProgressBar.jsx'
import ReviewScreen from './components/ReviewScreen.jsx'
import { DEFAULT_FACE_EPS } from './lib/cluster.js'
import { buildDayGroups } from './lib/days.js'
import {
  clearAll,
  getAllFaces,
  getAllPeople,
  getAllPhotos,
  getMeta,
  putFaces,
  putPeople,
  putPhotos,
  replacePeople,
  setMeta,
} from './lib/db.js'
import { buildPeopleViewData, clusterStoredFaces, runFacePass } from './lib/facePass.js'
import {
  DEFAULT_BLUR_THRESHOLD,
  applyBlurThreshold,
  buildBlurryPhotos,
  buildDupGroups,
  runQualityPass,
} from './lib/qualityPass.js'
import { scanFolder } from './lib/scan.js'
import { buildSceneGroups, runScenePass } from './lib/scenePass.js'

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
  const [folderName, setFolderName] = useState('')
  const [progress, setProgress] = useState(INITIAL_PROGRESS)
  const [scanResult, setScanResult] = useState(null)
  const [sceneGroups, setSceneGroups] = useState(null)
  const [sceneProgress, setSceneProgress] = useState(null)
  const [modelProgress, setModelProgress] = useState(null)
  const [clipDevice, setClipDevice] = useState(null)
  const [sceneError, setSceneError] = useState(null)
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
  const [error, setError] = useState(null)

  const abortRef = useRef(null)
  const taskPromiseRef = useRef(null)
  const generationRef = useRef(0)
  const thresholdTimerRef = useRef(null)
  const faceEpsTimerRef = useRef(null)
  const clusterRunRef = useRef(0)
  const hasScenesRef = useRef(false)
  const hasQualityRef = useRef(false)
  const hasFacesRef = useRef(false)

  function syncDerivedViews(
    photos,
    nextFaces = faces,
    nextPeople = people,
  ) {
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

  // Restore saved session on page reload so renames, merges, and toggles survive reloads.
  useEffect(() => {
    let cancelled = false
    async function restoreFromDB() {
      const [
        allPhotos,
        savedFaces,
        savedPeople,
        savedFolderName,
        savedDirHandle,
        savedPhase,
        savedBlurThreshold,
        savedFaceEps,
        savedFacesEdited,
      ] = await Promise.all([
        getAllPhotos(),
        getAllFaces(),
        getAllPeople(),
        getMeta('folderName'),
        getMeta('dirHandle'),
        getMeta('phaseDone'),
        getMeta('blurThreshold'),
        getMeta('faceEps'),
        getMeta('facesEdited'),
      ])
      if (cancelled || !allPhotos.length || !savedPhase) return

      const scanned = allPhotos.filter((p) => p.status === 'scanned')
      const counts = {
        photos: scanned.length,
        heic: allPhotos.filter((p) => p.kind === 'heic').length,
        videos: allPhotos.filter((p) => p.kind === 'video').length,
        errors: allPhotos.filter((p) => p.status === 'error').length,
      }

      hasScenesRef.current = savedPhase >= 2
      hasQualityRef.current = savedPhase >= 3
      hasFacesRef.current = savedPhase >= 4

      setDirHandle(savedDirHandle || null)
      setFolderName(savedFolderName || 'Restored folder')
      setScannedPhotos(scanned)
      setScanResult({
        folderName: savedFolderName || 'Restored folder',
        groups: buildDayGroups(scanned),
        counts,
      })

      if (savedPhase >= 2) {
        setSceneGroups(buildSceneGroups(scanned))
      }
      if (savedPhase >= 3) {
        if (typeof savedBlurThreshold === 'number') setBlurThreshold(savedBlurThreshold)
        setDupGroups(buildDupGroups(scanned))
        setBlurryPhotos(buildBlurryPhotos(scanned))
      }
      if (savedPhase >= 4) {
        const eps = typeof savedFaceEps === 'number' ? savedFaceEps : DEFAULT_FACE_EPS
        setFaceEps(eps)
        setFacesEdited(Boolean(savedFacesEdited))
        setFaces(savedFaces)
        setPeople(savedPeople)
        setPeopleData(buildPeopleViewData(scanned, savedFaces, savedPeople))
      }
      setScreen('grid')
    }
    restoreFromDB()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleFolderPicked(pickedHandle) {
    const generation = ++generationRef.current
    abortRef.current?.abort()
    const prevTask = taskPromiseRef.current
    const controller = new AbortController()
    abortRef.current = controller

    hasScenesRef.current = false
    hasQualityRef.current = false
    hasFacesRef.current = false
    setError(null)
    setSceneError(null)
    setDirHandle(pickedHandle)
    setFolderName(pickedHandle.name)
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
    setScreen('scanning')

    const run = (async () => {
      try {
        if (prevTask) await prevTask.catch(() => {})
        if (controller.signal.aborted || generation !== generationRef.current) return

        const result = await scanFolder(pickedHandle, {
          onProgress: setProgress,
          signal: controller.signal,
        })
        if (!result || controller.signal.aborted || generation !== generationRef.current) return

        setScanResult(result)
        setScreen('grid')

        if (result.counts.photos > 0) {
          try {
            const sceneResult = await runScenePass({
              onProgress: setSceneProgress,
              onModelProgress: setModelProgress,
              onDevice: setClipDevice,
              signal: controller.signal,
            })
            if (!sceneResult || controller.signal.aborted || generation !== generationRef.current) {
              return
            }
            hasScenesRef.current = true
            setSceneGroups(sceneResult.sceneGroups)
            setSceneProgress(null)
          } catch (err) {
            if (controller.signal.aborted || generation !== generationRef.current) return
            console.error('Scene pass failed:', err)
            setSceneError(err?.message || 'Scene tagging failed.')
            setSceneProgress(null)
            setModelProgress(null)
          }

          let latestScanned = []
          try {
            const qualityResult = await runQualityPass(pickedHandle, {
              onProgress: setQualityProgress,
              signal: controller.signal,
            })
            if (!qualityResult || controller.signal.aborted || generation !== generationRef.current) {
              return
            }
            hasQualityRef.current = true
            latestScanned = qualityResult.scannedPhotos
            setBlurThreshold(qualityResult.blurThreshold)
            setScannedPhotos(latestScanned)
            syncDerivedViews(latestScanned)
            setQualityProgress(null)
          } catch (err) {
            if (controller.signal.aborted || generation !== generationRef.current) return
            console.error('Quality pass failed:', err)
            setSceneError((prev) => prev || err?.message || 'Blur and duplicate check failed.')
            setQualityProgress(null)
          }

          try {
            const faceResult = await runFacePass(pickedHandle, {
              onProgress: setFaceProgress,
              onBackend: setFaceBackend,
              signal: controller.signal,
            })
            if (!faceResult || controller.signal.aborted || generation !== generationRef.current) {
              return
            }
            hasFacesRef.current = true
            setFaces(faceResult.faces)
            setPeople(faceResult.people)
            setFaceEps(faceResult.faceEps)
            setFacesEdited(faceResult.facesEdited)
            setPeopleData(buildPeopleViewData(latestScanned, faceResult.faces, faceResult.people))
            setFaceProgress(null)
          } catch (err) {
            if (controller.signal.aborted || generation !== generationRef.current) return
            console.error('Face pass failed:', err)
            setSceneError((prev) => prev || err?.message || 'Face detection failed.')
            setFaceProgress(null)
          }
        }
      } catch (err) {
        if (controller.signal.aborted || generation !== generationRef.current) return
        console.error('Scan failed:', err)
        setError(err?.message || 'Failed to scan folder.')
        setScreen('picker')
      }
    })()

    taskPromiseRef.current = run
    await run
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

    const changedFaces = []
    const nextFaces = faces.map((f) => {
      if (!absorbedIds.has(f.personId)) return f
      const updated = { ...f, personId: target.personId }
      changedFaces.push(updated)
      return updated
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

    await putFaces(changedFaces)
    await replacePeople(nextPeople)
    await setMeta('facesEdited', true)
  }

  async function handleNotThisPerson(faceId) {
    let changedFace = null
    let oldPersonId = null
    const nextFaces = faces.map((f) => {
      if (f.faceId !== faceId) return f
      oldPersonId = f.personId
      changedFace = { ...f, personId: null, manual: true }
      return changedFace
    })
    if (!changedFace) return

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

    await putFaces([changedFace])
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
    abortRef.current?.abort()
    abortRef.current = null
    const pendingTask = taskPromiseRef.current
    taskPromiseRef.current = null
    hasScenesRef.current = false
    hasQualityRef.current = false
    hasFacesRef.current = false

    setScreen('picker')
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
    setSceneError(null)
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
          error={error}
          onFolderPicked={handleFolderPicked}
          onError={setError}
        />
      )}
      {screen === 'scanning' && (
        <ProgressBar
          folderName={folderName}
          progress={progress}
          onStartOver={handleStartOver}
        />
      )}
      {screen === 'grid' && scanResult && (
        <PhotoGrid
          folderName={scanResult.folderName}
          groups={scanResult.groups}
          sceneGroups={sceneGroups}
          peopleData={peopleData}
          dupGroups={dupGroups}
          blurryPhotos={blurryPhotos}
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
          sceneError={sceneError}
          onBlurThresholdChange={handleBlurThresholdChange}
          onFaceEpsChange={handleFaceEpsChange}
          onRegroupFaces={handleRegroupFaces}
          onRenamePerson={handleRenamePerson}
          onMergePeople={handleMergePeople}
          onNotThisPerson={handleNotThisPerson}
          onToggleDupKeep={handleToggleDupKeep}
          onToggleBlurryKeep={handleToggleBlurryKeep}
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
