import { expect, test } from "vitest";
import { withProps } from "../componentProps";

const page = "http://127.0.0.1:5000/__ayaz_preview?file=src%2FUserCard.tsx";

test("a JSON object lands in the URL, beside the file", () => {
  const url = new URL(withProps(page, '{ "user": { "name": "Ada & Bo" } }'));
  expect(url.searchParams.get("file")).toBe("src/UserCard.tsx");
  expect(JSON.parse(url.searchParams.get("props")!)).toEqual({ user: { name: "Ada & Bo" } });
});

test("no text means no props", () => {
  expect(withProps(page, "  ")).toBe(page);
});

test.each(["{", "[1]", "1", '"a"', "null"])("%s is refused", (text) => {
  expect(() => withProps(page, text)).toThrow(/JSON/);
});
