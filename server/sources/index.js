// Registry of source adapters. Each adapter module exports the same contract:
//   type: string                       ("plex" | "jellyfin" | "subsonic")
//   secretKeys: string[]                 config keys that must never be exposed
//   allowedArtPrefixes: string[]         pathname prefixes safe to proxy
//   authHeaders(cfg) | authParams(cfg)  header- or query-based auth
//   fetchSessions(cfg, fetchWithTimeout) -> normalized Plex-shaped tracks
//   resolveArtwork(thumb, cfg) -> { url, headers }
import path from "path";
import * as plex from "./plex.js";
import * as jellyfin from "./jellyfin.js";
import * as subsonic from "./subsonic.js";

export const sources = [plex, jellyfin, subsonic];

export const sourcesByType = new Map(sources.map((source) => [source.type, source]));

export function getSource(type) {
  // Accept any casing ("TYPE" values may arrive uppercase in user configs).
  return sourcesByType.get(String(type).trim().toLowerCase()) || null;
}

export const secretKeys = sources.flatMap((source) => source.secretKeys);

// Derive a source type from a config file name like "jellyfin.config.json".
// Falls back to "plex" so legacy files (e.g. plex.config.json or any other
// name) keep working with the default source type. Warns when the fallback
// is taken for an unrecognised stem, which is usually a misnamed file.
export function inferTypeFromConfigPath(filePath) {
  const stem = path.basename(String(filePath || ""))
    .replace(/\.config\.json$/i, "")
    .toLowerCase();
  if (sourcesByType.has(stem)) return stem;
  console.warn(
    `Config file "${path.basename(String(filePath || ""))}" has an unknown source type "${stem}"; falling back to "plex". Rename it or set "TYPE" in the file.`
  );
  return "plex";
}