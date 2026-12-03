// Square photo tiles for one folder. Thumbnails load lazily and at most ~300 tiles are on screen.
import { useMemo, useState } from 'react'
import useThumbUrls from './useThumbUrls.js'

const PAGE_SIZE = 120
const MAX_WINDOW = 300
const RISE_STAGGER_MS = 35
const RISE_MAX_TILES = 24

// One tile; a button when it does something (keep this photo), otherwise a figure.
export function Tile({ photo, url, index, onClick, best, dim, tag, title }) {
  const className = ['tile', 'rise', best && 'is-best', dim && 'is-dim'].filter(Boolean).join(' ')
  const style = { animationDelay: `${Math.min(index, RISE_MAX_TILES) * RISE_STAGGER_MS}ms` }
  const body = (
    <>
      {url && <img src={url} alt={photo.name} loading="lazy" decoding="async" />}
      {best && <span className="tile-badge">Best shot</span>}
      {tag && <span className="tile-tag">{tag}</span>}
    </>
  )
  if (onClick) {
    return (
      <button type="button" className={className} style={style} title={title || photo.path} onClick={() => onClick(photo)}>
        {body}
      </button>
    )
  }
  return (
    <figure className={className} style={{ ...style, margin: 0 }} title={title || photo.path}>
      {body}
    </figure>
  )
}

export default function PhotoTiles({ photos, onTileClick, tagFor, titleFor, bestFor, dimFor, compact = false }) {
  const [start, setStart] = useState(0)
  const [count, setCount] = useState(PAGE_SIZE)
  const safeStart = start >= photos.length ? 0 : start
  const shown = useMemo(() => photos.slice(safeStart, safeStart + count), [photos, safeStart, count])
  const urls = useThumbUrls(shown)

  const end = safeStart + shown.length
  const remaining = photos.length - end
  const canGrow = count + PAGE_SIZE <= MAX_WINDOW

  function showMore() {
    if (canGrow) {
      setCount((c) => c + PAGE_SIZE)
    } else {
      setStart(end)
      setCount(PAGE_SIZE)
      window.scrollTo({ top: 0 })
    }
  }

  function showPrevious() {
    setStart((s) => Math.max(0, s - PAGE_SIZE))
    setCount(PAGE_SIZE)
    window.scrollTo({ top: 0 })
  }

  return (
    <>
      <div className={compact ? 'tile-grid is-compact' : 'tile-grid'}>
        {shown.map((photo, i) => (
          <Tile
            key={photo.path}
            photo={photo}
            url={urls[photo.path]}
            index={i}
            onClick={onTileClick}
            best={bestFor?.(photo)}
            dim={dimFor?.(photo)}
            tag={tagFor?.(photo)}
            title={titleFor?.(photo)}
          />
        ))}
      </div>
      {(safeStart > 0 || remaining > 0) && (
        <div className="pager">
          {safeStart > 0 && (
            <button type="button" className="btn btn-ghost" onClick={showPrevious}>
              Previous photos
            </button>
          )}
          <span>
            Showing {(safeStart + 1).toLocaleString()}–{end.toLocaleString()} of {photos.length.toLocaleString()}
          </span>
          {remaining > 0 && (
            <button type="button" className="btn btn-ghost" onClick={showMore}>
              {canGrow ? `Show ${Math.min(PAGE_SIZE, remaining)} more` : `Next ${Math.min(PAGE_SIZE, remaining)}`}
            </button>
          )}
        </div>
      )}
    </>
  )
}
