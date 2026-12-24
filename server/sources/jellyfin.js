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
  const mediaSources = Array.isArray(item.MediaSources) ? item.MediaSources : [];
  const mediaSource =
    mediaSources.find(
      (source) =>
        resumption.MediaSourceId &&
        String(source?.Id ?? "") === String(resumption.MediaSourceId),
    ) ??
    mediaSources[0] ??
    null;
  const mediaStreams = Array.isArray(mediaSource?.MediaStreams) && mediaSource.MediaStreams.length
    ? mediaSource.MediaStreams
    : Array.isArray(item.MediaStreams)
      ? item.MediaStreams
      : [];
  const audioStreams = mediaStreams.filter(
    (stream) => String(stream?.Type ?? "").toLowerCase() === "audio",
  );
  const audioStreamIndex = Number(resumption.AudioStreamIndex);
  const audioStream =
    audioStreams.find((stream) => Number(stream?.Index) === audioStreamIndex) ??
    audioStreams[0];
  const bitrateValue = audioStream?.BitRate ?? mediaSource?.Bitrate ?? item.Bitrate;
  const bitrateNumber = Number(bitrateValue ?? 0);
  const bitrate = Number.isFinite(bitrateNumber) && bitrateNumber > 0
    ? Math.round(bitrateNumber / 1000)
    : "";
  const bitDepth = Number(audioStream?.BitDepth ?? 0) || "";
  const samplingRate = Number(audioStream?.SampleRate ?? 0) || "";
  const part = {
    container: String(item.Container ?? ""),
    bitrate,
    Stream: audioStream
      ? [{
          streamType: 2,
          codec: String(audioStream.Codec ?? ""),
          bitrate,
          bitDepth,
          samplingRate,
        }]
      : [],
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

async function getLibraryName(itemId, cfg, fetchWithTimeout) {
  const url = `${trimBaseUrl(cfg.JELLYFIN_URL)}/Items/${encodeURIComponent(itemId)}/Ancestors`;
  const response = await fetchWithTimeout(url, {
    headers: { Accept: "application/json", ...authHeaders(cfg) },
  });
  if (!response.ok) {
    throw new Error(`Jellyfin library lookup failed with status ${response.status}`);
  }

  let ancestors;
  try {
    ancestors = await response.json();
  } catch {
    throw new Error("Jellyfin returned invalid library data");
  }
  if (!Array.isArray(ancestors)) {
    throw new Error("Jellyfin returned invalid library data");
  }

  const library = ancestors.find(
    (ancestor) => String(ancestor?.Type ?? "").toLowerCase() === "collectionfolder",
  );
  if (typeof library?.Name !== "string" || !library.Name.trim()) {
    throw new Error("Jellyfin did not return a collection-folder ancestor");
  }
  return library.Name;
}

function hasAudioStream(session) {
  const item = session?.NowPlayingItem ?? {};
  const playState = session?.PlayState ?? item.PlayState ?? {};
  const mediaSources = Array.isArray(item.MediaSources) ? item.MediaSources : [];
  const mediaSource = mediaSources.find(
    (source) =>
      playState.MediaSourceId &&
      String(source?.Id ?? "") === String(playState.MediaSourceId),
  ) ?? mediaSources[0];
  const streams = Array.isArray(mediaSource?.MediaStreams) && mediaSource.MediaStreams.length
    ? mediaSource.MediaStreams
    : Array.isArray(item.MediaStreams)
      ? item.MediaStreams
      : [];
  return streams.some(
    (stream) => String(stream?.Type ?? "").toLowerCase() === "audio",
  );
}

async function getItemMediaStreams(itemIds, cfg, fetchWithTimeout) {
  const url = new URL(`${trimBaseUrl(cfg.JELLYFIN_URL)}/Items`);
  url.searchParams.set("ids", itemIds.join(","));
  url.searchParams.set("fields", "MediaStreams");
  const response = await fetchWithTimeout(url.toString(), {
    headers: { Accept: "application/json", ...authHeaders(cfg) },
  });
  if (!response.ok) {
    throw new Error(`Jellyfin media-stream lookup failed with status ${response.status}`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Jellyfin returned invalid media-stream data");
  }
  const items = Array.isArray(data) ? data : data?.Items;
  if (!Array.isArray(items)) {
    throw new Error("Jellyfin returned invalid media-stream data");
  }
  const itemMap = new Map(
    items
      .filter((item) => item?.Id != null)
      .map((item) => [String(item.Id), item]),
  );
  for (const itemId of itemIds) {
    if (!itemMap.has(itemId)) {
      throw new Error(`Jellyfin returned no media-stream data for item ${itemId}`);
    }
  }
  return itemMap;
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
  const activeSessions = sessions.filter(
    (session) => session && session.NowPlayingItem && session.IsActive !== false,
  );
  const itemIds = [...new Set(
    activeSessions
      .filter((session) => !hasAudioStream(session))
      .map((session) => String(session.NowPlayingItem.Id ?? ""))
      .filter(Boolean),
  )];
  const streamDetails = itemIds.length
    ? await getItemMediaStreams(itemIds, cfg, fetchWithTimeout)
    : new Map();
  const tracks = activeSessions.map((session) => {
    const item = session.NowPlayingItem;
    const details = streamDetails.get(String(item.Id ?? ""));
    if (!details) return toTrack(session);
    return toTrack({
      ...session,
      NowPlayingItem: {
        ...item,
        MediaStreams: details.MediaStreams ?? item.MediaStreams,
        MediaSources: details.MediaSources ?? item.MediaSources,
      },
    });
  });

  const hasLibraryFilter = Array.isArray(cfg.LIBRARIES) &&
    cfg.LIBRARIES.some((value) => String(value).trim());
  if (!hasLibraryFilter) return tracks;

  return Promise.all(
    tracks.map(async (track) => ({
      ...track,
      librarySectionTitle: await getLibraryName(track.ratingKey, cfg, fetchWithTimeout),
    })),
  );
}

export function resolveArtwork(thumb, cfg) {
  validateArtworkThumb(thumb);
  const target = new URL(thumb, cfg.JELLYFIN_URL);
  if (!matchesArtPrefix(target.pathname, allowedArtPrefixes)) {
    throw new Error("Unsupported artwork path");
  }
  return { url: target, headers: { Accept: "image/*,*/*", ...authHeaders(cfg) } };
}