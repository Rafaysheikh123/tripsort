// By Place tab (Phase 7c): photos grouped by GPS area; names are looked up only on request.
import { useEffect, useRef, useState } from 'react'
import { UNKNOWN_PLACE, cellsWithoutNames, lookUpPlaceNames } from '../lib/places.js'
import { GroupSummary } from './AiSummary.jsx'
import BudgetedGroupList from './GroupList.jsx'

export default function PlacesView({ placeGroups, placeNames, onPlaceNames }) {
  const [lookup, setLookup] = useState(null)
  const [message, setMessage] = useState(null)
  const abortRef = useRef(null)

  // Leaving the tab stops the lookup, so two lookups can never run at the same time.
  useEffect(() => () => abortRef.current?.abort(), [])

  const missing = cellsWithoutNames(placeGroups, placeNames)
  const gpsGroups = placeGroups.filter((g) => g.title !== UNKNOWN_PLACE)
  const gpsPhotos = gpsGroups.reduce((sum, g) => sum + g.photos.length, 0)
  const areaCount = gpsGroups.reduce((sum, g) => sum + g.cells.length, 0)
  const hasNames = Object.values(placeNames).some(Boolean)

  async function handleLookUp() {
    const controller = new AbortController()
    abortRef.current = controller
    setMessage(null)
    setLookup({ done: 0, total: missing.length })
    try {
      const result = await lookUpPlaceNames(missing, {
        onNames: onPlaceNames,
        onProgress: setLookup,
        signal: controller.signal,
      })
      if (result.error) setMessage(result.error)
    } catch (err) {
      setMessage(err?.message || 'Place lookup failed.')
    } finally {
      abortRef.current = null
      setLookup(null)
    }
  }

  if (placeGroups.length === 0) {
    return <p className="empty-state">No sorted photos yet.</p>
  }

  return (
    <div className="places-view">
      <div className="blur-controls">
        <span>
          {gpsPhotos > 0
            ? `${gpsPhotos.toLocaleString()} photos with GPS in ${areaCount} ${areaCount === 1 ? 'area' : 'areas'} of about 1 km`
            : 'None of these photos have GPS, so they are all under Unknown place.'}
        </span>
        {lookup ? (
          <>
            <span className="day-count">
              Looking up place names… {lookup.done} / {lookup.total}
            </span>
            <button type="button" className="secondary-btn" onClick={() => abortRef.current?.abort()}>
              Stop
            </button>
          </>
        ) : (
          missing.length > 0 && (
            <button type="button" onClick={handleLookUp}>
              Look up place names (sends only map coordinates, never photos)
            </button>
          )
        )}
      </div>

      {message && <p className="warning">{message}</p>}

      <GroupSummary groups={gpsGroups} kind="place" noun="a place" placeNames={placeNames} />

      <BudgetedGroupList
        key={Object.keys(placeNames).length}
        groups={placeGroups}
        getKey={(g) => g.key}
        getTitle={(g) => g.title}
      />

      {hasNames && (
        <p className="osm-credit">
          Place names ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap contributors
          </a>
        </p>
      )}
    </div>
  )
}
