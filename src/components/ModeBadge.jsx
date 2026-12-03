// Mode badge in the top bar of every screen: shows the AI mode and opens a small menu to switch
// mode, connect a Gemini key or remove it.
import { useEffect, useRef, useState } from 'react'
import { getGeminiKey, keyEnding } from '../lib/gemini.js'
import { MODES, MODE_NAMES } from '../lib/geminiPass.js'

export default function ModeBadge({ mode, onModeChange, onConnect, onRemoveKey }) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef(null)
  const key = getGeminiKey()

  useEffect(() => {
    if (!open) return
    function close(e) {
      if (e.type === 'keydown' ? e.key === 'Escape' : !boxRef.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  const label =
    mode === 'gpu' ? (
      <>
        On this laptop · <span className="text-accent">{key ? 'Gemini off' : 'Connect Gemini'}</span>
      </>
    ) : (
      `${MODE_NAMES[mode]} · key ends in ${keyEnding(key)}`
    )

  return (
    <div className="mode-badge-box" ref={boxRef}>
      <button
        type="button"
        className={mode === 'gpu' ? 'mode-badge' : 'mode-badge is-gemini'}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </button>
      {open && (
        <div className="mode-menu card" role="group" aria-label="AI mode">
          <div className="field-label" style={{ marginTop: 0 }}>AI mode</div>
          {MODES.map((id) => (
            <label key={id} className="task-row">
              <input
                type="radio"
                name="mode-menu"
                checked={mode === id}
                onChange={() => {
                  setOpen(false)
                  onModeChange(id)
                }}
              />
              <span className="task-name">{MODE_NAMES[id]}</span>
            </label>
          ))}
          <div className="mode-menu-foot">
            {key ? (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setOpen(false)
                  onRemoveKey()
                }}
              >
                Remove key (ends in {keyEnding(key)})
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setOpen(false)
                  onConnect()
                }}
              >
                Connect Gemini
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
