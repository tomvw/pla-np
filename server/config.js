import crypto from "crypto";
import fs from "fs";
import path from "path";

export const LOG_LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

const OPTIONAL_BOOLEAN_KEYS = [
  "SHOW_USERNAME",
  "SHOW_PROGRESS",
  "SHOW_MEDIAINFO",
  "SHOW_CLIENTINFO",
  "LOW_POWER_MODE",
  "IMAGE_CACHE_ENABLED",
];

const OPTIONAL_LIST_KEYS = ["PLAYERS", "USERS", "LIBRARIES"];

export const SOURCE_TYPES = ["plex", "jellyfin", "subsonic"];

export function configDirectorySignature(directory) {
  return fs
    .readdirSync(directory)
    .filter((fileName) => /\.config\.json$/i.test(fileName))
    .sort()
    .map((fileName) => {
      const contents = fs.readFileSync(path.join(directory, fileName));
      const digest = crypto.createHash("sha256").update(contents).digest("hex");
      return `${fileName}:${digest}`;
    })
    .join("|");
}

// Keys that belong in the global app config (config/app.config.json) rather
// than per-source connection configs.
export const APP_CONFIG_KEYS = [
  "LOG_LEVEL",
  "ARTIST_DISPLAY",
  ...OPTIONAL_BOOLEAN_KEYS,
];

// Normalize a source type from either a "TYPE" (preferred) or legacy "type"
// key, case-insensitively. Returns the lowercased type or null.
export function normalizeSourceType(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return SOURCE_TYPES.includes(normalized) ? normalized : null;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

function checkUrl(errors, value, name) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`${name} must be a non-empty string`);
  } else {
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol)) errors.push(`${name} must use http or https`);
    } catch {
      errors.push(`${name} must be a valid URL`);
    }
  }
}

function validateSource(errors, config, type) {
  if (type === "plex") {
    checkUrl(errors, config.PLEX_URL, "PLEX_URL");
    if (!isNonEmptyString(config.PLEX_TOKEN)) {
      errors.push("PLEX_TOKEN must be a non-empty string");
    }
    return;
  }

  if (type === "jellyfin") {
    checkUrl(errors, config.JELLYFIN_URL, "JELLYFIN_URL");
    if (!isNonEmptyString(config.JELLYFIN_TOKEN)) {
      errors.push("JELLYFIN_TOKEN must be a non-empty string");
    }
    return;
  }

  if (type === "subsonic") {
    checkUrl(errors, config.SUBSONIC_URL, "SUBSONIC_URL");
    if (!isNonEmptyString(config.SUBSONIC_API_KEY)) {
      if (!isNonEmptyString(config.SUBSONIC_USER)) {
        errors.push("SUBSONIC_USER must be a non-empty string");
      }
      if (!isNonEmptyString(config.SUBSONIC_PASSWORD)) {
        errors.push("SUBSONIC_PASSWORD must be a non-empty string");
      }
    }
  }
}

export function validateConfig(value) {
  const errors = [];
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};

  const hasTypeKey = config.TYPE !== undefined || config.type !== undefined;
  const type = normalizeSourceType(config.TYPE ?? config.type);
  if (hasTypeKey && type === null) {
    errors.push(`TYPE must be one of: ${SOURCE_TYPES.map((t) => t.toUpperCase()).join(", ")}`);
  } else {
    validateSource(errors, config, type ?? "plex");
  }
  for (const key of OPTIONAL_LIST_KEYS) {
    if (config[key] !== undefined && !Array.isArray(config[key])) errors.push(`${key} must be an array`);
    if (Array.isArray(config[key]) && config[key].some((item) => typeof item !== "string")) errors.push(`${key} must contain only strings`);
  }
  return errors;
}

export function validateAppConfig(value) {
  const errors = [];
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};

  if (config.LOG_LEVEL !== undefined && !Object.hasOwn(LOG_LEVELS, String(config.LOG_LEVEL).toLowerCase())) {
    errors.push("LOG_LEVEL is invalid");
  }
  if (config.ARTIST_DISPLAY !== undefined && !["track", "album", "both"].includes(config.ARTIST_DISPLAY)) {
    errors.push("ARTIST_DISPLAY must be track, album, or both");
  }
  for (const key of OPTIONAL_BOOLEAN_KEYS) {
    if (config[key] !== undefined && typeof config[key] !== "boolean") errors.push(`${key} must be boolean`);
  }
  return errors;
}

export function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
