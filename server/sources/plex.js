// Plex source adapter: fetches /status/sessions and normalizes to the
// Plex-shaped payload the frontend already consumes (pass-through).
import { trimBaseUrl, validateArtworkThumb, matchesArtPrefix } from "./util.js";

export const type = "plex";
export const secretKeys = ["PLEX_TOKEN"];
export const allowedArtPrefixes = ["/library/metadata/", "/photo/:/transcode"];

export function authHeaders(cfg) {
  return {
    "X-Plex-Token": cfg.PLEX_TOKEN,
    "X-Plex-Product": "pla-np",
    "X-Plex-Client-Identifier": "pla-np",
    "X-Plex-Pms-Api-Version": "1.2.0",
  };
}

export async function fetchSessions(cfg, fetchWithTimeout) {
  const url = `${trimBaseUrl(cfg.PLEX_URL)}/status/sessions`;
  const response = await fetchWithTimeout(url, {
    headers: { Accept: "application/json", ...authHeaders(cfg) },
  });
  if (!response.ok) {
    throw new Error(`Plex sessions request failed with status ${response.status}`);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Plex returned invalid session data");
  }
  const tracks = payload?.MediaContainer?.Metadata ?? [];
  return Array.isArray(tracks) ? tracks : [];
}

// Returns { url: URL, headers } for an allowed artwork thumb.
export function resolveArtwork(thumb, cfg) {
  validateArtworkThumb(thumb);
  const target = new URL(thumb, cfg.PLEX_URL);
  if (!matchesArtPrefix(target.pathname, allowedArtPrefixes)) {
    throw new Error("Unsupported artwork path");
  }
  target.searchParams.delete("X-Plex-Token");
  return { url: target, headers: { Accept: "image/*,*/*", ...authHeaders(cfg) } };
}