// Screens and app state for TripSort.
import { useRef, useState } from 'react'
import './App.css'
import FolderPicker from './components/FolderPicker.jsx'
import PhotoGrid from './components/PhotoGrid.jsx'
import ProgressBar from './components/ProgressBar.jsx'
import { clearAll } from './lib/db.js'
import { scanFolder } from './lib/scan.js'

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
  const [error, setError] = useState(null)
  const abortRef = useRef(null)
  const scanPromiseRef = useRef(null)
  const generationRef = useRef(0)

  async function handleFolderPicked(dirHandle) {
    const generation = ++generationRef.current
    abortRef.current?.abort()
    const prevScan = scanPromiseRef.current
    const controller = new AbortController()
    abortRef.current = controller

    setError(null)
    setFolderName(dirHandle.name)
    setProgress(INITIAL_PROGRESS)
    setScanResult(null)
    setScreen('scanning')

    const run = (async () => {
      try {
        if (prevScan) await prevScan.catch(() => {})
        if (controller.signal.aborted || generation !== generationRef.current) return
        const result = await scanFolder(dirHandle, {
          onProgress: setProgress,
          signal: controller.signal,
        })
        if (!result || controller.signal.aborted || generation !== generationRef.current) return
        setScanResult(result)
        setScreen('grid')
      } catch (err) {
        if (controller.signal.aborted || generation !== generationRef.current) return
        console.error('Scan failed:', err)
        setError(err?.message || 'Failed to scan folder.')
        setScreen('picker')
      }
    })()

    scanPromiseRef.current = run
    await run
  }

  async function handleStartOver() {
    const generation = ++generationRef.current
    abortRef.current?.abort()
    abortRef.current = null
    const pendingScan = scanPromiseRef.current
    scanPromiseRef.current = null

    setScreen('picker')
    setScanResult(null)
    setFolderName('')
    setProgress(INITIAL_PROGRESS)
    setError(null)

    if (pendingScan) await pendingScan.catch(() => {})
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
          counts={scanResult.counts}
          onStartOver={handleStartOver}
        />
      )}
    </main>
  )
}
