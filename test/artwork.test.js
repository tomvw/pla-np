import test from "node:test";
import assert from "node:assert/strict";
import { detectRasterImageContentType } from "../server/sources/util.js";
import { resolveArtwork as plexResolve } from "../server/sources/plex.js";
import {
  resolveArtwork as subsonicResolve,
  toTrack,
} from "../server/sources/subsonic.js";

test("detects raster image bytes when upstream uses a generic binary content type", () => {
  assert.equal(
    detectRasterImageContentType(Buffer.from([0xff, 0xd8, 0xff, 0x00])),
    "image/jpeg",
  );
  assert.equal(
    detectRasterImageContentType(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ),
    "image/png",
  );
  assert.equal(detectRasterImageContentType(Buffer.from("GIF89a")), "image/gif");
  assert.equal(
    detectRasterImageContentType(Buffer.from("RIFF0000WEBP")),
    "image/webp",
  );
  assert.equal(
    detectRasterImageContentType(Buffer.from("0000ftypavif")),
    "image/avif",
  );
});

test("does not accept non-image OpenSubsonic error payloads as artwork", () => {
  assert.equal(
    detectRasterImageContentType(Buffer.from('{"subsonic-response":{"status":"failed"}}')),
    null,
  );
  assert.equal(detectRasterImageContentType(Buffer.from("<html>not found</html>")), null);
});

test("Plex resolves library metadata artwork", () => {
  const result = plexResolve("/library/metadata/123/art/abc", {
    PLEX_TOKEN: "test",
    PLEX_BASE_URL: "http://localhost:32400",
    PLEX_URL: "http://localhost:32400",
  });

  assert.equal(result.url.href, "http://localhost:32400/library/metadata/123/art/abc");
  assert.equal(result.headers["X-Plex-Token"], "test");
});

test("Subsonic resolves cover art artwork", () => {
  const track = toTrack(
    {
      id: "track1",
      title: "Test Song",
      album: "Test Album",
      artist: "Test Artist",
      coverArt: "album123",
      duration: 180,
      positionMs: 0,
    },
    {
      SUBSONIC_API_KEY: "testkey",
      SUBSONIC_URL: "http://localhost:4040",
    },
  );

  assert.equal(track.art, "/rest/getCoverArt?id=album123");

  const result = subsonicResolve(track.art, {
    SUBSONIC_API_KEY: "testkey",
    SUBSONIC_URL: "http://localhost:4040",
  });
  assert.equal(result.url.pathname, "/rest/getCoverArt");
  assert.equal(result.url.searchParams.get("id"), "album123");
  assert.equal(result.url.searchParams.get("apiKey"), "testkey");
});

test("Subsonic resolves encoded cover art IDs", () => {
  const track = toTrack(
    {
      id: "track1",
      coverArt: "album with spaces",
    },
    {
      SUBSONIC_API_KEY: "testkey",
      SUBSONIC_URL: "http://localhost:4040",
    },
  );

  assert.equal(track.art, "/rest/getCoverArt?id=album%20with%20spaces");

  const result = subsonicResolve(track.art, {
    SUBSONIC_API_KEY: "testkey",
    SUBSONIC_URL: "http://localhost:4040",
  });
  assert.equal(result.url.pathname, "/rest/getCoverArt");
  assert.equal(result.url.searchParams.get("id"), "album with spaces");
});
