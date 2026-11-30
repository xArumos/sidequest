# Hosted demo: Cloudflare Tunnel (#94)

The demo is served from one machine. A Cloudflare Tunnel gives it the public HTTPS address **https://sidequest.arumos.dev** without opening router ports. `cloudflared` makes an outgoing connection to Cloudflare, and Cloudflare forwards visitors through it to `127.0.0.1:5050`. It's free, and it's only up while `scripts/demo_up.sh` is running on that machine.

```
visitor ──HTTPS──► Cloudflare ──tunnel──► cloudflared ──► 127.0.0.1:5050  SideQuest API + built frontend
                                                                          (database sidequest_demo)
```

The API serves the production build of the frontend itself (`SERVE_FRONTEND_DIR`), so pages, `/api` and the Steam callback share one origin. The dev servers (API :5000, Vite :5173, database `sidequest_dev`) are untouched and can keep running.

## One-time setup (done by you; Claude never handles Cloudflare logins or credentials)

1. **Install `cloudflared`.** It's a system program.
   - CachyOS/Arch: `sudo pacman -S cloudflared`.
   - Elsewhere, follow developers.cloudflare.com → Cloudflare Tunnel → Downloads.
   - Check with `cloudflared --version`.
2. **Log in:** `cloudflared tunnel login`. A browser opens. Pick `arumos.dev`. This saves `~/.cloudflared/cert.pem`, outside the repo.
3. **Create the tunnel:** `cloudflared tunnel create sidequest-demo`. This prints the tunnel ID and writes `~/.cloudflared/<TUNNEL-ID>.json`. That file is the tunnel's password: never copy it into the repo or a chat.
4. **Route the hostname:** `cloudflared tunnel route dns sidequest-demo sidequest.arumos.dev`.
5. **Write the config:** `cp scripts/cloudflared/config.yml.example scripts/cloudflared/config.yml`, then fill in the tunnel ID and the full path of the `.json` file. `scripts/cloudflared/` is git-ignored except for the example.
6. **Google sign-in:** in Google Cloud Console → APIs & Services → Credentials → the OAuth web client named by `GOOGLE_CLIENT_ID`, add `https://sidequest.arumos.dev` to **Authorized JavaScript origins**. Without it the Google button fails on the hosted site; password sign-in still works.
7. **Steam** needs no registration. OpenID returns to `https://sidequest.arumos.dev/api/steam/callback`, which the same server answers.
8. **Seed the demo database** (it's reset on every run): `MONGODB_DB_NAME=sidequest_demo npm run seed:demo --prefix server`. Add `-- --from sidequest_dev` to copy the full catalog.

`.env` needs `SESSION_SECRET` (at least 32 characters). `demo_up.sh` overrides `PORT`, `MONGODB_DB_NAME`, `FRONTEND_ORIGIN`, `NODE_ENV` and the hosting settings for the demo process only, so `.env` keeps its development values.

## Each demo session

```bash
bash scripts/demo_up.sh               # MongoDB (if not running), frontend build, API on :5050, tunnel
bash scripts/demo_down.sh             # stop the tunnel and the demo API (MongoDB keeps running)
bash scripts/demo_down.sh --stop-db   # ... and stop MongoDB too
```

- `bash scripts/demo_up.sh --no-tunnel` is a local dry run at http://127.0.0.1:5050. It doesn't need cloudflared, and cookies aren't `Secure`, so it works over plain HTTP.
- `--no-build` reuses the last `frontend/dist`.
- Logs are in `.demo/api.log`, `.demo/tunnel.log` and `.demo/build.log` (git-ignored).

`demo_up.sh` stops before starting anything if:
- `.env` or `SESSION_SECRET` is missing;
- cloudflared or `scripts/cloudflared/config.yml` is missing (unless `--no-tunnel`);
- the demo is already running;
- something else holds port 5050.

Settings:
- `DEMO_PORT` (default 5050; also change `service:` in `config.yml`)
- `DEMO_ORIGIN` (default `https://sidequest.arumos.dev`)
- `DEMO_DB_NAME` (default `sidequest_demo`)

### Without a Cloudflare account

`bash scripts/tunnel.sh quick` prints a random `https://<words>.trycloudflare.com` URL that changes on every restart. The API checks every write's `Origin`, so start the demo with that URL first:

```bash
DEMO_ORIGIN=https://<words>.trycloudflare.com bash scripts/demo_up.sh --no-tunnel   # NODE_ENV stays development
```

Google sign-in won't work on a quick URL unless you add it to the OAuth client. Use named mode for the real demo.

## Security notes

- The demo process sets `NODE_ENV=production` (Secure session cookies) and `TRUST_PROXY=loopback`. Express trusts `X-Forwarded-*` only from cloudflared on the same machine, so `req.secure` and per-IP rate limits see the real visitor.
- Pages get their own Content-Security-Policy (`server/src/frontendHost.js`), allowing Google Identity Services, IGDB covers, and Steam avatars and icons. `form-action` includes `https://steamcommunity.com`, so "Connect Steam" can redirect to Steam. `/api` responses keep the strict `default-src 'none'` policy.
- The demo database holds only seeded accounts with a throwaway password. Anyone with the URL can register while the demo is up, so stop it after the presentation.
