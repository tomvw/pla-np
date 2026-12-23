import test from "node:test";
import assert from "node:assert/strict";
import { parsePositiveInteger, validateConfig, SOURCE_TYPES } from "../server/config.js";
import { sources, getSource, secretKeys, inferTypeFromConfigPath } from "../server/sources/index.js";

const valid = { PLEX_URL: "http://plex.local", PLEX_TOKEN: "token" };

test("configuration validation rejects unsafe types", () => {
  assert.deepEqual(validateConfig({ ...valid, SHOW_PROGRESS: "false", PLAYERS: "player" }).sort(), [
    "PLAYERS must be an array",
    "SHOW_PROGRESS must be boolean",
  ]);
  assert.deepEqual(validateConfig(valid), []);
});

test("positive integer parsing falls back for invalid values", () => {
  assert.equal(parsePositiveInteger("5000", 1000), 5000);
  assert.equal(parsePositiveInteger("-1", 1000), 1000);
  assert.equal(parsePositiveInteger("nope", 1000), 1000);
});

test("jellyfin config requires URL and token", () => {
  assert.deepEqual(
    validateConfig({ type: "jellyfin", JELLYFIN_URL: "http://jellyfin.local", JELLYFIN_TOKEN: "key" }),
    []
  );
  assert.deepEqual(validateConfig({ type: "jellyfin" }).sort(), [
    "JELLYFIN_TOKEN must be a non-empty string",
    "JELLYFIN_URL must be a non-empty string",
  ]);
  assert.deepEqual(
    validateConfig({ type: "jellyfin", JELLYFIN_URL: "ftp://jellyfin.local", JELLYFIN_TOKEN: "key" }),
    ["JELLYFIN_URL must use http or https"]
  );
});

test("subsonic config requires URL plus api key or user/password", () => {
  assert.deepEqual(
    validateConfig({ type: "subsonic", SUBSONIC_URL: "http://subsonic.local", SUBSONIC_API_KEY: "key" }),
    []
  );
  assert.deepEqual(
    validateConfig({ type: "subsonic", SUBSONIC_URL: "http://subsonic.local", SUBSONIC_USER: "bob", SUBSONIC_PASSWORD: "secret" }),
    []
  );
  assert.deepEqual(validateConfig({ type: "subsonic" }).sort(), [
    "SUBSONIC_PASSWORD must be a non-empty string",
    "SUBSONIC_URL must be a non-empty string",
    "SUBSONIC_USER must be a non-empty string",
  ]);
  assert.deepEqual(
    validateConfig({ type: "subsonic", SUBSONIC_URL: "not a url", SUBSONIC_API_KEY: "key" }),
    ["SUBSONIC_URL must be a valid URL"]
  );
});

test("unknown source type is rejected", () => {
  assert.deepEqual(validateConfig({ ...valid, type: "navidrome" }), ["type must be one of: plex, jellyfin, subsonic"]);
  assert.ok(SOURCE_TYPES.includes("subsonic"));
});

test("source registry exposes all adapter contracts", () => {
  assert.deepEqual(sources.map((source) => source.type), ["plex", "jellyfin", "subsonic"]);
  assert.equal(getSource("jellyfin").type, "jellyfin");
  assert.equal(getSource("nope"), null);
  assert.ok(secretKeys.includes("JELLYFIN_TOKEN"));
  assert.ok(secretKeys.includes("SUBSONIC_API_KEY"));
  assert.ok(secretKeys.includes("SUBSONIC_PASSWORD"));
  assert.ok(secretKeys.includes("PLEX_TOKEN"));
  for (const source of sources) {
    assert.equal(typeof source.fetchSessions, "function");
    assert.equal(typeof source.resolveArtwork, "function");
    assert.ok(Array.isArray(source.allowedArtPrefixes));
    assert.ok(Array.isArray(source.secretKeys));
  }
});

test("config file stem maps to known source types", () => {
  assert.equal(inferTypeFromConfigPath("config/jellyfin.config.json"), "jellyfin");
  assert.equal(inferTypeFromConfigPath("config/subsonic.config.json"), "subsonic");
  assert.equal(inferTypeFromConfigPath("config/plex.config.json"), "plex");
  assert.equal(inferTypeFromConfigPath("config/JELLYFIN.config.json"), "jellyfin");
});
