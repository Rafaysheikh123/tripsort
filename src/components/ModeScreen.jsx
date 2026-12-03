// Choose AI mode: shown after a folder is picked, before scanning (AI_MODES.md section 1).
import { Logo, ThemeToggle } from './ui.jsx'

const ALL_SORTS = ['By Day', 'By Scene', 'By Person', 'Duplicates', 'Blurry', 'Best 20', 'By Place (from GPS)', 'Search in words'].join(' · ')

const MODE_CARDS = [
  {
    id: 'gpu',
    icon: 'GPU',
    badge: 'Recommended',
    badgeClass: 'badge-success',
    title: 'On this laptop',
    desc: 'Free and private. Your graphics card runs the AI through WebGPU.',
    lines: [
      ['yes', ALL_SORTS],
      ['yes', 'Photos never leave your laptop'],
      ['yes', 'No key, no limits, works offline after first load'],
      ['plus', 'Connect a Gemini key any time for trip stories'],
    ],
    foot: 'About 15–25 min for 16,000 photos on a normal laptop.',
  },
  {
    id: 'hybrid',
    icon: 'GPU + AI',
    badge: 'Best results',
    badgeClass: 'badge-warn',
    title: 'Laptop + Gemini',
    desc: 'The laptop sorts everything. Gemini only looks at a few hundred small thumbnails where it adds the most.',
    lines: [
      ['yes', 'Everything in On this laptop'],
      ['plus', 'Trip story and captions for Best 20'],
      ['plus', 'Place names for photos with no GPS'],
      ['plus', 'Second opinion on unsure scenes'],
      ['plus', 'Search suggestions written from your trip'],
    ],
    foot: 'Needs your Gemini API key. Sends small thumbnails only.',
  },
  {
    id: 'api',
    icon: 'API',
    badge: 'Uses most quota',
    badgeClass: 'badge-plain',
    title: 'Gemini for every photo',
    desc: 'A small thumbnail of every photo goes to Gemini for labels and captions.',
    lines: [
      ['yes', 'Everything in Laptop + Gemini'],
      ['plus', 'A written caption for every photo'],
      ['plus', 'Search matches captions too'],
      ['plus', 'Day titles and place guesses for every photo'],
    ],
    foot: 'Slowest for big folders: limited by your API quota and internet.',
  },
]

export default function ModeScreen({ folderName, photoCount, mode, onModeChange, onNext, onBack }) {
  // Arrow keys move between the cards, like a normal radio group.
  function handleKey(e) {
    const i = MODE_CARDS.findIndex((m) => m.id === mode)
    let next = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = MODE_CARDS[(i + 1) % MODE_CARDS.length]
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = MODE_CARDS[(i + MODE_CARDS.length - 1) % MODE_CARDS.length]
    if (next) {
      e.preventDefault()
      onModeChange(next.id)
      document.getElementById(`mode-${next.id}`)?.focus()
    }
  }

  return (
    <main className="page mode-screen">
      <div className="scan-top">
        <Logo suffix={photoCount ? `${folderName} · ${photoCount.toLocaleString()} photos` : folderName} />
        <div className="scan-top-right">
          <button type="button" className="btn btn-quiet" onClick={onBack}>
            Choose another folder
          </button>
          <ThemeToggle />
        </div>
      </div>

      <h1 className="create-title">How should TripSort look at your photos?</h1>
      <p className="create-lede">Every option gives you all 8 sorts. They differ in where the AI runs. You can switch later.</p>

      <div className="mode-grid" role="radiogroup" aria-label="Analysis mode" onKeyDown={handleKey}>
        {MODE_CARDS.map((card) => {
          const on = card.id === mode
          return (
            <button
              key={card.id}
              id={`mode-${card.id}`}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              className={on ? 'mode-option is-checked' : 'mode-option'}
              onClick={() => onModeChange(card.id)}
            >
              <span className="mode-option-top">
                <span className="mode-icon">{card.icon}</span>
                <span className={`badge ${card.badgeClass}`}>{card.badge}</span>
              </span>
              <span className="mode-title">{card.title}</span>
              <span className="mode-desc">{card.desc}</span>
              <span className="mode-rule" aria-hidden="true" />
              {card.lines.map(([kind, text]) => (
                <span key={text} className="mode-line">
                  <span className={kind === 'yes' ? 'mode-mark is-yes' : 'mode-mark is-plus'} aria-hidden="true">
                    {kind === 'yes' ? '✓' : '+'}
                  </span>
                  <span>{text}</span>
                </span>
              ))}
              <span className="mode-foot">{card.foot}</span>
            </button>
          )
        })}
      </div>

      <div className="mode-next">
        <span className="muted" style={{ fontSize: 14 }}>
          Days, duplicates, blur and faces always run on your laptop. Face groups are never sent to any API.
        </span>
        <button type="button" className="btn btn-primary btn-lg" onClick={onNext}>
          {mode === 'gpu' ? 'Start scanning' : 'Next: connect Gemini'}
        </button>
      </div>
    </main>
  )
}
