// "Who's who?": one card per person found, with round face crops loaded lazily from IndexedDB.
// Name people, merge cards that are the same person, and move wrong faces to Unknown.
import { useEffect, useMemo, useRef, useState } from 'react'
import { MAX_FACE_EPS, MIN_FACE_EPS } from '../lib/cluster.js'
import { getFaceCropsByIds } from '../lib/db.js'
import { Icon } from './ui.jsx'
import { formatCount, plural } from '../lib/format.js'

const FACES_ON_CARD = 3
const MAX_DRAWER_FACES = 120
const DEFAULT_NAME = /^Person \d+$/

function useCropUrls(faceIds) {
  const [urls, setUrls] = useState({})
  const urlMapRef = useRef(new Map())

  useEffect(() => {
    const map = urlMapRef.current
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url)
      map.clear()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const map = urlMapRef.current
    const activeIds = new Set(faceIds)

    let changed = false
    for (const [id, url] of map.entries()) {
      if (!activeIds.has(id)) {
        URL.revokeObjectURL(url)
        map.delete(id)
        changed = true
      }
    }
    if (changed) setUrls(Object.fromEntries(map.entries()))

    const missing = faceIds.filter((id) => id && !map.has(id))
    if (missing.length === 0) return

    getFaceCropsByIds(missing).then((crops) => {
      if (cancelled) return
      let added = false
      for (const [id, blob] of crops.entries()) {
        if (!map.has(id) && activeIds.has(id)) {
          map.set(id, URL.createObjectURL(blob))
          added = true
        }
      }
      if (added) setUrls(Object.fromEntries(map.entries()))
    })

    return () => {
      cancelled = true
    }
  }, [faceIds])

  return urls
}

// The cover face first, then the clearest other faces.
function cardFaceIds(person, faces) {
  const ids = []
  if (person.coverFaceId) ids.push(person.coverFaceId)
  const sorted = [...faces].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  for (const face of sorted) {
    if (ids.length >= FACES_ON_CARD) break
    if (!ids.includes(face.faceId)) ids.push(face.faceId)
  }
  return ids
}

export default function PeopleCards({
  peopleData,
  faceEps,
  facesEdited,
  onFaceEpsChange,
  onRegroupFaces,
  onRenamePerson,
  onMergePeople,
  onNotThisPerson,
  onOpenPerson,
  onNext,
}) {
  const { cards, unknownPhotos } = peopleData
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [openPersonId, setOpenPersonId] = useState(null)

  const openCard = cards.find((c) => c.person.personId === openPersonId) || null
  const selectedCount = cards.filter((c) => selectedIds.has(c.person.personId)).length

  const faceIdsByPerson = useMemo(
    () => new Map(cards.map((c) => [c.person.personId, cardFaceIds(c.person, c.faces)])),
    [cards],
  )

  const neededFaceIds = useMemo(() => {
    const ids = [...faceIdsByPerson.values()].flat()
    if (openCard) ids.push(...openCard.faces.slice(0, MAX_DRAWER_FACES).map((f) => f.faceId))
    return [...new Set(ids)]
  }, [faceIdsByPerson, openCard])

  const cropUrls = useCropUrls(neededFaceIds)

  function toggleSelect(personId) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(personId)) next.delete(personId)
      else next.add(personId)
      return next
    })
  }

  function commitName(person, value) {
    const trimmed = value.trim()
    if (trimmed && trimmed !== person.name) onRenamePerson(person.personId, trimmed)
  }

  function handleMerge() {
    const ids = cards.map((c) => c.person.personId).filter((id) => selectedIds.has(id))
    if (ids.length < 2) return
    onMergePeople(ids)
    setSelectedIds(new Set())
    if (openPersonId && ids.includes(openPersonId)) setOpenPersonId(null)
  }

  function handleRegroupClick() {
    if (window.confirm('Re-group all faces? This will reset custom person names and merged cards.')) {
      setSelectedIds(new Set())
      setOpenPersonId(null)
      onRegroupFaces()
    }
  }

  // The slider reads left to right as "fewer, bigger groups" → "more, smaller groups",
  // which is a larger DBSCAN eps on the left.
  const sliderValue = Number((MIN_FACE_EPS + MAX_FACE_EPS - faceEps).toFixed(2))

  return (
    <div className="people-view">
      <div className="people-head">
        <div>
          <h1 className="people-title">Who&apos;s who?</h1>
          <p className="people-lede">
            {cards.length > 0
              ? `TripSort found ${plural(cards.length, 'person', 'people')}. Type their names, or leave them as they are.`
              : 'No faces were found in the sorted photos.'}
          </p>
        </div>
        <div className="strictness">
          <div className="strictness-top">
            <label htmlFor="face-strictness">Grouping strictness</label>
            <strong>eps {faceEps.toFixed(2)}</strong>
          </div>
          <input
            id="face-strictness"
            type="range"
            min={MIN_FACE_EPS}
            max={MAX_FACE_EPS}
            step={0.01}
            value={sliderValue}
            disabled={facesEdited}
            onChange={(e) => onFaceEpsChange(Number((MIN_FACE_EPS + MAX_FACE_EPS - Number(e.target.value)).toFixed(2)))}
          />
          <div className="strictness-ends">
            <span>Fewer, bigger groups</span>
            <span>More, smaller groups</span>
          </div>
          {facesEdited && (
            <div className="strictness-lock">
              <span>Locked after you named or merged people.</span>
              <button type="button" className="btn btn-quiet" onClick={handleRegroupClick}>
                Re-group faces (resets names)
              </button>
            </div>
          )}
        </div>
      </div>

      {selectedCount >= 2 && (
        <div className="merge-bar" role="status">
          <span>
            <strong>{selectedCount} people selected.</strong> Same person in both cards?
          </span>
          <div className="btn-row">
            <button type="button" className="btn btn-select" onClick={handleMerge}>
              Merge into one person
            </button>
            <button type="button" className="btn btn-select-ghost" onClick={() => setSelectedIds(new Set())}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {cards.length > 0 && (
        <div className="people-grid">
          {cards.map(({ person, photos }) => {
            const isSelected = selectedIds.has(person.personId)
            const isNamed = !DEFAULT_NAME.test(person.name)
            const faceIds = faceIdsByPerson.get(person.personId) || []
            return (
              <article key={person.personId} className={isSelected ? 'person-card is-selected' : 'person-card'}>
                <label className="person-pick" title="Select to merge">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelect(person.personId)}
                    aria-label={`Select ${person.name} to merge`}
                  />
                </label>
                <div className="face-row">
                  {faceIds.map((id) => (
                    <div key={id} className="face-circle">
                      {cropUrls[id] && <img src={cropUrls[id]} alt="" />}
                    </div>
                  ))}
                </div>
                <label className={isNamed ? 'name-field is-named' : 'name-field'}>
                  Name
                  <input
                    key={person.name}
                    type="text"
                    defaultValue={isNamed ? person.name : ''}
                    placeholder={person.name}
                    aria-label={`Name for ${person.name}`}
                    onBlur={(e) => commitName(person, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                  />
                </label>
                <div className="person-foot">
                  <span>
                    {plural(person.faceCount, 'face')} · {plural(photos.length, 'photo')}
                  </span>
                  <span className="btn-row">
                    <button
                      type="button"
                      className="btn btn-quiet"
                      aria-expanded={openPersonId === person.personId}
                      onClick={() => setOpenPersonId((prev) => (prev === person.personId ? null : person.personId))}
                    >
                      Check faces
                    </button>
                    {photos.length > 0 && (
                      <button type="button" className="btn btn-quiet" onClick={() => onOpenPerson(person.personId)}>
                        Photos
                      </button>
                    )}
                  </span>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {openCard && (
        <section className="card face-drawer" aria-label={`Faces of ${openCard.person.name}`}>
          <div className="folder-head">
            <div>
              <h3>{openCard.person.name}</h3>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>
                Click a face that isn&apos;t {openCard.person.name} to move it to Unknown.
                {openCard.faces.length > MAX_DRAWER_FACES && ` Showing the first ${MAX_DRAWER_FACES}.`}
              </p>
            </div>
            <button type="button" className="btn btn-ghost" onClick={() => setOpenPersonId(null)}>
              Close
            </button>
          </div>
          <div className="face-drawer-grid">
            {openCard.faces.slice(0, MAX_DRAWER_FACES).map((face) => (
              <button
                key={face.faceId}
                type="button"
                title={`${face.path}: Not this person`}
                aria-label={`Not this person (${face.path})`}
                onClick={() => onNotThisPerson(face.faceId)}
              >
                {cropUrls[face.faceId] && <img src={cropUrls[face.faceId]} alt="" />}
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="people-foot">
        <span>
          Strangers in the background stay in Unknown ({formatCount(unknownPhotos.length)}{' '}
          {unknownPhotos.length === 1 ? 'photo' : 'photos'}) and get no folder.
        </span>
        <button type="button" className="btn btn-primary btn-lg" onClick={onNext}>
          Next: create folders
          <Icon name="back" size={18} className="flip-x" />
        </button>
      </div>
    </div>
  )
}
