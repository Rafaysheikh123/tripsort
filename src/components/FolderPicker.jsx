// Landing screen with Chrome/Edge check, resume prompt, and folder picker button.
import { ensureReadWritePermission, pickFolder } from '../lib/fs.js'

export default function FolderPicker({
  isSupported,
  resumeInfo,
  error,
  onFolderPicked,
  onResumeScan,
  onStartFresh,
  onError,
}) {
  async function handleClick() {
    onError(null)
    try {
      // Must be called directly inside the click handler with no prior await.
      const dirHandle = await pickFolder()
      onFolderPicked(dirHandle)
    } catch (err) {
      if (err?.name !== 'AbortError') {
        onError(err?.message || 'Could not open the selected folder.')
      }
    }
  }

  async function handleResumeClick() {
    onError(null)
    try {
      const granted = await ensureReadWritePermission(resumeInfo.dirHandle)
      if (!granted) {
        onError('Folder access permission is needed to resume the scan.')
        return
      }
      onResumeScan(resumeInfo.dirHandle)
    } catch (err) {
      onError(err?.message || 'Could not resume scan for that folder.')
    }
  }

  return (
    <section className="picker-screen">
      <h1>TripSort</h1>
      <p className="tagline">
        Sort thousands of trip photos into folders. Your photos never leave your laptop.
      </p>
      {!isSupported ? (
        <p className="warning">Please open TripSort in Chrome or Edge on a laptop.</p>
      ) : resumeInfo ? (
        <div className="resume-box">
          <p className="resume-title">
            Resume scan of <strong>{resumeInfo.folderName}</strong> (
            {resumeInfo.done.toLocaleString()} / {resumeInfo.total.toLocaleString()} done)
          </p>
          <div className="resume-actions">
            <button type="button" onClick={handleResumeClick}>
              Resume scan
            </button>
            <button type="button" className="secondary-btn" onClick={onStartFresh}>
              Start fresh
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={handleClick}>
          Choose folder
        </button>
      )}
      {error && <p className="warning error-banner">{error}</p>}
    </section>
  )
}
