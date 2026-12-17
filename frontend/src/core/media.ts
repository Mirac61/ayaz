// A picture the backend serves under /media/ (app/media.go): it reaches the page as a streamed file, not as one huge
// base64 string over the binding. The version in the URL is the file's modification time and size, so a changed picture is a new URL.
export async function mediaPicture(path: string, viaBinding: () => Promise<string>): Promise<string> {
  let r: Response;
  try {
    r = await fetch(path, { method: "HEAD" });
  } catch {
    return viaBinding();
  }
  if (r.status === 204 || (r.status === 404 && (r.headers.get("Content-Type") ?? "").startsWith("text/plain"))) {
    return "";
  }
  if (r.status === 413) {
    throw new Error("the picture is larger than 20 MB");
  }
  // Anything else (a dev server answering every path with its index page, no /media/ at all) takes the binding.
  if (!r.ok || !(r.headers.get("Content-Type") ?? "").startsWith("image/")) {
    return viaBinding();
  }
  // The time has whole seconds only: the size tells two changes within one second apart.
  const version = [Date.parse(r.headers.get("Last-Modified") ?? "") || Date.now(), r.headers.get("Content-Length")].filter(
    Boolean,
  );
  return `${path}?v=${version.join("-")}`;
}
