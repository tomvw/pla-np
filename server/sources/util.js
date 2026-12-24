// Shared helpers for source adapters.

export function trimBaseUrl(value) {
  return String(value || "").replace(/\/+$/, "");
}

// Validates that a client-supplied artwork thumb is a safe, relative path.
// Throws Error with a client-friendly message on anything malformed.
export function validateArtworkThumb(thumb) {
  if (typeof thumb !== "string" || !thumb.trim()) throw new Error("Missing thumb");
  if (!thumb.startsWith("/") || thumb.startsWith("//")) {
    throw new Error("Artwork path must be relative");
  }
  let rawPath;
  try {
    rawPath = decodeURIComponent(thumb.split(/[?#]/, 1)[0]);
  } catch {
    throw new Error("Artwork path is invalid");
  }
  if (rawPath.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new Error("Artwork path must not contain dot segments");
  }
}

export function matchesArtPrefix(pathname, prefixes) {
  const lower = String(pathname || "").toLowerCase();
  return prefixes.some((prefix) => lower.startsWith(prefix));
}

export function detectRasterImageContentType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (
    buffer.length >= 6 &&
    (buffer.toString("ascii", 0, 6) === "GIF87a" || buffer.toString("ascii", 0, 6) === "GIF89a")
  ) {
    return "image/gif";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 4, 8) === "ftyp" &&
    ["avif", "avis"].includes(buffer.toString("ascii", 8, 12))
  ) {
    return "image/avif";
  }
  return null;
}