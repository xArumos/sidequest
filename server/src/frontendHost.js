const path = require('node:path');
const express = require('express');
const helmet = require('helmet');

// The built frontend's own CSP (see server/README.md, "Frontend host CSP"), for when
// the API also serves frontend/dist on the same origin, e.g. behind the demo tunnel.
// The API keeps its own `default-src 'none'` policy; this one applies only to pages.
//
// - accounts.google.com/gsi: Google Identity Services script, button, and iframes.
// - images.igdb.com: game covers. lh3.googleusercontent.com: Google avatars.
// - *.steamstatic.com and steamcdn-a.akamaihd.net: Steam avatars and achievement icons.
// - form-action steamcommunity.com: "Connect Steam" posts to /api/steam/connect, which
//   redirects to Steam's OpenID page; browsers apply form-action to that redirect.
const FRONTEND_CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", 'https://accounts.google.com/gsi/client'],
  styleSrc: ["'self'", 'https://accounts.google.com/gsi/style'],
  frameSrc: ['https://accounts.google.com/gsi/'],
  connectSrc: ["'self'", 'https://accounts.google.com/gsi/'],
  imgSrc: [
    "'self'", 'data:', 'https://images.igdb.com', 'https://lh3.googleusercontent.com',
    'https://avatars.steamstatic.com', 'https://avatars.akamai.steamstatic.com',
    'https://cdn.akamai.steamstatic.com', 'https://steamcdn-a.akamaihd.net',
  ],
  fontSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'", 'https://steamcommunity.com'],
  frameAncestors: ["'none'"],
};

// Serves `dir` (a Vite build) for every non-/api path, with index.html as the
// fallback for client-side routes. Hashed files under assets/ are cached for a
// year; index.html is never cached, so a rebuild shows up on the next load.
function createFrontendHost(dir) {
  const root = path.resolve(dir);
  const index = path.join(root, 'index.html');
  const router = express.Router();
  const headers = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: FRONTEND_CSP },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    frameguard: { action: 'deny' },
  });
  const isApi = req => req.path === '/api' || req.path.startsWith('/api/');

  const files = express.static(root, {
    index: false,
    setHeaders: (response, file) => {
      const immutable = file.startsWith(path.join(root, 'assets') + path.sep);
      response.set('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });

  router.use((req, res, next) => (isApi(req) ? next() : headers(req, res, next)));
  router.use((req, res, next) => (isApi(req) ? next() : files(req, res, next)));
  router.get(/.*/, (req, res, next) => {
    if (isApi(req) || !req.accepts('html')) return next();
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(index, error => (error ? next(error) : undefined));
  });
  return router;
}

module.exports = { createFrontendHost, FRONTEND_CSP };
