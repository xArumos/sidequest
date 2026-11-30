const COVER_PREFIX = 'https://images.igdb.com/igdb/image/upload/t_cover_big';
const IMAGE_ID = /^[a-z0-9_-]+$/i;
const IMAGE_PATH = /^\/igdb\/image\/upload\/t_[a-z0-9_]+\/([a-z0-9_-]+)\.(?:jpe?g|png|webp)$/i;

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
