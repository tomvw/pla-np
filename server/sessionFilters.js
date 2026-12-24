function normalizedFilterValues(values) {
  return Array.isArray(values)
    ? values.map((value) => String(value).toLowerCase().trim()).filter(Boolean)
    : [];
}

function firstNestedValue(item, key) {
  const subject = Array.isArray(item) ? item[0] : item;
  const value = subject?.[key];
  return Array.isArray(value) ? value[0] : value;
}

export function sessionMatchesFilters(session, cfg = {}) {
  const players = normalizedFilterValues(cfg.PLAYERS);
  const users = normalizedFilterValues(cfg.USERS);
  const libraries = normalizedFilterValues(cfg.LIBRARIES);
  const sourceType = String(cfg.type ?? cfg.TYPE ?? "").trim().toLowerCase();
  const ignoresLibraryFilter = sourceType === "subsonic";
  const player = String(firstNestedValue(session?.Player, "title") || "").toLowerCase().trim();
  const user = String(firstNestedValue(session?.User, "title") || "").toLowerCase().trim();
  const library = String(session?.librarySectionTitle || "").toLowerCase().trim();

  return (
    (!players.length || players.includes(player)) &&
    (!users.length || users.includes(user)) &&
    (ignoresLibraryFilter || !libraries.length || libraries.includes(library))
  );
}
