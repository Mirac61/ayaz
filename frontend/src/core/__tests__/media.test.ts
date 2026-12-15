import { afterEach, expect, test, vi } from "vitest";
import { mediaPicture } from "../media";

const answer = (status: number, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(null, { status, headers }));
const binding = vi.fn(async () => "data:image/png;base64,AAAA");

afterEach(() => {
  vi.unstubAllGlobals();
  binding.mockClear();
});

test("a served picture is its URL, versioned by the file's time", async () => {
  vi.stubGlobal("fetch", answer(200, { "Content-Type": "image/png", "Last-Modified": "Mon, 14 Dec 2026 00:00:00 GMT" }));
  expect(await mediaPicture("/media/background", binding)).toBe(
    `/media/background?v=${Date.parse("Mon, 14 Dec 2026 00:00:00 GMT")}`,
  );
  expect(binding).not.toHaveBeenCalled();
});

test("the size is part of the version, so two changes in one second differ", async () => {
  const headers = { "Content-Type": "image/png", "Last-Modified": "Mon, 14 Dec 2026 00:00:00 GMT" };
  vi.stubGlobal("fetch", answer(200, { ...headers, "Content-Length": "10" }));
  const a = await mediaPicture("/media/background", binding);
  vi.stubGlobal("fetch", answer(200, { ...headers, "Content-Length": "11" }));
  expect(await mediaPicture("/media/background", binding)).not.toBe(a);
});

test("no picture is an empty string, a too large one is an error", async () => {
  vi.stubGlobal("fetch", answer(204));
  expect(await mediaPicture("/media/background", binding)).toBe("");
  vi.stubGlobal("fetch", answer(404, { "Content-Type": "text/plain; charset=utf-8" }));
  expect(await mediaPicture("/media/background", binding)).toBe("");
  expect(binding).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", answer(413));
  await expect(mediaPicture("/media/background", binding)).rejects.toThrow("20 MB");
});

test("without /media/ (a dev server, a failed request) the binding answers", async () => {
  vi.stubGlobal("fetch", answer(200, { "Content-Type": "text/html" }));
  expect(await mediaPicture("/media/background", binding)).toBe("data:image/png;base64,AAAA");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Promise.reject(new TypeError("network"))),
  );
  expect(await mediaPicture("/media/background", binding)).toBe("data:image/png;base64,AAAA");
  expect(binding).toHaveBeenCalledTimes(2);
});
