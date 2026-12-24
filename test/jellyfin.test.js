import test from "node:test";
import assert from "node:assert/strict";
import { sessionMatchesFilters } from "../server/sessionFilters.js";
import { fetchSessions, toTrack } from "../server/sources/jellyfin.js";

test("Jellyfin user and player filters match SessionInfoDto fields", () => {
  const track = toTrack({
    Id: "session-1",
    UserName: "Alice",
    DeviceName: "Living Room",
    Client: "Jellyfin Web",
    IsActive: true,
    NowPlayingItem: {
      Id: "item-1",
      Name: "Song",
      Album: "Album",
      Type: "Audio",
      RunTimeTicks: 10_000_000,
    },
  });

  assert.equal(track.User[0].title, "Alice");
  assert.equal(track.Player[0].title, "Living Room");
  assert.equal(
    sessionMatchesFilters(track, {
      type: "jellyfin",
      USERS: ["alice"],
      PLAYERS: ["living room"],
    }),
    true,
  );
  assert.equal(sessionMatchesFilters(track, { type: "jellyfin", USERS: ["bob"] }), false);
  assert.equal(sessionMatchesFilters(track, { type: "jellyfin", PLAYERS: ["bedroom"] }), false);
});

test("Jellyfin maps audio stream bitrate, bit depth, and sample rate", () => {
  const track = toTrack({
    PlayState: { AudioStreamIndex: 2 },
    NowPlayingItem: {
      Id: "item-1",
      Name: "Song",
      Container: "flac",
      MediaStreams: [
        {
          Type: "Video",
          BitRate: 8_000_000,
          BitDepth: 8,
          SampleRate: 48_000,
        },
        {
          Type: "Audio",
          Codec: "FLAC",
          BitRate: 1_411_200,
          BitDepth: 24,
          SampleRate: 96_000,
        },
        {
          Type: "Audio",
          Index: 2,
          Codec: "ALAC",
          BitRate: 768_000,
          BitDepth: 24,
          SampleRate: 96_000,
        },
      ],
    },
  });
  const audio = track.Media[0].Part[0].Stream[0];

  assert.equal(track.Media[0].Part[0].bitrate, 768);
  assert.equal(audio.streamType, 2);
  assert.equal(audio.codec, "ALAC");
  assert.equal(audio.bitrate, 768);
  assert.equal(audio.bitDepth, 24);
  assert.equal(audio.samplingRate, 96_000);
});

test("Jellyfin falls back to media-source stream metadata", () => {
  const track = toTrack({
    NowPlayingItem: {
      Id: "item-1",
      Name: "Song",
      MediaSources: [{
        Bitrate: 320_000,
        MediaStreams: [{
          Type: "Audio",
          Codec: "AAC",
          BitDepth: 16,
          SampleRate: 44_100,
        }],
      }],
    },
  });

  assert.equal(track.Media[0].Part[0].bitrate, 320);
  assert.equal(track.Media[0].Part[0].Stream[0].bitDepth, 16);
  assert.equal(track.Media[0].Part[0].Stream[0].samplingRate, 44_100);
});

test("Jellyfin fetches missing audio metadata with the MediaStreams field", async () => {
  const calls = [];
  const tracks = await fetchSessions(
    {
      type: "jellyfin",
      JELLYFIN_URL: "https://jellyfin.example",
      JELLYFIN_TOKEN: "test-token",
      LIBRARIES: [],
    },
    async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith("/Sessions")) {
        return {
          ok: true,
          json: async () => [{
            PlayState: { AudioStreamIndex: 1 },
            NowPlayingItem: { Id: "item-1", Name: "Song", Type: "Audio" },
          }],
        };
      }
      return {
        ok: true,
        json: async () => ({
          Items: [{
            Id: "item-1",
            MediaStreams: [{
              Type: "Audio",
              Index: 1,
              Codec: "FLAC",
              BitRate: 1_411_200,
              BitDepth: 24,
              SampleRate: 96_000,
            }],
          }],
        }),
      };
    },
  );
  const lookup = new URL(calls[1].url);

  assert.equal(calls.length, 2);
  assert.equal(lookup.pathname, "/Items");
  assert.equal(lookup.searchParams.get("ids"), "item-1");
  assert.equal(lookup.searchParams.get("fields"), "MediaStreams");
  assert.equal(calls[1].options.headers.Authorization, 'MediaBrowser Token="test-token"');
  assert.equal(tracks[0].Media[0].Part[0].Stream[0].bitrate, 1411);
  assert.equal(tracks[0].Media[0].Part[0].Stream[0].bitDepth, 24);
  assert.equal(tracks[0].Media[0].Part[0].Stream[0].samplingRate, 96_000);
});

test("Jellyfin uses audio metadata nested in the selected media source", async () => {
  const tracks = await fetchSessions(
    {
      JELLYFIN_URL: "https://jellyfin.example",
      JELLYFIN_TOKEN: "test-token",
      LIBRARIES: [],
    },
    async (url) => {
      if (String(url).endsWith("/Sessions")) {
        return {
          ok: true,
          json: async () => [{
            PlayState: { MediaSourceId: "source-2", AudioStreamIndex: 1 },
            NowPlayingItem: { Id: "item-1", Name: "Song", Type: "Audio" },
          }],
        };
      }
      return {
        ok: true,
        json: async () => ({
          Items: [{
            Id: "item-1",
            MediaSources: [
              { Id: "source-1", MediaStreams: [{ Type: "Audio", Codec: "AAC", BitRate: 128_000 }] },
              {
                Id: "source-2",
                Bitrate: 320_000,
                MediaStreams: [{
                  Type: "Audio",
                  Index: 1,
                  Codec: "FLAC",
                  BitRate: 320_000,
                  BitDepth: 24,
                  SampleRate: 96_000,
                }],
              },
            ],
          }],
        }),
      };
    },
  );
  const part = tracks[0].Media[0].Part[0];

  assert.equal(part.bitrate, 320);
  assert.equal(part.Stream[0].codec, "FLAC");
  assert.equal(part.Stream[0].bitDepth, 24);
  assert.equal(part.Stream[0].samplingRate, 96_000);
});

test("Jellyfin resolves a playing item's library only when the filter is configured", async () => {
  const cfg = {
    type: "jellyfin",
    JELLYFIN_URL: "https://jellyfin.example",
    JELLYFIN_TOKEN: "test-token",
    LIBRARIES: ["Music"],
  };
  const calls = [];
  const fetchWithTimeout = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/Sessions")) {
      return {
        ok: true,
        json: async () => [{
          UserName: "Alice",
          DeviceName: "Living Room",
          NowPlayingItem: {
            Id: "item-1",
            Name: "Song",
            Album: "Album",
            Type: "Audio",
            MediaStreams: [{ Type: "Audio", Codec: "FLAC" }],
          },
        }],
      };
    }
    return {
      ok: true,
      json: async () => [
        { Type: "MusicAlbum", Name: "Album" },
        { Type: "CollectionFolder", Name: "Music" },
      ],
    };
  };

  const [track] = await fetchSessions(cfg, fetchWithTimeout);

  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.endsWith("/Items/item-1/Ancestors"));
  assert.equal(calls[1].options.headers.Authorization, 'MediaBrowser Token="test-token"');
  assert.equal(track.librarySectionTitle, "Music");
  assert.equal(
    sessionMatchesFilters(track, { type: "jellyfin", LIBRARIES: ["music"] }),
    true,
  );
  assert.equal(sessionMatchesFilters(track, { type: "jellyfin", LIBRARIES: ["movies"] }), false);
});

test("Jellyfin skips ancestor requests when no library filter is configured", async () => {
  let requestCount = 0;
  const tracks = await fetchSessions(
    {
      type: "jellyfin",
      JELLYFIN_URL: "https://jellyfin.example",
      JELLYFIN_TOKEN: "test-token",
      LIBRARIES: [],
    },
    async () => {
      requestCount += 1;
      return {
        ok: true,
        json: async () => [{
          NowPlayingItem: {
            Id: "item-1",
            Name: "Song",
            Type: "Audio",
            MediaStreams: [{ Type: "Audio", Codec: "FLAC" }],
          },
        }],
      };
    },
  );

  assert.equal(requestCount, 1);
  assert.equal(tracks[0].librarySectionTitle, undefined);
});
