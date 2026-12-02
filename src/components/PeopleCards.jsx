// Cards for each person found, loading face crops lazily from IndexedDB.
import { useEffect, useMemo, useRef, useState } from 'react'
import { MAX_FACE_EPS, MIN_FACE_EPS } from '../lib/cluster.js'
import { getFaceCropsByIds } from '../lib/db.js'
import GroupView from './GroupView.jsx'

const MAX_EXPANDED_THUMBS = 300
const INITIAL_EXPANDED_BUDGET = 240
const DEFAULT_GROUP_SHOWN = 60

function useCropUrls(faceIds) {
  const [urls, setUrls] = useState({})
  const urlMapRef = useRef(new Map())

  useEffect(() => {
    const map = urlMapRef.current
    return () => {
      for (const url of map.values()) {
        URL.revokeObjectURL(url)
      }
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
    if (changed) {
      setUrls(Object.fromEntries(map.entries()))
    }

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
      if (added) {
        setUrls(Object.fromEntries(map.entries()))
      }
    })

    return () => {
      cancelled = true
    }
  }, [faceIds])

  return urls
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
}) {
  const { cards, unknownPhotos } = peopleData
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [editingId, setEditingId] = useState(null)
  const [draftName, setDraftName] = useState('')
  const [openPersonId, setOpenPersonId] = useState(null)

  const photoGroups = useMemo(() => {
    const list = cards
      .filter((card) => card.photos.length > 0)
      .map((card) => ({
        key: card.person.personId,
        title: card.person.name,
        photos: card.photos,
      }))
    if (unknownPhotos.length > 0) {
      list.push({ key: 'unknown', title: 'Unknown', photos: unknownPhotos })
    }
    return list
  }, [cards, unknownPhotos])

  const [expandedOrder, setExpandedOrder] = useState(() => {
    const initial = []
    let budget = 0
    for (const g of photoGroups) {
      const cost = Math.min(DEFAULT_GROUP_SHOWN, g.photos.length)
      if (initial.length === 0 || budget + cost <= INITIAL_EXPANDED_BUDGET) {
        initial.push(g.key)
        budget += cost
      }
    }
    return initial
  })

  const expandedSet = useMemo(() => new Set(expandedOrder), [expandedOrder])

  function handleToggleGroup(groupKey) {
    setExpandedOrder((prev) => {
      if (prev.includes(groupKey)) {
        return prev.filter((k) => k !== groupKey)
      }
      const groupByKey = new Map(photoGroups.map((g) => [g.key, g]))
      const targetCost = Math.min(DEFAULT_GROUP_SHOWN, groupByKey.get(groupKey)?.photos.length ?? 0)
      const next = [...prev]
      const costOf = (keys) =>
        keys.reduce(
          (sum, k) => sum + Math.min(DEFAULT_GROUP_SHOWN, groupByKey.get(k)?.photos.length ?? 0),
          0,
        )
      while (next.length > 0 && costOf(next) + targetCost > MAX_EXPANDED_THUMBS) {
        next.shift()
      }
      next.push(groupKey)
      return next
    })
  }

  const openCard = cards.find((c) => c.person.personId === openPersonId) || null

  const neededFaceIds = useMemo(() => {
    const ids = []
    for (const card of cards) {
      const coverId = card.person.coverFaceId || card.faces[0]?.faceId
      if (coverId) ids.push(coverId)
    }
    if (openCard) {
      for (const face of openCard.faces.slice(0, 120)) {
        ids.push(face.faceId)
      }
    }
    return [...new Set(ids)]
  }, [cards, openCard])

  const cropUrls = useCropUrls(neededFaceIds)

  function toggleSelect(personId) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(personId)) next.delete(personId)
      else next.add(personId)
      return next
    })
  }

  function startRename(person) {
    setEditingId(person.personId)
    setDraftName(person.name)
  }

  function commitRename(personId) {
    const trimmed = draftName.trim()
    setEditingId(null)
    if (trimmed) {
      onRenamePerson(personId, trimmed)
    }
  }

  function handleMerge() {
    const ids = [...selectedIds]
    if (ids.length < 2) return
    onMergePeople(ids)
    setSelectedIds(new Set())
    if (openPersonId && ids.includes(openPersonId)) {
      setOpenPersonId(null)
    }
  }

  function handleRegroupClick() {
    if (
      window.confirm(
        'Re-group all faces? This will reset custom person names and merged cards.',
      )
    ) {
      setSelectedIds(new Set())
      setOpenPersonId(null)
      onRegroupFaces()
    }
  }

  return (
    <div className="people-tab">
      <div className="blur-controls">
        <label htmlFor="face-strictness">
          Face strictness (eps): <strong>{faceEps.toFixed(2)}</strong>
        </label>
        <input
          id="face-strictness"
          type="range"
          min={MIN_FACE_EPS}
          max={MAX_FACE_EPS}
          step={0.01}
          value={faceEps}
          disabled={facesEdited}
          onChange={(e) => onFaceEpsChange(Number(e.target.value))}
        />
        {facesEdited && (
          <>
            <span className="day-count">Locked after manual edits</span>
            <button type="button" className="secondary-btn" onClick={handleRegroupClick}>
              Re-group faces (resets names)
            </button>
          </>
        )}
        {selectedIds.size >= 2 && (
          <div className="merge-actions">
            <button type="button" onClick={handleMerge}>
              Merge ({selectedIds.size})
            </button>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => setSelectedIds(new Set())}
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {cards.length === 0 && unknownPhotos.length === 0 ? (
        <p className="empty-state">No faces found in the sorted photos.</p>
      ) : (
        <>
          {cards.length > 0 && (
            <div className="people-grid">
              {cards.map(({ person, faces, photos }) => {
                const isSelected = selectedIds.has(person.personId)
                const isOpen = openPersonId === person.personId
                const coverId = person.coverFaceId || faces[0]?.faceId
                const coverUrl = coverId ? cropUrls[coverId] : null
                return (
                  <article
                    key={person.personId}
                    className={
                      isOpen ? 'person-card is-open' : isSelected ? 'person-card is-selected' : 'person-card'
                    }
                  >
                    <label className="person-select">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(person.personId)}
                        aria-label={`Select ${person.name} for merge`}
                      />
                      <span>Select</span>
                    </label>

                    <button
                      type="button"
                      className="person-cover-btn"
                      onClick={() =>
                        setOpenPersonId((prev) =>
                          prev === person.personId ? null : person.personId,
                        )
                      }
                      title="Open person faces"
                    >
                      {coverUrl ? (
                        <img src={coverUrl} alt={person.name} />
                      ) : (
                        <div className="thumb-placeholder" aria-hidden="true" />
                      )}
                    </button>

                    <div className="person-meta">
                      {editingId === person.personId ? (
                        <form
                          className="rename-form"
                          onSubmit={(e) => {
                            e.preventDefault()
                            commitRename(person.personId)
                          }}
                        >
                          <input
                            type="text"
                            value={draftName}
                            autoFocus
                            onChange={(e) => setDraftName(e.target.value)}
                          />
                          <div className="rename-actions">
                            <button type="submit" className="mini-btn">
                              Save
                            </button>
                            <button
                              type="button"
                              className="mini-btn secondary-btn"
                              onClick={() => setEditingId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div className="person-name-row">
                            <strong className="person-name">{person.name}</strong>
                            <button
                              type="button"
                              className="link-btn"
                              onClick={() => startRename(person)}
                            >
                              Rename
                            </button>
                          </div>
                          <span className="person-count">
                            {person.faceCount} {person.faceCount === 1 ? 'face' : 'faces'} ·{' '}
                            {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
                          </span>
                        </>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}

          {openCard && (
            <section className="person-drawer">
              <div className="dup-row-head">
                <span>
                  {openCard.person.name} — click a wrong face to move it to Unknown
                </span>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setOpenPersonId(null)}
                >
                  Close
                </button>
              </div>
              <div className="face-crops-grid">
                {openCard.faces.slice(0, 120).map((face) => {
                  const faceUrl = cropUrls[face.faceId]
                  return (
                    <button
                      key={face.faceId}
                      type="button"
                      className="face-crop-btn"
                      title={`${face.path} — click to mark "Not this person"`}
                      onClick={() => onNotThisPerson(face.faceId)}
                    >
                      {faceUrl ? (
                        <img src={faceUrl} alt={openCard.person.name} />
                      ) : (
                        <div className="thumb-placeholder" aria-hidden="true" />
                      )}
                      <span className="thumb-badge flagged">Not this person</span>
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          <div className="days-list">
            {photoGroups.map((group) => (
              <GroupView
                key={group.key}
                title={group.title}
                photos={group.photos}
                expanded={expandedSet.has(group.key)}
                onToggle={() => handleToggleGroup(group.key)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
