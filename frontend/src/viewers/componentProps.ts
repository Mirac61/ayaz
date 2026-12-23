// The preview page takes the component's props as JSON in its "props" query parameter (internal/preview/preview.mjs).
// Empty text means no props. Throws, with a text for the field, for anything that is not a JSON object.
export function withProps(page: string, text: string): string {
  if (!text.trim()) {
    return page;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new Error(`Not valid JSON: ${(e as Error).message}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error('Props must be a JSON object, like {"label": "Save"}');
  }
  const url = new URL(page);
  url.searchParams.set("props", JSON.stringify(value));
  return url.href;
}
