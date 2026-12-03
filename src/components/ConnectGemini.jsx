// Connect Gemini dialog: paste and test a key, choose what Gemini may look at (AI_MODES.md section 5).
// The key is saved only in this browser's localStorage.
import { useEffect, useRef, useState } from 'react'
import { getGeminiKey, keyEnding, saveGeminiKey, testGeminiKey } from '../lib/gemini.js'
import { MODE_NAMES, TASKS } from '../lib/geminiPass.js'
import { Icon } from './ui.jsx'

// counts: { story, scenes, places, chips, captionAll } → text like "20 photos"; total → thumbnails.
export default function ConnectGemini({ mode, tasks, counts, onConnect, onSkip, onClose, connectLabel = 'Connect and start scanning' }) {
  const savedKey = getGeminiKey()
  const [keyInput, setKeyInput] = useState(savedKey)
  const [testState, setTestState] = useState(savedKey ? { ok: true, text: `Key saved · ends in ${keyEnding(savedKey)}` } : null)
  const [testing, setTesting] = useState(false)
  const [chosen, setChosen] = useState(() => ({ ...tasks, ...(mode === 'api' ? { captionAll: true } : {}) }))
  const dialogRef = useRef(null)
  const inputRef = useRef(null)

  // Focus the key field, close on Escape, and keep Tab inside the dialog.
  useEffect(() => {
    const opener = document.activeElement
    inputRef.current?.focus()
    function onKey(e) {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab') {
        const items = [...dialogRef.current.querySelectorAll('button, input, a[href]')].filter((el) => !el.disabled)
        const first = items[0]
        const last = items[items.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [onClose])

  async function handleTest() {
    setTesting(true)
    setTestState(null)
    try {
      const result = await testGeminiKey(keyInput)
      const ending = keyEnding(keyInput.trim())
      setTestState({
        ok: true,
        key: keyInput.trim(),
        text: !result.busy
          ? `Key works · ends in ${ending}`
          : result.quota
            ? `Key accepted · ends in ${ending}. Your Gemini limit is used up for now; TripSort waits and retries.`
            : `Key accepted · ends in ${ending}. Gemini is busy right now; TripSort retries while it works.`,
      })
    } catch (err) {
      setTestState({ ok: false, text: err.message })
    } finally {
      setTesting(false)
    }
  }

  function handleConnect() {
    saveGeminiKey(keyInput)
    onConnect(chosen)
  }

  // Connect unlocks for the saved key, or for the exact key that passed Test key (works, or accepted but busy).
  const keyTested = Boolean(testState?.ok) && (keyInput.trim() === savedKey || testState.key === keyInput.trim())
  const anyTask = Object.values(chosen).some(Boolean)
  const total = counts?.total?.(chosen)

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal card" role="dialog" aria-modal="true" aria-labelledby="connect-title" ref={dialogRef}>
        <div className="modal-head">
          <div>
            <div className="modal-kicker">{MODE_NAMES[mode === 'gpu' ? 'hybrid' : mode]}</div>
            <h2 id="connect-title" className="modal-title">Connect your Gemini API key</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <ol className="modal-steps">
          <li>
            Open{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
              Google AI Studio
            </a>{' '}
            and create a key.
          </li>
          <li>Paste it here. It is saved only in this browser, never on a server or in the code.</li>
        </ol>

        <label htmlFor="gemini-key" className="field-label">
          API key
        </label>
        <div className="key-row">
          <input
            id="gemini-key"
            ref={inputRef}
            type="password"
            autoComplete="off"
            value={keyInput}
            placeholder="Paste your Gemini API key"
            onChange={(e) => {
              setKeyInput(e.target.value)
              setTestState(null)
            }}
          />
          <button type="button" className="btn btn-ghost" onClick={handleTest} disabled={!keyInput.trim() || testing}>
            {testing ? 'Testing…' : 'Test key'}
          </button>
        </div>
        {testState && (
          <div className={testState.ok ? 'key-status is-ok' : 'key-status is-bad'} role="status">
            {testState.ok && <Icon name="check" size={16} />}
            {testState.text}
          </div>
        )}

        <fieldset className="task-list">
          <legend className="field-label">What Gemini may look at</legend>
          {TASKS.map((task) => {
            const locked = task.id === 'captionAll' && mode === 'api'
            return (
              <label key={task.id} className="task-row">
                <input
                  type="checkbox"
                  checked={Boolean(chosen[task.id])}
                  disabled={locked}
                  onChange={(e) => setChosen((prev) => ({ ...prev, [task.id]: e.target.checked }))}
                />
                <span className="task-name">{task.label}</span>
                <span className="task-count">{counts?.[task.id] || ''}</span>
              </label>
            )
          })}
        </fieldset>

        <p className="banner banner-warn">
          <span>
            {total != null ? `About ${total.toLocaleString()} small thumbnails (256 px) will be sent to Google.` : 'Only small thumbnails (256 px) are sent, and you see the exact count before anything goes.'}{' '}
            Face groups, full-size photos and file names are never sent.
          </span>
        </p>

        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onSkip}>
            Skip, use laptop only
          </button>
          <button type="button" className="btn btn-primary btn-lg" onClick={handleConnect} disabled={!keyTested || !anyTask}>
            {connectLabel}
          </button>
        </div>
        {!keyTested && keyInput.trim() && <p className="hint" style={{ textAlign: 'right', marginTop: 8 }}>Test the key first.</p>}
      </div>
    </div>
  )
}
