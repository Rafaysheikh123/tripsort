// Screens and app state for TripSort.
import './App.css'

// TripSort needs the File System Access API, which only Chrome and Edge have.
const isSupported = typeof window.showDirectoryPicker === 'function'

export default function App() {
  return (
    <main className="app">
      <h1>TripSort</h1>
      <p className="tagline">
        Sort thousands of trip photos into folders. Your photos never leave your laptop.
      </p>
      {isSupported ? (
        <button disabled>Choose folder</button>
      ) : (
        <p className="warning">Please open TripSort in Chrome or Edge on a laptop.</p>
      )}
    </main>
  )
}
