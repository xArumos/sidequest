// Normalizes IGDB cover art into one safe URL format before it is stored or shown.
const COVER_PREFIX = 'https://images.igdb.com/igdb/image/upload/t_cover_big';
// A bare IGDB image ID, e.g. "co1wyy".
const IMAGE_ID = /^[a-z0-9_-]+$/i;
// An IGDB image path at any size, e.g. /igdb/image/upload/t_thumb/co1wyy.jpg.
const IMAGE_PATH = /^\/igdb\/image\/upload\/t_[a-z0-9_]+\/([a-z0-9_-]+)\.(?:jpe?g|png|webp)$/i;

// Accepts an image ID or an images.igdb.com URL (any size, with or without a protocol)
// and returns the big-cover HTTPS URL. Anything else, including other hosts and URLs
// with credentials, returns '' so the frontend shows its placeholder.
function igdbCoverUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const input = value.trim();
  if (IMAGE_ID.test(input)) return `${COVER_PREFIX}/${input}.jpg`;
  const url = URL.parse(input, 'https://images.igdb.com');
  if (!url || !['https:', 'http:'].includes(url.protocol)
      || url.host !== 'images.igdb.com' || url.username || url.password) return '';
  const match = IMAGE_PATH.exec(url.pathname);
  return match ? `${COVER_PREFIX}/${match[1]}.jpg` : '';
}

module.exports = { igdbCoverUrl };
