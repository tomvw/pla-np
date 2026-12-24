import crypto from "crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { fetchSessions, resolveArtwork, toTrack } from "../server/sources/subsonic.js";

test("Subsonic tracks expose the getCoverArt endpoint from the OpenSubsonic spec", () => {
  const track = toTrack({ id: "song-1", coverArt: "album/1" }, {});

  assert.equal(track.art, "/rest/getCoverArt?id=album%2F1");
});

test("Subsonic player metadata uses the OpenSubsonic name and state fields", () => {
  const track = toTrack(
    {
      id: "song-1",
      username: "alice",
      playerName: "Living Room",
      playerId: 7,
      state: "paused",
    },
    {},
  );

  assert.deepEqual(track.Player, [{ title: "Living Room", state: "paused" }]);
  assert.deepEqual(track.User, [{ title: "alice" }]);
});

test("Subsonic player ID is the fallback when the response omits its name", () => {
  const track = toTrack({ id: "song-1", username: "alice", playerId: 7 }, {});

  assert.deepEqual(track.Player, [{ title: "Player 7", state: "playing" }]);
});

test("Subsonic artwork requests include OpenSubsonic API key and protocol parameters", () => {
  const { url } = resolveArtwork(
    "/rest/getCoverArt?id=album-1",
    {
      SUBSONIC_URL: "https://music.example",
      SUBSONIC_API_KEY: "secret-key",
      SUBSONIC_USER: "ignored-user",
    },
  );

  assert.equal(url.pathname, "/rest/getCoverArt");
  assert.equal(url.searchParams.get("apiKey"), "secret-key");
  assert.equal(url.searchParams.get("u"), null);
  assert.equal(url.searchParams.get("t"), null);
  assert.equal(url.searchParams.get("v"), "1.16.1");
  assert.equal(url.searchParams.get("c"), "pla-np");
  assert.equal(url.searchParams.get("f"), "json");
  assert.equal(url.searchParams.get("id"), "album-1");
  assert.equal(url.searchParams.get("size"), null);
});

test("Subsonic session requests authenticate with the OpenSubsonic API key parameter", async () => {
  let requestedUrl;
  const sessions = await fetchSessions(
    {
      SUBSONIC_URL: "https://music.example",
      SUBSONIC_API_KEY: "secret-key",
      SUBSONIC_USER: "ignored-user",
    },
    async (url) => {
      requestedUrl = new URL(url);
      return {
        ok: true,
        json: async () => ({ "subsonic-response": { nowPlaying: {} } }),
      };
    },
  );

  assert.deepEqual(sessions, []);
  assert.equal(requestedUrl.searchParams.get("apiKey"), "secret-key");
  assert.equal(requestedUrl.searchParams.get("u"), null);
  assert.equal(requestedUrl.searchParams.get("t"), null);
});

test("Subsonic password auth uses a salted token and keeps artwork cache keys stable", () => {
  const cfg = {
    SUBSONIC_URL: "https://music.example",
    SUBSONIC_USER: "alice",
    SUBSONIC_PASSWORD: "password",
  };
  const thumb = "/rest/getCoverArt?id=album-1";
  const first = resolveArtwork(thumb, cfg);
  const second = resolveArtwork(thumb, cfg);
  const salt = first.url.searchParams.get("s");

  assert.ok(salt);
  assert.equal(
    first.url.searchParams.get("t"),
    crypto.createHash("md5").update(`password${salt}`).digest("hex"),
  );
  assert.equal(first.url.searchParams.get("u"), "alice");
  assert.notEqual(first.url.searchParams.get("s"), second.url.searchParams.get("s"));
  assert.equal(first.cacheKey, second.cacheKey);
  assert.doesNotMatch(first.cacheKey, /(?:apiKey|u|t|s)=/);
});
