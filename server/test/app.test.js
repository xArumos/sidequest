const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/app');

async function serve(t, isDatabaseReady = async () => true) {
  const server = createApp({
    frontendOrigin: 'http://localhost:5173',
    isDatabaseReady,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('health stays available when the database is down', async (t) => {
  const base = await serve(t, async () => false);
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('readiness succeeds and cannot be cached', async (t) => {
  const base = await serve(t);
  const response = await fetch(`${base}/api/ready`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'ready' });
});

for (const [name, check] of [
  ['disconnected', async () => false],
  ['ping fails', async () => { throw new Error('private connection details'); }],
]) {
  test(`readiness returns 503 when ${name}`, async (t) => {
    const base = await serve(t, check);
    const response = await fetch(`${base}/api/ready`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'unavailable' });
  });
}

test('unknown routes return a JSON 404', async (t) => {
  const base = await serve(t);
  const response = await fetch(`${base}/api/missing`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    error: { code: 'NOT_FOUND', message: 'Route not found.' },
  });
});

for (const [name, body, status, code] of [
  ['malformed JSON', '{', 400, 'INVALID_JSON'],
  ['oversized JSON', JSON.stringify({ text: 'a'.repeat(102401) }), 413, 'BODY_TOO_LARGE'],
]) {
  test(`${name} produces a JSON client error`, async (t) => {
    const base = await serve(t);
    const response = await fetch(`${base}/api/missing`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    });
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  });
}

test('CORS permits the configured frontend including preflight', async (t) => {
  const base = await serve(t);
  const response = await fetch(`${base}/api/health`, {
    headers: { Origin: 'http://localhost:5173' },
  });
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  const preflight = await fetch(`${base}/api/health`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:5173',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.match(preflight.headers.get('access-control-allow-headers'), /content-type/i);
});

test('CORS does not grant access to a different origin', async (t) => {
  const base = await serve(t);
  const response = await fetch(`${base}/api/health`, {
    headers: { Origin: 'https://unrelated.example' },
  });
  const allowedOrigin = response.headers.get('access-control-allow-origin');
  assert.notEqual(allowedOrigin, 'https://unrelated.example');
  assert.notEqual(allowedOrigin, '*');
});

test('unconfigured authentication returns a clear 503 without creating a cookie', async t => {
  const base = await serve(t);
  const response = await fetch(`${base}/api/auth/me`);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'AUTH_NOT_CONFIGURED');
  assert.equal(response.headers.get('set-cookie'), null);
});

// Same-origin hosting for the demo tunnel (#94).
async function serveWithFrontend(t, options = {}) {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidequest-dist-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>SideQuest</title>');
  fs.writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = createApp({ frontendOrigin: 'https://sidequest.example', isDatabaseReady: async () => true, frontendDir: dir, ...options });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  return { app, base: `http://127.0.0.1:${server.address().port}` };
}

test('serves the built frontend with its own CSP and an index.html fallback', async (t) => {
  const { base } = await serveWithFrontend(t);
  for (const route of ['/', '/games/abc', '/users/u2/followers']) {
    const response = await fetch(base + route, { headers: { Accept: 'text/html' } });
    assert.equal(response.status, 200, route);
    assert.match(await response.text(), /<title>SideQuest<\/title>/);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    const csp = response.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /form-action 'self' https:\/\/steamcommunity\.com/);
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  }
  const asset = await fetch(`${base}/assets/app-abc123.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('cache-control'), /immutable/);
});

test('API routes keep JSON responses and the API CSP when the frontend is served', async (t) => {
  const { base } = await serveWithFrontend(t);
  const health = await fetch(`${base}/api/health`);
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.match(health.headers.get('content-security-policy'), /default-src 'none'/);
  const missing = await fetch(`${base}/api/nope`, { headers: { Accept: 'text/html' } });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'NOT_FOUND');
  const asset = await fetch(`${base}/missing.png`, { headers: { Accept: 'image/png' } });
  assert.equal(asset.status, 404);
});

test('trusts forwarded headers only from a loopback proxy when asked', async (t) => {
  const { app } = await serveWithFrontend(t, { trustProxy: 'loopback' });
  assert.equal(app.get('trust proxy fn')('127.0.0.1', 0), true);
  assert.equal(app.get('trust proxy fn')('203.0.113.9', 0), false);
  const { app: plain } = await serveWithFrontend(t);
  assert.equal(plain.get('trust proxy fn')('127.0.0.1', 0), false);
});
