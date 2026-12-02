// Landing screen with Chrome/Edge check and the folder picker button.
import { pickFolder } from '../lib/fs.js'

export default function FolderPicker({ isSupported, error, onFolderPicked, onError }) {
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

  return (
    <section className="picker-screen">
      <h1>TripSort</h1>
      <p className="tagline">
        Sort thousands of trip photos into folders. Your photos never leave your laptop.
      </p>
      {isSupported ? (
        <button type="button" onClick={handleClick}>
          Choose folder
        </button>
      ) : (
        <p className="warning">Please open TripSort in Chrome or Edge on a laptop.</p>
      )}
      {error && <p className="warning error-banner">{error}</p>}
    </section>
  )
}
