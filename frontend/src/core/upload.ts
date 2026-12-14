// Binary bodies for the backend's /upload/ routes (app/upload.go): the bytes travel as a plain POST, not as one base64
// string through the binding. A string is still base64 text and goes through the binding like before.
export type Bytes = string | Blob | Uint8Array;

// The X-Ayaz-Upload header makes the request a preflighted one for any other origin; the backend refuses those.
export async function upload(url: string, body: Blob | Uint8Array): Promise<Response> {
  const r = await fetch(url, { method: "POST", headers: { "X-Ayaz-Upload": "1" }, body: body as BodyInit });
  if (!r.ok) {
    // "exists" keeps the wording the callers look for to try the next free name.
    const text = r.status === 409 ? "exists" : (await r.text()).trim();
    throw new Error(r.status === 413 ? `the file is too large (${text})` : text || `upload failed (${r.status})`);
  }
  return r;
}

export const fsUploadUrl = (ws: string, path: string) =>
  `/upload/fs/${encodeURIComponent(ws)}/${path.split("/").map(encodeURIComponent).join("/")}`;
