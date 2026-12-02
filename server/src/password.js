// Password hashing for password accounts, using Node's built-in scrypt.
// A stored hash looks like `scrypt$v1$N$r$p$<salt hex>$<key hex>`, so the cost
// settings travel with the hash and are checked when it is read back.
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const deriveKey = promisify(scrypt);
// N (CPU/memory cost) = 2^15, block size r = 8, parallelism p = 3. maxmem is raised
// to 64 MiB because these settings need more than Node's 32 MiB default.
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
// A well-formed hash that matches no password. Login verifies against it when the
// account doesn't exist, so "no such user" takes as long as "wrong password" and
// response times don't reveal which usernames are registered.
const dummyHash = `scrypt$v1$32768$8$3$${'00'.repeat(16)}$${'00'.repeat(64)}`;

// Passwords are 15 to 128 characters, counted as Unicode code points so an emoji
// counts once (spreading a string splits it by code point, unlike .length).
function validPassword(password) {
  return typeof password === 'string' && [...password].length >= 15 && [...password].length <= 128;
}

// Hashes a new password with a random 16-byte salt and returns the storable string.
async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 64, SCRYPT_OPTIONS);
  return `scrypt$v1$32768$8$3$${salt.toString('hex')}$${key.toString('hex')}`;
}

// Checks a password against a stored hash. Unknown formats fail closed, and the
// comparison is constant-time so it leaks nothing about how many bytes matched.
async function verifyPassword(password, hash = dummyHash) {
  const match = /^scrypt\$v1\$32768\$8\$3\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(hash);
  if (!match) return false;
  const key = await deriveKey(password, Buffer.from(match[1], 'hex'), 64, SCRYPT_OPTIONS);
  return timingSafeEqual(key, Buffer.from(match[2], 'hex'));
}

module.exports = { hashPassword, verifyPassword, validPassword };
