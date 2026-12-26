import { expect, test } from "@playwright/test";

import { formatRelative } from "../../src/components/feed/relative-time";
import { decodeCursor, encodeCursor, isUuid } from "../../src/lib/feed/cursor";

const ID = "0d74bd27-6092-45e8-b5da-7ab93c9abe70";

test("cursor round-trips, including microsecond timestamps", () => {
  const c = { publishedAt: "2026-12-20T10:15:30.123456+00:00", id: ID };
  const encoded = encodeCursor(c);
  expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/); // URL-safe
  expect(decodeCursor(encoded)).toEqual(c);
});

test("malformed cursors decode to null instead of throwing", () => {
  for (const raw of [null, "", "abc", "!!!", encodeCursor({ publishedAt: "not a date", id: ID }),
    encodeCursor({ publishedAt: "2026-12-20T10:00:00Z", id: "x" }), "a".repeat(500)]) {
    expect(decodeCursor(raw)).toBeNull();
  }
});

test("isUuid", () => {
  expect(isUuid(ID)).toBe(true);
  expect(isUuid("not-a-uuid")).toBe(false);
  expect(isUuid(`${ID}x`)).toBe(false);
});

test("formatRelative", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  expect(formatRelative("2026-12-20T11:59:40Z", now)).toBe("just now");
  expect(formatRelative("2026-12-20T11:15:00Z", now)).toBe("45m ago");
  expect(formatRelative("2026-12-20T07:00:00Z", now)).toBe("5h ago");
  expect(formatRelative("2026-12-17T12:00:00Z", now)).toBe("3d ago");
  expect(formatRelative("2026-11-01T12:00:00Z", now)).toBe("1 Nov");
  expect(formatRelative("2026-12-20T12:05:00Z", now)).toBe("just now"); // clock skew
});
