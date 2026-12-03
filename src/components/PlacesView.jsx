// Banner on By Place folders (Phase 7c): photos are grouped by GPS area; names are looked up only on request.
import { useEffect, useRef, useState } from 'react'
import { UNKNOWN_PLACE, cellsWithoutNames, lookUpPlaceNames } from '../lib/places.js'
import { Icon } from './ui.jsx'

export default function PlacesView({ placeGroups, placeNames, onPlaceNames }) {
  const [lookup, setLookup] = useState(null)
  const [message, setMessage] = useState(null)
  const abortRef = useRef(null)

  // Leaving the place folders stops the lookup, so two lookups can never run at the same time.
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

  return (
    <div className="places-view">
      <div className="banner banner-info">
        <Icon name="pin" size={18} />
        <span>
          {gpsPhotos > 0
            ? `${gpsPhotos.toLocaleString()} photos with GPS in ${areaCount} ${areaCount === 1 ? 'area' : 'areas'} of about 1 km.`
            : 'None of these photos have GPS, so they are all under Unknown place.'}
          {lookup && ` Looking up place names… ${lookup.done} / ${lookup.total}`}
        </span>
        {lookup ? (
          <button type="button" className="btn btn-ghost" onClick={() => abortRef.current?.abort()}>
            Stop
          </button>
        ) : (
          missing.length > 0 && (
            <button type="button" className="btn btn-ghost" onClick={handleLookUp}>
              Look up place names (sends only map coordinates, never photos)
            </button>
          )
        )}
      </div>

      {message && <p className="banner banner-error">{message}</p>}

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
