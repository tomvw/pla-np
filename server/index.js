import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import crypto from "crypto";
import {
  APP_CONFIG_KEYS,
  LOG_LEVELS,
  normalizeSourceType,
  parsePositiveInteger,
  validateAppConfig,
  validateConfig,
} from "./config.js";
import { getSource, inferTypeFromConfigPath, secretKeys as ALL_SECRET_KEYS } from "./sources/index.js";
import { detectRasterImageContentType } from "./sources/util.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Frame-Options": "DENY",
  });
  next();
});
const PORT = parsePositiveInteger(process.env.PORT, 3000);

const DEFAULT_LOG_LEVEL = "info";
// Neutral name; PLEX_REQUEST_TIMEOUT_MS still honored as a legacy fallback.
const REQUEST_TIMEOUT_MS = parsePositiveInteger(
  process.env.REQUEST_TIMEOUT_MS ?? process.env.PLEX_REQUEST_TIMEOUT_MS,
  10000,
);
const ART_MAX_BYTES = parsePositiveInteger(process.env.ART_MAX_BYTES, 10 * 1024 * 1024);
const CACHE_ADMIN_TOKEN = process.env.CACHE_ADMIN_TOKEN || "";
const RASTER_ART_CONTENT_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function getLogLevel() {
  const configured = String(appConfig?.LOG_LEVEL ?? DEFAULT_LOG_LEVEL).toLowerCase();
  return Object.hasOwn(LOG_LEVELS, configured) ? configured : DEFAULT_LOG_LEVEL;
}

function log(level, message, details) {
  if (LOG_LEVELS[level] > LOG_LEVELS[getLogLevel()]) return;
  const prefix = `[${new Date().toISOString()}] ${level.toUpperCase()} ${message}`;
  const output = details === undefined ? prefix : `${prefix} ${JSON.stringify(details)}`;
  if (level === "error") console.error(output);
  else if (level === "warn") console.warn(output);
  else console.log(output);
}

function getSubsonicArtworkError(contentType, buffer) {
  if (!contentType.includes("json")) return null;
  let payload;
  try {
    payload = JSON.parse(buffer.toString("utf8"));
  } catch {
    return null;
  }
  const body = payload?.["subsonic-response"] ?? payload;
  const error = body?.error;
  if (!error) return null;
  return {
    code: String(error.code ?? ""),
    message: String(error.message ?? "unknown").slice(0, 200),
  };
}

// Image cache configuration (top-level so it's initialized once)
const CACHE_DIR = path.resolve(__dirname, "..", "cache", "art");
const CACHE_TTL = parsePositiveInteger(process.env.ART_CACHE_TTL_SECONDS, 24 * 3600); // seconds
const CACHE_MAX_BYTES = parsePositiveInteger(process.env.ART_CACHE_MAX_BYTES, 200 * 1024 * 1024);
let CACHE_HITS = 0;
let CACHE_MISSES = 0;
let CACHE_REQUESTS = 0;
let LAST_CLEANUP = null;
try {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
} catch (e) {
  log("error", "Failed to create artwork cache directory", { error: e.message });
}

// Cache cleanup function (removes expired files and enforces max size)
async function cleanupCache() {
  try {
    const files = await fs.promises.readdir(CACHE_DIR);
    const metas = [];
    let total = 0;
    for (const name of files) {
      if (!name.endsWith(".json")) continue;
      const metaPath = path.join(CACHE_DIR, name);
      try {
        const meta = JSON.parse(await fs.promises.readFile(metaPath, "utf8"));
        const dataPath = metaPath.replace(/\.json$/, "");
        const stat = await fs.promises.stat(dataPath).catch(() => null);
        if (!stat) {
          await fs.promises.unlink(metaPath).catch(() => {});
          continue;
        }
        metas.push({
          meta,
          metaPath,
          dataPath,
          mtime: meta.timestamp || stat.mtimeMs,
          size: stat.size,
        });
        total += stat.size;
      } catch (err) {
        await fs.promises.unlink(metaPath).catch(() => {});
      }
    }
    const now = Date.now();
    // remove expired
    for (const item of metas) {
      if (now - (item.meta.timestamp || 0) > CACHE_TTL * 1000) {
        await Promise.all([
          fs.promises.unlink(item.dataPath).catch(() => {}),
          fs.promises.unlink(item.metaPath).catch(() => {}),
        ]);
        total -= item.size;
      }
    }
    // enforce max size by deleting oldest
    const remaining = metas.filter(
      (item) => now - (item.meta.timestamp || 0) <= CACHE_TTL * 1000,
    );
    if (total > CACHE_MAX_BYTES) {
      remaining.sort(
        (a, b) => (a.meta.timestamp || 0) - (b.meta.timestamp || 0),
      );
      for (const item of remaining) {
        await Promise.all([
          fs.promises.unlink(item.dataPath).catch(() => {}),
          fs.promises.unlink(item.metaPath).catch(() => {}),
        ]);
        total -= item.size;
        if (total <= CACHE_MAX_BYTES) break;
      }
    }
  } catch (err) {
    log("warn", "Cache cleanup failed", { error: err.message });
  }
  LAST_CLEANUP = Date.now();
}
// schedule cleanup (hourly)
setInterval(cleanupCache, 60 * 60 * 1000);
cleanupCache().catch(() => {});

// Load source configs from config/*.config.json (kept out of frontend).
// Each file holds one source (type inferred from the file name when absent);
// every file is validated independently so one bad source can't break the rest.
const CONFIG_DIR = path.resolve(__dirname, "..", "config");
const CONFIG_FILE_RE = /\.config\.json$/i;
// Global app settings (LOG_LEVEL, ARTIST_DISPLAY, SHOW_* flags, LOW_POWER_MODE,
// IMAGE_CACHE_ENABLED) live in config/app.config.json. Per-server files hold
// connection-only settings; any global keys found in them are stripped on load.
const APP_CONFIG_FILE_NAME = "app.config.json";
let config = {};
let appConfig = {};
let appConfigErrors = [];
let configErrors = [];
let sources = [];
let configSignature = "";

function isImageCacheEnabled() {
  return appConfig.IMAGE_CACHE_ENABLED === undefined
    ? true
    : Boolean(appConfig.IMAGE_CACHE_ENABLED);
}

function loadSourceConfigs() {
  const loaded = [];
  let fileNames = [];
  try {
    fileNames = fs.readdirSync(CONFIG_DIR);
  } catch {
    fileNames = [];
  }
  const app = loadAppConfigFile();
  appConfig = app.parsed;
  appConfigErrors = app.errors.map((error) => ({ name: APP_CONFIG_FILE_NAME, error }));

  for (const fileName of fileNames.sort()) {
    if (fileName.toLowerCase() === APP_CONFIG_FILE_NAME) continue;
    if (!CONFIG_FILE_RE.test(fileName)) continue;
    const filePath = path.join(CONFIG_DIR, fileName);
    const inferredType = inferTypeFromConfigPath(filePath);
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) || {};
      // Global app keys belong in config/app.config.json only; strip them so a
      // per-server file cannot override app-wide settings.
      for (const key of APP_CONFIG_KEYS) {
        if (parsed[key] !== undefined) {
          delete parsed[key];
          console.warn(`Ignoring "${key}" in ${fileName}; set it in ${APP_CONFIG_FILE_NAME} instead.`);
        }
      }
      // Uppercase "TYPE" is the normalized spelling; map it onto the lowercase
      // key so the rest of the loader (and validateConfig) stays uniform.
      if (parsed.TYPE !== undefined && parsed.type === undefined) {
        parsed.type = normalizeSourceType(parsed.TYPE);
      }
      if (parsed.type === undefined || parsed.type === null) parsed.type = inferredType;
      const errors = validateConfig(parsed);
      loaded.push({
        type: parsed.type,
        name: fileName,
        cfg: parsed,
        errors,
        signature: `${fileName}:${crypto.createHash("sha256").update(raw).digest("hex").slice(0, 12)}`,
      });
    } catch (err) {
      log("error", "Failed to load server config", { error: err.message, path: filePath });
      loaded.push({
        type: inferredType,
        name: fileName,
        cfg: {},
        errors: ["Failed to parse config file"],
        signature: "",
      });
    }
  }
  sources = loaded;
  const primary = loaded.find((entry) => entry.errors.length === 0);
  config = primary ? primary.cfg : {};
  configErrors = [
    ...appConfigErrors.map((entry) => `${entry.name}: ${entry.error}`),
    ...loaded.flatMap((entry) =>
      entry.errors.map((error) => `${entry.name}: ${error}`),
    ),
  ];
  configSignature = loaded
    .map((entry) => entry.signature)
    .filter(Boolean)
    .sort()
    .join("|");
  log("info", "Loaded server config", {
    sources: loaded.map((entry) => ({ type: entry.type, name: entry.name, errors: entry.errors.length })),
    logLevel: getLogLevel(),
    configErrors,
  });
}

// Reads the global app config (config/app.config.json). Falls back to the
// built-in defaults (empty object) when the file is missing or invalid.
function loadAppConfigFile() {
  const filePath = path.join(CONFIG_DIR, APP_CONFIG_FILE_NAME);
  let parsed = {};
  let errors = [];

  try {
    const raw = fs.readFileSync(filePath, "utf8");
    parsed = JSON.parse(raw) || {};
    errors = validateAppConfig(parsed);
    if (errors.length) {
      console.error(`Global app config is invalid; using defaults: ${errors.join("; ")}`);
      parsed = {};
    }
  } catch (err) {
    if (fs.existsSync(filePath)) {
      errors = ["Failed to parse app.config.json"];
      console.error("Failed to parse config/app.config.json:", err.message);
      parsed = {};
    }
  }

  return { parsed, errors };
}

// Cheap freshness check: re-reads only when the set of config files changes
// (name, mtime, or size). Called per request, so edits hot-reload promptly.
function configDirSignature() {
  try {
    return fs
      .readdirSync(CONFIG_DIR)
      .filter((fileName) => CONFIG_FILE_RE.test(fileName))
      .sort()
      .map((fileName) => {
        const stat = fs.statSync(path.join(CONFIG_DIR, fileName));
        return `${fileName}:${stat.mtimeMs}:${stat.size}`;
      })
      .join("|");
  } catch {
    return "";
  }
}

function ensureFreshConfig() {
  const signature = configDirSignature();
  if (signature !== configSignature) {
    log("info", "Config changed; reloading source configs");
    loadSourceConfigs();
  }
}

function activeSources() {
  return sources.filter((entry) => entry.errors.length === 0);
}

function normalizedFilterValues(values) {
  return Array.isArray(values)
    ? values.map((value) => String(value).toLowerCase().trim()).filter(Boolean)
    : [];
}

function firstNestedValue(item, key) {
  const value = item?.[key];
  return Array.isArray(value) ? value[0] : value;
}

function sessionMatchesFilters(session, cfg = config) {
  const players = normalizedFilterValues(cfg.PLAYERS);
  const users = normalizedFilterValues(cfg.USERS);
  const libraries = normalizedFilterValues(cfg.LIBRARIES);
  const player = String(firstNestedValue(session?.Player, "title") || "").toLowerCase().trim();
  const user = String(firstNestedValue(session?.User, "title") || "").toLowerCase().trim();
  const library = String(session?.librarySectionTitle || "").toLowerCase().trim();

  return (
    (!players.length || players.includes(player)) &&
    (!users.length || users.includes(user)) &&
    (!libraries.length || libraries.includes(library))
  );
}

function filterSessionPayload(payload, cfg) {
  if (!payload || typeof payload !== "object" || !payload.MediaContainer) {
    return payload;
  }
  const metadata = payload.MediaContainer.Metadata;
  if (!Array.isArray(metadata)) return payload;

  return {
    ...payload,
    MediaContainer: {
      ...payload.MediaContainer,
      Metadata: metadata.filter((track) => sessionMatchesFilters(track, cfg)),
    },
  };
}

async function fetchWithTimeout(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function readLimitedBody(response, maxBytes) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("Artwork response is too large");
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) throw new Error("Artwork response is too large");
    return buffer;
  }
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("Artwork response is too large");
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function requireCacheAdmin(req, res, next) {
  if (!CACHE_ADMIN_TOKEN) return res.status(404).send("Not found");
  const authorization = req.get("authorization") || "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : req.get("x-cache-admin-token");
  if (token !== CACHE_ADMIN_TOKEN) return res.status(401).send("Unauthorized");
  next();
}

// initial load; configs are also re-read on demand (see ensureFreshConfig)
loadSourceConfigs();

// Serve built frontend
const distPath = path.resolve(__dirname, "..", "dist");
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
}

// API: return public config (secrets stripped for every known source type)
app.get("/api/config", (req, res) => {
  ensureFreshConfig();
  if (!activeSources().length) {
    return res
      .status(503)
      .json({ error: "Invalid source configuration", details: configErrors });
  }
  const secretKeySet = new Set(ALL_SECRET_KEYS);
  // App-wide display settings come from the global app config; per-server
  // files are connection-only (global keys are stripped on load).
  const publicCfg = { ...config, ...appConfig };
  for (const key of secretKeySet) delete publicCfg[key];
  res.json({
    CONFIG_VERSION: publicCfg.CONFIG_VERSION,
    SHOW_USERNAME: publicCfg.SHOW_USERNAME,
    SHOW_PROGRESS: publicCfg.SHOW_PROGRESS,
    SHOW_MEDIAINFO: publicCfg.SHOW_MEDIAINFO,
    SHOW_CLIENTINFO: publicCfg.SHOW_CLIENTINFO,
    LOW_POWER_MODE: publicCfg.LOW_POWER_MODE,
    LOG_LEVEL: getLogLevel(),
    ARTIST_DISPLAY: publicCfg.ARTIST_DISPLAY,
    PLAYERS: publicCfg.PLAYERS || [],
    USERS: publicCfg.USERS || [],
    LIBRARIES: publicCfg.LIBRARIES || [],
  });
});

// API: merge now-playing tracks from every valid source config into one
// Plex-shaped payload (server-side, so tokens never reach the browser).
app.get("/api/sessions", async (req, res) => {
  ensureFreshConfig();
  const active = activeSources();
  if (!active.length) {
    log("error", "Cannot fetch sessions: no valid source configuration", {
      configErrors,
    });
    return res
      .status(503)
      .json({ error: "Source config not available", details: configErrors });
  }
  const startedAt = Date.now();
  const errors = [];
  const tracks = [];
  await Promise.all(
    active.map(async (entry) => {
      try {
        log("debug", "Requesting sessions", { source: entry.name });
        const sourceTracks = await getSource(entry.type).fetchSessions(
          entry.cfg,
          fetchWithTimeout,
        );
        for (const track of sourceTracks) {
          if (!sessionMatchesFilters(track, entry.cfg)) continue;
          tracks.push({
            ...track,
            sourceType: entry.type,
            sourceServer: entry.name,
          });
        }
      } catch (err) {
        errors.push(`${entry.name}: ${err.message}`);
        log("warn", "Source session fetch failed", {
          source: entry.name,
          error: err.message,
          durationMs: Date.now() - startedAt,
        });
      }
    }),
  );
  if (!tracks.length && errors.length) {
    return res.status(502).send("Failed to fetch sessions");
  }
  log("debug", "Sessions request succeeded", {
    sources: active.length,
    tracks: tracks.length,
    durationMs: Date.now() - startedAt,
  });
  res.json({ MediaContainer: { size: tracks.length, Metadata: tracks } });
});

// API: proxy artwork/thumbs so credentials are not exposed to clients
app.get("/api/art", async (req, res) => {
  ensureFreshConfig();
  const thumb = req.query.thumb;
  if (!thumb) return res.status(400).send("Missing thumb");
  if (!activeSources().length) {
    log("error", "Cannot fetch artwork: no valid source configuration", {
      configErrors,
    });
    return res
      .status(503)
      .json({ error: "Source config not available", details: configErrors });
  }
  CACHE_REQUESTS++;

  try {
    // Delegate path validation and auth to the first source adapter that
    // recognizes the artwork path (first match wins).
    let resolved = null;
    for (const entry of activeSources()) {
      try {
        resolved = getSource(entry.type).resolveArtwork(thumb, entry.cfg);
        break;
      } catch {
        // Not this source's artwork path; try the next adapter.
      }
    }
    if (!resolved) return res.status(400).send("Unsupported artwork path");
    const targetUrl = resolved.url.toString();
    const keyStr = resolved.cacheKey || targetUrl;

    const hash = crypto.createHash("sha256").update(keyStr).digest("hex");
    const dataPath = path.join(CACHE_DIR, hash);
    const metaPath = dataPath + ".json";
    const cacheEnabled = isImageCacheEnabled();

    // Try cache hit
    if (cacheEnabled) {
      try {
        const metaRaw = await fs.promises
          .readFile(metaPath, "utf8")
          .catch(() => null);
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          const cachedContentType = String(meta.contentType || "image/jpeg")
            .split(";", 1)[0]
            .trim()
            .toLowerCase();
          if (
            RASTER_ART_CONTENT_TYPES.has(cachedContentType) &&
            Date.now() - (meta.timestamp || 0) <= CACHE_TTL * 1000
          ) {
            const stat = await fs.promises.stat(dataPath).catch(() => null);
            if (stat) {
              CACHE_HITS++;
              res.set("content-type", cachedContentType);
              res.set("content-disposition", "inline");
              res.set(
                "cache-control",
                `public, max-age=${Math.min(CACHE_TTL, 86400)}`,
              );
              return res.sendFile(dataPath);
            }
          } else {
            // expired
            await Promise.all([
              fs.promises.unlink(dataPath).catch(() => {}),
              fs.promises.unlink(metaPath).catch(() => {}),
            ]);
          }
        }
      } catch (err) {
        log("warn", "Cache read failed", { error: err.message });
      }
    }

    // Miss: fetch from the source server and cache when enabled
    CACHE_MISSES++;
    const proxied = await fetchWithTimeout(targetUrl, {
      redirect: "error",
      headers: resolved.headers,
    });
    if (!proxied.ok) {
      log("warn", "Source artwork request failed", { status: proxied.status });
      return res.status(502).send("Failed to fetch art");
    }
    const upstreamContentType = (proxied.headers.get("content-type") || "unknown")
      .split(";", 1)[0]
      .trim()
      .toLowerCase();
    const buffer = await readLimitedBody(proxied, ART_MAX_BYTES);
    const contentType = detectRasterImageContentType(buffer);
    if (!contentType) {
      log("warn", "Source returned a non-image artwork response", {
        contentType: upstreamContentType,
        bytes: buffer.length,
        subsonicError: getSubsonicArtworkError(upstreamContentType, buffer),
      });
      return res.status(502).send("Source returned a non-image artwork response");
    }

    if (cacheEnabled) {
      const tempSuffix = `${process.pid}.${crypto.randomUUID()}`;
      const dataTempPath = `${dataPath}.${tempSuffix}.tmp`;
      const metaTempPath = `${metaPath}.${tempSuffix}.tmp`;
      const meta = { timestamp: Date.now(), contentType, size: buffer.length };
      try {
        await fs.promises.writeFile(dataTempPath, buffer);
        await fs.promises.rename(dataTempPath, dataPath);
        await fs.promises.writeFile(metaTempPath, JSON.stringify(meta));
        await fs.promises.rename(metaTempPath, metaPath);
      } finally {
        await Promise.all([
          fs.promises.unlink(dataTempPath).catch(() => {}),
          fs.promises.unlink(metaTempPath).catch(() => {}),
        ]);
      }
    }

    res.set("content-type", contentType);
    res.set("content-disposition", "inline");
    res.set(
      "cache-control",
      cacheEnabled
        ? `public, max-age=${Math.min(CACHE_TTL, 86400)}`
        : "no-store",
    );
    res.send(buffer);
  } catch (err) {
    log("error", "Error fetching artwork", { error: err.message });
    res.status(502).send("Failed to fetch art");
  }
});

// Cache stats endpoint
app.get("/api/cache-stats", requireCacheAdmin, async (req, res) => {
  try {
    const files = await fs.promises.readdir(CACHE_DIR);
    let total = 0;
    let count = 0;
    let oldest = Infinity;
    let newest = 0;
    const top = [];
    for (const name of files) {
      if (!name.endsWith(".json")) continue;
      const metaPath = path.join(CACHE_DIR, name);
      try {
        const meta = JSON.parse(await fs.promises.readFile(metaPath, "utf8"));
        const dataPath = metaPath.replace(/\.json$/, "");
        const stat = await fs.promises.stat(dataPath).catch(() => null);
        if (!stat) continue;
        total += stat.size;
        count += 1;
        const ts = meta.timestamp || stat.mtimeMs;
        if (ts < oldest) oldest = ts;
        if (ts > newest) newest = ts;
        top.push({
          key: name.replace(/\.json$/, ""),
          size: stat.size,
          timestamp: ts,
        });
      } catch (err) {
        // ignore
      }
    }
    top.sort((a, b) => b.size - a.size);
    const largest = top.slice(0, 10);
    const hitRate =
      CACHE_HITS + CACHE_MISSES > 0
        ? CACHE_HITS / (CACHE_HITS + CACHE_MISSES)
        : null;
    res.json({
      enabled: isImageCacheEnabled(),
      hits: CACHE_HITS,
      misses: CACHE_MISSES,
      requests: CACHE_REQUESTS,
      hitRate,
      totalBytes: total,
      fileCount: count,
      oldest: isFinite(oldest) ? oldest : null,
      newest: newest || null,
      largest,
    });
  } catch (err) {
    res.status(500).json({ error: "failed" });
  }
});

// Clear the cache (POST). Optional query `reset=true` to reset hit/miss/request counters.
app.post("/api/cache-clear", requireCacheAdmin, async (req, res) => {
  try {
    const files = await fs.promises.readdir(CACHE_DIR);
    let freed = 0;
    let removed = 0;
    for (const name of files) {
      if (name.endsWith(".json")) {
        const metaPath = path.join(CACHE_DIR, name);
        const dataPath = metaPath.replace(/\.json$/, "");
        const stat = await fs.promises.stat(dataPath).catch(() => null);
        if (stat) freed += stat.size;
        await Promise.all([
          fs.promises.unlink(dataPath).catch(() => {}),
          fs.promises.unlink(metaPath).catch(() => {}),
        ]);
        removed += 1;
      }
    }
    if (req.query.reset === "true") {
      CACHE_HITS = 0;
      CACHE_MISSES = 0;
      CACHE_REQUESTS = 0;
    }
    LAST_CLEANUP = Date.now();
    res.json({ removed, freedBytes: freed });
  } catch (err) {
    res.status(500).json({ error: "failed" });
  }
});

app.get("/api/health", (req, res) => {
  ensureFreshConfig();
  if (!activeSources().length) {
    return res.status(503).json({ status: "unhealthy", details: configErrors });
  }
  res.json({
    status: "ok",
    sources: sources.map((entry) => ({
      type: entry.type,
      name: entry.name,
      valid: entry.errors.length === 0,
    })),
    app: {
      name: APP_CONFIG_FILE_NAME,
      valid: appConfigErrors.length === 0,
      errors: appConfigErrors.map((entry) => entry.error),
    },
  });
});

// Fallback to index.html for SPA routes (but don't catch API routes).
// Express 5 requires named wildcards; `/{*splat}` also matches `/`.
app.get("/{*splat}", (req, res) => {
  if (req.path && req.path.startsWith("/api/"))
    return res.status(404).send("Not found");
  const indexPath = path.resolve(distPath, "index.html");
  if (fs.existsSync(indexPath)) return res.sendFile(indexPath);
  res.status(404).send("Not found");
});

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  app.listen(PORT, () => {
  log("info", "Server listening", { port: PORT, logLevel: getLogLevel() });
  });
}

export { app, filterSessionPayload, readLimitedBody };
