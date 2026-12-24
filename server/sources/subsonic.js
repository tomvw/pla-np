// OpenSubsonic source adapter: fetches /rest/getNowPlaying.view and
// normalizes entries to the Plex-shaped track objects the frontend consumes.
import crypto from "crypto";
import { trimBaseUrl, validateArtworkThumb, matchesArtPrefix } from "./util.js";

export const type = "subsonic";
export const secretKeys = ["SUBSONIC_API_KEY", "SUBSONIC_PASSWORD"];
export const allowedArtPrefixes = ["/rest/getcoverart"];
const API_VERSION = "1.16.1";
const CLIENT_NAME = "pla-np";

function authParams(cfg) {
  const params = new URLSearchParams();
  if (cfg.SUBSONIC_API_KEY) {
    params.set("apiKey", String(cfg.SUBSONIC_API_KEY));
  } else {
    const salt = crypto.randomBytes(16).toString("hex");
    params.set("u", String(cfg.SUBSONIC_USER ?? ""));
    params.set("t", crypto.createHash("md5")
      .update(`${String(cfg.SUBSONIC_PASSWORD ?? "")}${salt}`)
      .digest("hex"));
    params.set("s", salt);
  }
  return params;
}

// Convert one OpenSubsonic now-playing entry into a Plex-shaped track.
export function toTrack(entry, cfg) {
  const durationSec = Number(entry.duration ?? 0) || 0;
  const positionMs = Number(entry.positionMs ?? entry.position ?? 0) || 0;
  const username = String(entry.username ?? cfg?.SUBSONIC_USER ?? "");
  const artist = Array.isArray(entry.artist) ? entry.artist.join(", ") : String(entry.artist ?? "");
  const albumArtist = Array.isArray(entry.albumArtist)
    ? entry.albumArtist.join(", ")
    : String(entry.albumArtist ?? "");
  const playerName = [entry.playerName, entry.player].find(
    (value) => typeof value === "string" && value.trim(),
  );
  const playerTitle = playerName
    ? playerName.trim()
    : entry.playerId !== undefined && entry.playerId !== null
      ? `Player ${entry.playerId}`
      : "";
  const playerState = ["starting", "playing", "paused", "stopped"].includes(entry.state)
    ? entry.state
    : "playing";
  const bitrate = Number(entry.bitRate ?? 0) || "";
  const bitDepth = Number(entry.bitDepth ?? 0) || "";
  const samplingRate = Number(entry.samplingRate ?? 0) || "";
  const track = {
    ratingKey: String(entry.id ?? ""),
    guid: `subsonic:${entry.id ?? ""}`,
    sessionKey: String(entry.id ?? ""),
    identityKey: `subsonic:${entry.id ?? ""}`,
    key: String(entry.id ?? ""),
    title: String(entry.title ?? ""),
    parentTitle: String(entry.album ?? ""),
    originalTitle: artist || albumArtist,
    grandparentTitle: albumArtist || artist,
    parentYear: String(entry.year ?? ""),
    parentRatingKey: String(entry.parent ?? ""),
    duration: durationSec * 1000,
    viewOffset: positionMs,
    art: entry.coverArt
      ? `/rest/getCoverArt?id=${encodeURIComponent(String(entry.coverArt))}`
      : "",
    track: Number(entry.track ?? 0) || "",
    type: "music",
    Player: [
      {
        title: playerTitle,
        state: playerState,
      },
    ],
    User: [{ title: username }],
    Media: [
      {
        Part: [
          {
            container: String(entry.suffix ?? entry.format ?? ""),
            bitrate,
            Stream: [
              {
                streamType: 2,
                codec: String(entry.format ?? ""),
                bitrate,
                bitDepth,
                samplingRate,
              },
            ],
          },
        ],
      },
    ],
  };
  return track;
}

export async function fetchSessions(cfg, fetchWithTimeout) {
  const params = new URLSearchParams({ f: "json", v: API_VERSION, c: CLIENT_NAME });
  for (const [key, value] of authParams(cfg)) params.set(key, value);
  const url = `${trimBaseUrl(cfg.SUBSONIC_URL)}/rest/getNowPlaying.view?${params.toString()}`;
  const response = await fetchWithTimeout(url, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Subsonic now-playing request failed with status ${response.status}`);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Subsonic returned invalid session data");
  }
  // OpenSubsonic JSON wraps everything under the "subsonic-response" root key.
  const body = payload?.["subsonic-response"] ?? payload;
  const error = body?.error;
  if (error) {
    throw new Error(`Subsonic error ${error.code ?? ""}: ${error.message ?? "unknown"}`.trim());
  }
  const nowPlaying = body?.nowPlaying ?? {};
  const entries = Array.isArray(nowPlaying.entry)
    ? nowPlaying.entry
    : nowPlaying.entry
      ? [nowPlaying.entry]
      : [];
  return entries.filter((entry) => entry && entry.id).map((entry) => toTrack(entry, cfg));
}

export function resolveArtwork(thumb, cfg) {
  validateArtworkThumb(thumb);
  const target = new URL(thumb, cfg.SUBSONIC_URL);
  if (!matchesArtPrefix(target.pathname, allowedArtPrefixes)) {
    throw new Error("Unsupported artwork path");
  }
  // Subsonic auth is query-based; append credentials to the cover-art request.
  for (const [key, value] of authParams(cfg)) {
    target.searchParams.set(key, value);
  }
  target.searchParams.set("v", API_VERSION);
  target.searchParams.set("c", CLIENT_NAME);
  target.searchParams.set("f", "json");
  const cacheUrl = new URL(target);
  for (const key of ["apiKey", "u", "t", "s"]) cacheUrl.searchParams.delete(key);
  return {
    url: target,
    headers: { Accept: "image/*,*/*" },
    cacheKey: cacheUrl.toString(),
  };
}