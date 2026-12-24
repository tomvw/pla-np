import fs from "fs";
import os from "os";
import path from "path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  configDirectorySignature,
  parsePositiveInteger,
  validateConfig,
  validateAppConfig,
  normalizeSourceType,
  APP_CONFIG_KEYS,
  SOURCE_TYPES,
} from "../server/config.js";
import { sources, getSource, secretKeys, inferTypeFromConfigPath } from "../server/sources/index.js";

const valid = { PLEX_URL: "http://plex.local", PLEX_TOKEN: "token" };

test("config directory signature detects same-size content changes and app config changes", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pla-np-config-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const sourcePath = path.join(directory, "plex.config.json");
  const appPath = path.join(directory, "app.config.json");
  fs.writeFileSync(sourcePath, '{"PLEX_TOKEN":"one"}');
  fs.writeFileSync(appPath, '{"SHOW_PROGRESS":true}');
  const initial = configDirectorySignature(directory);
  assert.equal(configDirectorySignature(directory), initial);

  fs.writeFileSync(sourcePath, '{"PLEX_TOKEN":"two"}');
  const sourceChanged = configDirectorySignature(directory);
  assert.notEqual(sourceChanged, initial);

  fs.writeFileSync(appPath, '{"SHOW_PROGRESS":false}');
  assert.notEqual(configDirectorySignature(directory), sourceChanged);
});

test("configuration validation rejects unsafe types", () => {
  assert.deepEqual(validateConfig({ ...valid, PLAYERS: "player", USERS: "user", LIBRARIES: [1] }).sort(), [
    "LIBRARIES must contain only strings",
    "PLAYERS must be an array",
    "USERS must be an array",
  ]);
  assert.deepEqual(validateConfig(valid), []);
  // Boolean display flags are validated by validateAppConfig, not validateConfig.
  assert.deepEqual(validateConfig({ ...valid, SHOW_PROGRESS: "false" }), []);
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
  assert.deepEqual(validateConfig({ ...valid, type: "navidrome" }), ["TYPE must be one of: PLEX, JELLYFIN, SUBSONIC"]);
  assert.ok(SOURCE_TYPES.includes("subsonic"));
});

test("source type is normalized from TYPE or legacy type, case-insensitively", () => {
  assert.equal(normalizeSourceType("Plex"), "plex");
  assert.equal(normalizeSourceType("JELLYFIN"), "jellyfin");
  assert.equal(normalizeSourceType(" Subsonic "), "subsonic");
  assert.equal(normalizeSourceType("navidrome"), null);
  assert.equal(normalizeSourceType(42), null);
  // Both spellings validate identically.
  assert.deepEqual(validateConfig({ TYPE: "Plex", PLEX_URL: "http://plex.local", PLEX_TOKEN: "token" }), []);
  assert.deepEqual(validateConfig({ TYPE: "navidrome" }), ["TYPE must be one of: PLEX, JELLYFIN, SUBSONIC"]);
});

test("global app config validates independently of connection configs", () => {
  assert.deepEqual(
    validateAppConfig({ LOG_LEVEL: "debug", ARTIST_DISPLAY: "both", SHOW_PROGRESS: true, LOW_POWER_MODE: false }),
    []
  );
  assert.deepEqual(validateAppConfig({ LOG_LEVEL: "trace", ARTIST_DISPLAY: "artist", SHOW_PROGRESS: "yes" }), [
    "LOG_LEVEL is invalid",
    "ARTIST_DISPLAY must be track, album, or both",
    "SHOW_PROGRESS must be boolean",
  ]);
  assert.deepEqual(validateAppConfig(null), []);
  for (const key of APP_CONFIG_KEYS) {
    assert.ok(typeof key === "string" && key.length > 0);
  }
});

test("source registry exposes all adapter contracts", () => {
  assert.deepEqual(sources.map((source) => source.type), ["plex", "jellyfin", "subsonic"]);
  assert.equal(getSource("jellyfin").type, "jellyfin");
  assert.equal(getSource("JELLYFIN").type, "jellyfin");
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
