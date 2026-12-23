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