// Screens and app state for TripSort.
import { useRef, useState } from 'react'
import './App.css'
import FolderPicker from './components/FolderPicker.jsx'
import PhotoGrid from './components/PhotoGrid.jsx'
import ProgressBar from './components/ProgressBar.jsx'
import { clearAll, putPhotos, setMeta } from './lib/db.js'
import {
  DEFAULT_BLUR_THRESHOLD,
  applyBlurThreshold,
  buildBlurryPhotos,
  buildDupGroups,
  runQualityPass,
} from './lib/qualityPass.js'
import { scanFolder } from './lib/scan.js'
import { runScenePass } from './lib/scenePass.js'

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
  const [error, setError] = useState(null)

  const abortRef = useRef(null)
  const taskPromiseRef = useRef(null)
  const generationRef = useRef(0)
  const thresholdTimerRef = useRef(null)

  async function handleFolderPicked(dirHandle) {
    const generation = ++generationRef.current
    abortRef.current?.abort()
    const prevTask = taskPromiseRef.current
    const controller = new AbortController()
    abortRef.current = controller

    setError(null)
    setSceneError(null)
    setFolderName(dirHandle.name)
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
    setScreen('scanning')

    const run = (async () => {
      try {
        if (prevTask) await prevTask.catch(() => {})
        if (controller.signal.aborted || generation !== generationRef.current) return

        const result = await scanFolder(dirHandle, {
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
            setSceneGroups(sceneResult.sceneGroups)
            setSceneProgress(null)
          } catch (err) {
            if (controller.signal.aborted || generation !== generationRef.current) return
            console.error('Scene pass failed:', err)
            setSceneError(err?.message || 'Scene tagging failed.')
            setSceneProgress(null)
            setModelProgress(null)
          }

          try {
            const qualityResult = await runQualityPass(dirHandle, {
              onProgress: setQualityProgress,
              signal: controller.signal,
            })
            if (!qualityResult || controller.signal.aborted || generation !== generationRef.current) {
              return
            }
            setBlurThreshold(qualityResult.blurThreshold)
            setScannedPhotos(qualityResult.scannedPhotos)
            setDupGroups(qualityResult.dupGroups)
            setBlurryPhotos(qualityResult.blurryPhotos)
            setQualityProgress(null)
          } catch (err) {
            if (controller.signal.aborted || generation !== generationRef.current) return
            console.error('Quality pass failed:', err)
            setSceneError((prev) => prev || err?.message || 'Blur and duplicate check failed.')
            setQualityProgress(null)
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
    const updated = applyBlurThreshold([...scannedPhotos], nextThreshold)
    setScannedPhotos(updated)
    setBlurryPhotos(buildBlurryPhotos(updated))

    clearTimeout(thresholdTimerRef.current)
    thresholdTimerRef.current = setTimeout(() => {
      setMeta('blurThreshold', nextThreshold)
      putPhotos(updated)
    }, 250)
  }

  async function handleToggleDupKeep(photoPath) {
    let target = null
    const updated = scannedPhotos.map((p) => {
      if (p.path !== photoPath) return p
      target = { ...p, isBestInDup: !p.isBestInDup }
      return target
    })
    if (!target) return
    setScannedPhotos(updated)
    setDupGroups(buildDupGroups(updated))
    await putPhotos([target])
  }

  async function handleToggleBlurryKeep(photoPath) {
    let target = null
    const updated = scannedPhotos.map((p) => {
      if (p.path !== photoPath) return p
      target = { ...p, isBlurry: !p.isBlurry }
      return target
    })
    if (!target) return
    setScannedPhotos(updated)
    setBlurryPhotos((prev) =>
      prev ? prev.map((p) => (p.path === photoPath ? target : p)) : buildBlurryPhotos(updated),
    )
    await putPhotos([target])
  }

  async function handleStartOver() {
    const generation = ++generationRef.current
    clearTimeout(thresholdTimerRef.current)
    abortRef.current?.abort()
    abortRef.current = null
    const pendingTask = taskPromiseRef.current
    taskPromiseRef.current = null

    setScreen('picker')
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
    setSceneError(null)
    setFolderName('')
    setProgress(INITIAL_PROGRESS)
    setError(null)

    if (pendingTask) await pendingTask.catch(() => {})
    if (generation !== generationRef.current) return
    await clearAll()
  }

  return (
    <main className={screen === 'grid' ? 'app app-wide' : 'app'}>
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
          dupGroups={dupGroups}
          blurryPhotos={blurryPhotos}
          blurThreshold={blurThreshold}
          counts={scanResult.counts}
          sceneProgress={sceneProgress}
          modelProgress={modelProgress}
          qualityProgress={qualityProgress}
          clipDevice={clipDevice}
          sceneError={sceneError}
          onBlurThresholdChange={handleBlurThresholdChange}
          onToggleDupKeep={handleToggleDupKeep}
          onToggleBlurryKeep={handleToggleBlurryKeep}
          onStartOver={handleStartOver}
        />
      )}
    </main>
  )
}
