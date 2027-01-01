// The random part of every uploaded file's name (`randomUUID()`), for patterns
// that accept only a path we handed out. Matching the whole path, not just its
// start, leaves no room for `..` to reach another person's folder.
export const STORED_FILE_ID =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Whether `path` is `<prefix><file id>.<ext>`, with one of the extensions the
// upload rule stores files under.
export function isStoredPath(
  path: string,
  prefix: string,
  types: Record<string, string>,
) {
  const extensions = Object.values(types).join("|");
  return new RegExp(`^${prefix}${STORED_FILE_ID}[.](${extensions})$`).test(
    path,
  );
}
