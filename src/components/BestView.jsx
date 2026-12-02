// Best 20 tab (Phase 7b) with the opt-in Trip story button (Phase 7d).
import { BEST_COUNT } from '../lib/best.js'
import AiSummary from './AiSummary.jsx'
import useThumbUrls from './useThumbUrls.js'

const NO_PHOTOS = []

export default function BestView({ bestPhotos, placeNames }) {
  const urls = useThumbUrls(bestPhotos || NO_PHOTOS)

  if (!bestPhotos) {
    return (
      <p className="empty-state">
        The best photos are picked once scenes, blur and duplicates have been checked.
      </p>
    )
  }

  const dayCount = new Set(bestPhotos.map((p) => p.day)).size
  const sceneCount = new Set(bestPhotos.map((p) => p.scene)).size

  return (
    <div className="best-view">
      <div className="blur-controls">
        <span>
          {bestPhotos.length === 0
            ? 'No photos to pick from yet.'
            : `${bestPhotos.length} sharp photos across ${dayCount} ${dayCount === 1 ? 'day' : 'days'} and ${sceneCount} ${sceneCount === 1 ? 'scene' : 'scenes'}, with no near-repeats`}
          {bestPhotos.length > 0 && bestPhotos.length < BEST_COUNT &&
            ` (only ${bestPhotos.length} photos are different enough)`}
        </span>
      </div>

      <div className="thumb-grid">
        {bestPhotos.map((photo) => (
          <figure key={photo.path} className="thumb-card has-badge" title={photo.path}>
            {urls[photo.path] ? (
              <img src={urls[photo.path]} alt={photo.name} loading="lazy" />
            ) : (
              <div className="thumb-placeholder" aria-hidden="true" />
            )}
            <span className="thumb-badge score">
              Day {photo.day} · {photo.scene || 'Other'}
            </span>
          </figure>
        ))}
      </div>

      <AiSummary
        photos={bestPhotos}
        kind="best"
        label="Best 20"
        title="Trip story"
        buttonText="Trip story"
        placeNames={placeNames}
      />
    </div>
  )
}
