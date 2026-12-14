// Where the next page of a list starts: the last row's time and id, in the URL
// as `<iso time>_<id>`. Ids and times only, never patient data.
export type KeysetCursor = { at: string; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const toCursor = (at: string, id: string) => `${at}_${id}`;

export function parseCursor(value: string | undefined) {
  const [at, id] = value?.split("_") ?? [];
  if (!at || !id || !UUID.test(id) || Number.isNaN(Date.parse(at))) {
    return null;
  }
  return { at, id } satisfies KeysetCursor;
}
