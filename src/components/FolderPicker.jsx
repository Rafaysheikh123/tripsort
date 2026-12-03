// Home screen: hero, folder picker (or resume prompt), Chrome/Edge check and the "how it works" steps.
import { ensureReadWritePermission, pickFolder } from '../lib/fs.js'
import { Icon, Logo, ThemeToggle } from './ui.jsx'

// The preview card is an illustration of the result, drawn with colour blocks (no real photos yet).
const PREVIEW_FOLDERS = [
  { name: 'Day 1', count: '1,204', colours: ['#2E6A8E', '#D9A35B', '#3F7F6A', '#8B5E4A'] },
  { name: 'Beach', count: '2,318', colours: ['#3B83B0', '#E2C08D', '#2F6E95', '#C9A877'] },
  { name: 'Person 1', count: '388', colours: ['#A0715B', '#6B4F43', '#B98A6E', '#7C5A4B'] },
  { name: 'Food', count: '946', colours: ['#C46A3C', '#8E4B2F', '#D98A4E', '#A75836'] },
  { name: 'Duplicates', count: '1,102', colours: ['#3A5A70', '#3A5A70', '#3A5A70', '#3A5A70'], dup: true },
  { name: 'Blurry', count: '341', colours: ['#55585E', '#4A4D52', '#5F6267', '#43464B'], blur: true },
]

// Each flying print: start offset, rotation, colour, and which folder mosaic it lands in.
const FLYING_PRINTS = [
  { sx: -360, sy: 40, r: -18, colour: '#2E6A8E', left: '12%', row: 0 },
  { sx: -520, sy: 120, r: 14, colour: '#E2C08D', left: '45%', row: 0 },
  { sx: -640, sy: -20, r: -8, colour: '#A0715B', left: '79%', row: 0 },
  { sx: -300, sy: -120, r: 20, colour: '#C46A3C', left: '12%', row: 1 },
  { sx: -480, sy: -60, r: -12, colour: '#3A5A70', left: '45%', row: 1 },
  { sx: -600, sy: 60, r: 16, colour: '#55585E', left: '79%', row: 1 },
  { sx: -420, sy: 200, r: 22, colour: '#3B83B0', left: '45%', row: 0 },
  { sx: -380, sy: 10, r: -20, colour: '#D98A4E', left: '12%', row: 1 },
]

const STEPS = [
  ['Choose a folder', 'Pick the trip folder. Nothing leaves your laptop.'],
  ['AI scans every photo', 'Scenes, faces, duplicates and blur, on your own graphics card.'],
  ['Review, then create folders', 'Name people once, click Create, and sorted folders appear.'],
]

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
    <main className="page home">
      <nav className="home-nav">
        <Logo />
        <div className="home-links">
          <a href="#how">How it works</a>
          <a href="#privacy">Privacy</a>
          <a href="https://github.com/Rafaysheikh123/tripsort" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <ThemeToggle />
        </div>
      </nav>

      <div className="hero">
        <div className="hero-copy">
          <div className="pill">
            <span className="pill-dot" aria-hidden="true" />
            Free · AI runs in your browser
          </div>
          <h1 className="hero-title">Your 16,000-photo trip dump, sorted in minutes.</h1>
          <p className="hero-lede">
            TripSort groups photos by day, scene and person, and pulls out duplicates and blurry shots.
            The AI runs on your laptop&apos;s graphics card, so not a single photo is uploaded.
          </p>

          {!isSupported ? (
            <p className="banner banner-warn">Please open TripSort in Chrome or Edge on a laptop.</p>
          ) : resumeInfo ? (
            <div className="resume-card">
              <p className="resume-title">
                Resume scan of <strong>{resumeInfo.folderName}</strong> (
                {resumeInfo.done.toLocaleString()} / {resumeInfo.total.toLocaleString()} done)
              </p>
              <div className="btn-row">
                <button type="button" className="btn btn-primary btn-lg" onClick={handleResumeClick}>
                  Resume scan
                </button>
                <button type="button" className="btn btn-ghost btn-lg" onClick={onStartFresh}>
                  Start fresh
                </button>
              </div>
            </div>
          ) : (
            <div className="btn-row hero-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={handleClick}>
                <Icon name="folder" />
                Choose photo folder
              </button>
              <a className="btn btn-ghost btn-lg" href="#how">
                See how it works
              </a>
            </div>
          )}
          {error && <p className="banner banner-error">{error}</p>}
          <p className="hint">Works in Chrome and Edge on Windows and Mac. Your originals are copied, never changed.</p>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="drift-print" style={{ left: -54, top: -30, width: 74, height: 56, background: '#3B83B0', '--r': '-10deg' }} />
          <div className="drift-print" style={{ left: -22, bottom: 40, width: 64, height: 48, background: '#C46A3C', '--r': '8deg', animationDelay: '-2.5s' }} />
          <div className="drift-print" style={{ right: -18, top: -26, width: 58, height: 44, background: '#3F7F6A', '--r': '12deg', animationDelay: '-4s' }} />
          <div className="preview-card">
            {FLYING_PRINTS.map((p, i) => (
              <div
                key={i}
                className="fly-print"
                style={{
                  left: p.left,
                  top: p.row === 0 ? 96 : 272,
                  background: p.colour,
                  '--sx': `${p.sx}px`,
                  '--sy': `${p.sy}px`,
                  '--r': `${p.r}deg`,
                  animationDelay: `${i * 0.7}s`,
                }}
              />
            ))}
            <div className="preview-head">
              <span>Example · Goa Trip 2026 · 16,284 photos</span>
              <span className="text-success">Sorting live</span>
            </div>
            <div className="preview-grid">
              {PREVIEW_FOLDERS.map((f) => (
                <div key={f.name} className={f.dup ? 'preview-folder is-dup' : 'preview-folder'}>
                  <div className="mosaic">
                    {f.colours.map((c, i) => (
                      <div
                        key={i}
                        style={{
                          background: c,
                          opacity: f.dup ? 1 - i * 0.2 : 1,
                          filter: f.blur ? 'blur(2px)' : undefined,
                        }}
                      />
                    ))}
                  </div>
                  <div className="preview-name">{f.name}</div>
                  <div className="preview-count">{f.count} photos</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <section id="how" className="steps">
        {STEPS.map(([title, text], i) => (
          <div key={title} className="step">
            <div className="step-num">0{i + 1}</div>
            <div className="step-title">{title}</div>
            <p>{text}</p>
          </div>
        ))}
      </section>

      <section id="privacy" className="privacy">
        <h2>Your photos stay on your laptop</h2>
        <p>
          Every AI step (scenes, faces, duplicates, blur) runs inside this browser tab. TripSort only
          downloads the AI models. Place names and Gemini summaries are optional extras that ask
          first, and they send map coordinates or small thumbnails only when you click them.
        </p>
      </section>
    </main>
  )
}
