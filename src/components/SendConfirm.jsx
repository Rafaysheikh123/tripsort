// The confirm shown before any thumbnails go to Gemini (AI_MODES.md sections 4b and 5).
import { useEffect, useRef } from 'react'

export default function SendConfirm({ count, textOnly, long, onSend, onOnlyUnsure, onCancel }) {
  const sendRef = useRef(null)

  useEffect(() => {
    sendRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onCancel()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="modal-backdrop">
      <div className="modal card modal-small" role="alertdialog" aria-modal="true" aria-labelledby="send-title" aria-describedby="send-text">
        <div className="modal-kicker">Before anything is sent</div>
        <h2 id="send-title" className="modal-title">
          {textOnly ? 'Send captions to Gemini?' : `Send ${count.toLocaleString()} thumbnails to Gemini?`}
        </h2>
        <p id="send-text" className="create-lede" style={{ fontSize: 16 }}>
          {textOnly
            ? 'Gemini gets only short text (captions, days and place names) to write the trip story and search ideas. No photos are sent.'
            : `About ${count.toLocaleString()} small thumbnails (256 px) will be sent to Google Gemini.`}
          {long && ' On a free key this can take several hours and may pause at your daily limit.'}
        </p>
        <p className="hint">Face groups, full-size photos and file names are never sent. Every answer is saved, so nothing is sent twice.</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onCancel}>
            Cancel
          </button>
          {long && onOnlyUnsure && (
            <button type="button" className="btn btn-ghost" onClick={onOnlyUnsure}>
              Only unsure photos (Laptop + Gemini)
            </button>
          )}
          <button type="button" ref={sendRef} className="btn btn-primary" onClick={onSend}>
            {long ? 'Send all' : 'Send'}
          </button>
        </div>
      </div>
    </div>
  )
}
