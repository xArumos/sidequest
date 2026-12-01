// Startup check for the users collection's indexes.
// Before password accounts existed, googleId had a plain unique index. Password users
// have no googleId, so that index would reject the second one; `npm run migrate:auth`
// replaces it with a partial index. The API refuses to start until that has run.

// MongoDB's NamespaceNotFound error: the collection doesn't exist yet (fresh database).
const NAMESPACE_NOT_FOUND = 26;

// Returns the old-style unique googleId indexes still on the collection, if any.
async function legacyGoogleIndexes(collection) {
  let indexes;
  try {
    indexes = await collection.indexes();
  } catch (error) {
    if (error.code === NAMESPACE_NOT_FOUND) return [];
    throw error;
  }
  return indexes.filter(index => Object.keys(index.key).length === 1 && index.key.googleId === 1 &&
    index.unique && !index.partialFilterExpression);
}

// Throws with the fix-it command if the legacy index is still present.
async function assertUserIndexes(collection) {
  if ((await legacyGoogleIndexes(collection)).length) {
    throw new Error('Legacy User index found. Stop the API and run npm run migrate:auth --prefix server before restarting.');
  }
}

module.exports = { legacyGoogleIndexes, assertUserIndexes };
