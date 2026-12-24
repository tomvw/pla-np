// Jellyfin source adapter: fetches /Sessions and normalizes each session to
// the Plex-shaped track objects the frontend consumes.
import { trimBaseUrl, validateArtworkThumb, matchesArtPrefix } from "./util.js";

export const type = "jellyfin";
export const secretKeys = ["JELLYFIN_TOKEN"];
export const allowedArtPrefixes = ["/items/", "/artists/"];

export function authHeaders(cfg) {
  return {
    // Jellyfin authenticates with the MediaBrowser auth scheme on the
    // Authorization header. Newer builds (e.g. 12.x) reject a bare
    // X-Emby-Token header with 401, so send both for compatibility.
    Authorization: `MediaBrowser Token="${cfg.JELLYFIN_TOKEN}"`,
    "X-Emby-Token": cfg.JELLYFIN_TOKEN,
  };
}

// Convert one Jellyfin session (SessionInfoDto) into a Plex-shaped track.
// Field access is defensive: Jellyfin may omit fields or vary by version.
export function toTrack(session) {
  const item = session?.NowPlayingItem ?? {};
  const resumption = session?.PlayState ?? session?.NowPlayingItem?.PlayState ?? {};
  const positionTicks = Number(resumption.PositionTicks ?? item.PositionTicks ?? 0);
  const runtimeTicks = Number(item.RunTimeTicks ?? 0);
  const isPaused = Boolean(resumption.IsPaused ?? item.IsPaused ?? false);
  const state = isPaused ? "paused" : "playing";
  const artists = Array.isArray(item.Artists) ? item.Artists.join(", ") : "";
  const albumArtist = Array.isArray(item.AlbumArtist)
    ? item.AlbumArtist.join(", ")
    : String(item.AlbumArtist ?? "");
  const trackNumber = Number(item.Indicator ?? item.IndexNumber ?? 0) || "";
  const bitrate = Number(item.Bitrate ?? 0) || "";
  const part = {
    container: String(item.Container ?? ""),
    bitrate,
    Stream: [],
  };
  return {
    ratingKey: String(item.Id ?? session?.Id ?? ""),
    guid: String(item.Id ?? ""),
    sessionKey: String(session?.Id ?? ""),
    identityKey: `jellyfin:${session?.Id ?? ""}:${item.Id ?? ""}`,
    key: String(item.Id ?? ""),
    title: String(item.Name ?? ""),
    parentTitle: String(item.Album ?? item.ParentTitle ?? ""),
    originalTitle: artists || albumArtist || String(item.OriginalTitle ?? ""),
    grandparentTitle: albumArtist || String(item.grandparentTitle ?? ""),
    parentYear: String(item.ProductionYear ?? item.parentYear ?? ""),
    parentRatingKey: String(item.ParentId ?? ""),
    duration: Math.round(runtimeTicks / 10000),
    viewOffset: Math.round(positionTicks / 10000),
    art: item.ImageTags?.Primary
      ? `/Items/${encodeURIComponent(String(item.Id ?? ""))}/Images/Primary`
      : "",
    librarySectionTitle: String(item.LibrarySectionName ?? item.Album ?? ""),
    track: trackNumber,
    type: String(item.Type ?? "music"),
    Player: [
      {
        title: String(session?.DeviceName ?? session?.Client ?? ""),
        state,
        product: String(session?.Client ?? ""),
      },
    ],
    User: [
      {
        title: String(session?.UserName ?? ""),
      },
    ],
    Media: [{ Part: [part] }],
  };
}

export async function fetchSessions(cfg, fetchWithTimeout) {
  const url = `${trimBaseUrl(cfg.JELLYFIN_URL)}/Sessions`;
  const response = await fetchWithTimeout(url, {
    headers: { Accept: "application/json", ...authHeaders(cfg) },
  });
  if (!response.ok) {
    throw new Error(`Jellyfin sessions request failed with status ${response.status}`);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Jellyfin returned invalid session data");
  }
  const sessions = Array.isArray(data) ? data : data?.Items ?? [];
  if (!Array.isArray(sessions)) return [];
  return sessions
    .filter((session) => session && session.NowPlayingItem && session.IsActive !== false)
    .map(toTrack);
}

export function resolveArtwork(thumb, cfg) {
  validateArtworkThumb(thumb);
  const target = new URL(thumb, cfg.JELLYFIN_URL);
  if (!matchesArtPrefix(target.pathname, allowedArtPrefixes)) {
    throw new Error("Unsupported artwork path");
  }
  return { url: target, headers: { Accept: "image/*,*/*", ...authHeaders(cfg) } };
}