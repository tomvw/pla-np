// OpenSubsonic source adapter: fetches /rest/getNowPlaying.view and
// normalizes entries to the Plex-shaped track objects the frontend consumes.
import crypto from "crypto";
import { trimBaseUrl, validateArtworkThumb, matchesArtPrefix } from "./util.js";

export const type = "subsonic";
export const secretKeys = ["SUBSONIC_API_KEY", "SUBSONIC_PASSWORD"];
export const allowedArtPrefixes = ["/rest/getcoverart"];

function authParams(cfg) {
  const params = new URLSearchParams();
  if (cfg.SUBSONIC_API_KEY) {
    params.set("u", String(cfg.SUBSONIC_USER ?? ""));
    params.set("t", String(cfg.SUBSONIC_API_KEY));
  } else {
    // Legacy auth: u + md5(password) hex.
    params.set("u", String(cfg.SUBSONIC_USER ?? ""));
    params.set(
      "t",
      crypto.createHash("md5").update(String(cfg.SUBSONIC_PASSWORD ?? "")).digest("hex")
    );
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
  const playerTitle = String(entry.player ?? username ?? "");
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
      ? `/rest/getCoverArt?id=${encodeURIComponent(String(entry.coverArt))}&size=300`
      : "",
    librarySectionTitle: String(entry.album ?? ""),
    track: Number(entry.track ?? 0) || "",
    type: "music",
    Player: [
      {
        title: playerTitle,
        state: "playing",
        product: "OpenSubsonic",
      },
    ],
    User: [{ title: username }],
    Media: [
      {
        Part: [
          {
            container: String(entry.suffix ?? entry.format ?? ""),
            bitrate: Number(entry.bitRate ?? 0) || "",
            Stream: [
              {
                streamType: 2,
                codec: String(entry.format ?? ""),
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
  const params = new URLSearchParams({ f: "json", v: "1.80.0", c: "pla-np" });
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
  const error = payload?.subsonic?.error ?? payload?.error;
  if (error) {
    throw new Error(`Subsonic error ${error.code ?? ""}: ${error.message ?? "unknown"}`.trim());
  }
  const nowPlaying = payload?.subsonic?.nowPlaying ?? payload?.nowPlaying ?? {};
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
  for (const [key, value] of authParams(cfg)) target.searchParams.set(key, value);
  target.searchParams.set("f", "json");
  return { url: target, headers: { Accept: "image/*,*/*" } };
}