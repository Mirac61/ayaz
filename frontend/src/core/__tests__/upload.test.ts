import { afterEach, expect, test, vi } from "vitest";
import { fsUploadUrl, upload } from "../upload";

afterEach(() => vi.unstubAllGlobals());

test("the upload URL keeps the folders and escapes every name", () => {
  expect(fsUploadUrl("ws 1", "assets/a b#1.png")).toBe("/upload/fs/ws%201/assets/a%20b%231.png");
});

test("the body goes as it is, with the header the backend asks for", async () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const blob = new Blob(["png"]);
  await upload("/upload/fs/w/a.png", blob);
  expect(fetchMock).toHaveBeenCalledWith("/upload/fs/w/a.png", { method: "POST", headers: { "X-Ayaz-Upload": "1" }, body: blob });
});

test("a taken name says exists, a big body says too large, anything else says what the backend said", async () => {
  const answer = (status: number, text = "") =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(text, { status })),
    );
  answer(409, "exists");
  await expect(upload("/u", new Uint8Array(1))).rejects.toThrow(/exist/);
  answer(413, "larger than 64 MB");
  await expect(upload("/u", new Uint8Array(1))).rejects.toThrow("too large");
  answer(400, "outside the workspace\n");
  await expect(upload("/u", new Uint8Array(1))).rejects.toThrow("outside the workspace");
  answer(500);
  await expect(upload("/u", new Uint8Array(1))).rejects.toThrow("upload failed (500)");
});
