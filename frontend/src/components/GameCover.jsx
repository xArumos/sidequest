// A game's cover image, or a labelled placeholder when there is no URL or it fails to load.
import { useState } from 'react'

export default function GameCover({ src, title, className = 'game-cover', loading = 'lazy' }) {
  const [failed, setFailed] = useState(null)

  return src && failed !== src
    ? <img src={src} alt={title} className={className} loading={loading} onError={() => setFailed(src)} />
    : <div role="img" aria-label={`Artwork unavailable for ${title}`} className={`${className} cover-fallback`}>Artwork unavailable</div>
}
