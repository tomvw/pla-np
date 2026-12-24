# pla-np

A lightweight multi-server “Now Playing” display for music built with Svelte. Supports Plex, Jellyfin, and any Subsonic-compatible server (Navidrome, Gonic, Airsonic, etc.).

The project was vibe-coded with AI assistance. It is shared transparently as an experimental personal project; review and adapt the configuration and deployment setup for your own environment.

## Features

- Responsive layouts from 480p to 4K
- Portrait and landscape modes
- Multi-session slideshow for active players
- Filtering by player, user, and library
- Optional progress, media, and client information
- Low-power mode
- Server-side artwork caching

## Security and network exposure

pla-np is intended for a trusted local network or VPN. Its main API endpoints are intentionally unauthenticated and expose now-playing metadata from every configured Plex, Jellyfin, or Subsonic source to anyone who can reach the service.

Exposing the app directly to the public internet is at your own risk. If it must be reachable beyond your private network, use HTTPS and put it behind an authenticated reverse proxy or private access network. Do not expose the Node port directly without understanding this risk.

## Quick start with Docker

Create `config/app.config.json` from [`config/app.config.json.example`](config/app.config.json.example) for your shared display settings (optional — built-in defaults apply when omitted), and one connection config per source you use, e.g. create `config/plex.config.json` from [`config/plex.config.json.example`](config/plex.config.json.example) and set your Plex URL and token. The mounted `config/` directory can hold any number of `*.config.json` files; see [Configuration](#configuration) for details.

Run the published image:

```bash
docker run -d \
  --name pla-np \
  -p 3000:3000 \
  -v /path/to/config:/app/config:ro \
  -v pla-np-art-cache:/app/cache/art \
  --restart unless-stopped \
  ghcr.io/tomvw/pla-np:latest
```

Or use Docker Compose:

```yaml
services:
  pla-np:
    image: ghcr.io/tomvw/pla-np:latest
    container_name: pla-np
    ports:
      - "3000:3000"
    volumes:
      - /path/to/config:/app/config:ro
      - pla-np-art-cache:/app/cache/art
    restart: unless-stopped
volumes:
  pla-np-art-cache:
```

The app will be available at `http://localhost:3000`.
Edits to `*.config.json` files in the mounted `config/` directory are detected automatically; the display refreshes within about 15 seconds.

## Configuration

pla-np splits configuration into two kinds of files in the `config/` directory:

- **One global app config** (`config/app.config.json`) holding display and behaviour settings shared by every source (`LOG_LEVEL`, `ARTIST_DISPLAY`, `SHOW_*` flags, `LOW_POWER_MODE`, `IMAGE_CACHE_ENABLED`).
- **One connection config per source** holding only how to reach that server (`TYPE`, URL/token or user credentials, and the `PLAYERS`/`USERS`/`LIBRARIES` filters). The source type is inferred from the file name (`plex.config.json`, `jellyfin.config.json`, `subsonic.config.json`) or set explicitly with an uppercase `"TYPE"` key (legacy lowercase `"type"` still works). Any file matching `*.config.json` other than `app.config.json` is loaded and validated independently, so a broken source never takes the others down. Global keys accidentally left in a per-source file are stripped with a warning. All sources are merged into a single now-playing list for the frontend.

Create the app config and one file per source you use:

```bash
cp config/app.config.json.example config/app.config.json
cp config/plex.config.json.example config/plex.config.json
cp config/jellyfin.config.json.example config/jellyfin.config.json
cp config/subsonic.config.json.example config/subsonic.config.json
```

Example global app config (`config/app.config.json`; this is a sample, not a required complete file):

```json
{
  "LOG_LEVEL": "info",
  "ARTIST_DISPLAY": "both",
  "SHOW_USERNAME": true,
  "SHOW_MEDIAINFO": true,
  "SHOW_CLIENTINFO": true,
  "SHOW_PROGRESS": false,
  "LOW_POWER_MODE": false,
  "IMAGE_CACHE_ENABLED": true
}
```

Example Plex connection config (`config/plex.config.json`):

```json
{
  "TYPE": "plex",
  "PLEX_URL": "http://your.plex.url",
  "PLEX_TOKEN": "your-plex-token",
  "PLAYERS": ["raspberrypi", "android"],
  "USERS": ["bob", "jane"],
  "LIBRARIES": ["music", "chiptunes"]
}
```

| Option | Files | Values | Description |
| :-- | :-- | :-- | :-- |
| `TYPE` | per-source | `plex`, `jellyfin`, `subsonic` (case-insensitive) | Source type; optional when the file name already identifies it. |
| `PLAYERS` | per-source | string array | Players to include; an empty array disables this filter. |
| `USERS` | per-source | string array | Users to include; an empty array disables this filter. |
| `LIBRARIES` | per-source | string array | Libraries to include; an empty array disables this filter. Jellyfin resolves the library through the playing item's ancestors; ignored for Subsonic because its now-playing API does not provide library identity. |
| `LOG_LEVEL` | app | `silent`, `error`, `warn`, `info`, `debug` | Server and browser logging level. |
| `ARTIST_DISPLAY` | app | `track`, `album`, `both` | Artist information to display. |
| `SHOW_USERNAME` | app | boolean | Show usernames in client information. |
| `SHOW_MEDIAINFO` | app | boolean | Show codec, sampling rate, bit depth, and bitrate. |
| `SHOW_CLIENTINFO` | app | boolean | Show player, device, and user information. |
| `SHOW_PROGRESS` | app | boolean | Show track progress and elapsed time. |
| `LOW_POWER_MODE` | app | boolean | Reduce animation and refresh work; use blurred fallback art for the background. |
| `IMAGE_CACHE_ENABLED` | app | boolean | Enable the server-side artwork cache. |

Connection configs use the same shared filters. Their source-specific keys are:

| Option | Files | Values | Description |
| :-- | :-- | :-- | :-- |
| `PLEX_URL` | per-source | URL | URL of the Plex Media Server. |
| `PLEX_TOKEN` | per-source | string | Plex authentication token, sent as `X-Plex-Token`. See [Plex's guide to finding an authentication token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/). |
| `JELLYFIN_URL` | per-source | URL | URL of the Jellyfin server. |
| `JELLYFIN_TOKEN` | per-source | string | Jellyfin API key (Dashboard → Advanced → API Keys). Sent as `Authorization: MediaBrowser Token="<key>"` (and `X-Emby-Token` for older servers). |
| `SUBSONIC_URL` | per-source | URL | URL of the Subsonic-compatible server. |
| `SUBSONIC_API_KEY` | per-source | string | Optional; API-key authentication support depends on the Subsonic server implementation. When supported and set, it is sent as the OpenSubsonic `apiKey` query parameter, and username/password parameters are not sent. |
| `SUBSONIC_USER` + `SUBSONIC_PASSWORD` | per-source | strings | Required when `SUBSONIC_API_KEY` is not set. Authenticates with the OpenSubsonic token scheme: `t` is MD5 of the password plus a random salt, sent alongside `u` and `s`. |

`/api/health` reports the state of the global app config and every loaded source:

```json
{ "status": "ok", "app": { "name": "app.config.json", "valid": true, "errors": [] }, "sources": [{ "type": "jellyfin", "name": "jellyfin.config.json", "valid": true }] }
```

Config precedence: the global app config is the only place shared display and behaviour keys (`LOG_LEVEL`, `ARTIST_DISPLAY`, `SHOW_*`, `LOW_POWER_MODE`, `IMAGE_CACHE_ENABLED`) are read from. If a per-source file contains any of them, the loader strips the keys and logs a warning, so a source can never override app-wide settings. Source credentials, URLs, and filters come from files in `config/`; there is no environment-variable override for those JSON settings. Separate runtime operational variables are listed under [Server environment variables](#server-environment-variables). All real config files (`config/*.json`, including `app.config.json`) are git-ignored — only the `*.config.json.example` templates are committed.

Configuration is kept server-side. Tokens or passwords are not sent to the browser. Changes are detected automatically while the server is running.

## Artwork cache

Artwork is cached on the server by default. Cached files expire after the configured TTL and are removed during cache reads or periodic cleanup.

Set `IMAGE_CACHE_ENABLED` to `false` to disable caching. With caching disabled, artwork responses use `Cache-Control: no-store`.

### Cache administration

Cache administration is disabled unless `CACHE_ADMIN_TOKEN` is set. When it is configured, use a long random secret and send it as a Bearer token:

```bash
export CACHE_ADMIN_TOKEN="replace-with-a-long-random-secret"

curl -H "Authorization: Bearer $CACHE_ADMIN_TOKEN" \
  http://localhost:3000/api/cache-stats

curl -X POST -H "Authorization: Bearer $CACHE_ADMIN_TOKEN" \
  http://localhost:3000/api/cache-clear
```

Add `?reset=true` to `/api/cache-clear` to reset cache counters as well.

Treat `CACHE_ADMIN_TOKEN` like a password. Do not put it in source JSON configuration, frontend code, URLs, or publicly accessible images. Use HTTPS or a trusted private network when sending it over a network.

### Server environment variables

| Variable | Default | Description |
| :-- | --: | :-- |
| `PORT` | `3000` | TCP port used by the application. |
| `REQUEST_TIMEOUT_MS` | `10000` | Timeout for source session and artwork requests (`PLEX_REQUEST_TIMEOUT_MS` is still accepted). |
| `ART_MAX_BYTES` | `10485760` | Maximum size of one artwork response, in bytes. |
| `ART_CACHE_TTL_SECONDS` | `86400` | Artwork cache lifetime, in seconds. |
| `ART_CACHE_MAX_BYTES` | `209715200` | Maximum total artwork cache size, in bytes. |
| `CACHE_ADMIN_TOKEN` | unset | Enables cache administration endpoints. |
| `NODE_OPTIONS` | `--max-old-space-size=64 --max-semi-space-size=4` | V8 memory budget used by the container image. Override only if this app has unusually large session payloads. |

The published image caps Node's V8 heap at 64 MiB. This suits the normal now-playing workload while leaving room for the operating system and network buffers. It does not cap image-download buffers: lower `ART_MAX_BYTES` as well when a strict container memory limit is required. For example:

```yaml
services:
  pla-np:
    mem_limit: 128m
    environment:
      ART_MAX_BYTES: 2097152
```

For Docker Compose, pass the admin token through the environment rather than storing it in the image:

```yaml
services:
  pla-np:
    environment:
      CACHE_ADMIN_TOKEN: ${CACHE_ADMIN_TOKEN}
```

## Running from source

Requirements:

- Node `26.x` (`>=26.0.0 <27`, matching `package.json`; Docker builds currently
  use Node `26.12.1`)
- npm `11.19.0`

Install dependencies, build the frontend, and start the server:

```bash
npm ci
npm run build
npm start
```

Create the config files in `config/` first — see [Configuration](#configuration) above.

For development with Vite:

```bash
npm run dev
```

Useful checks:

```bash
npm test
npm run check
npm run build
```

## Screenshots

![Landscape](/src/assets/images/landscape.png "Landscape")

![Portrait](/src/assets/images/portrait.png "Portrait")

![Minimal](/src/assets/images/minimal.png "Minimal")

![Low-power](/src/assets/images/lowpower.png "Low-power")
