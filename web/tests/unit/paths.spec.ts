import { expect, test } from "@playwright/test";

import { isGuestOnlyPath, isPublicPath, loginPath, safeNextPath } from "../../src/lib/auth/paths";

test.describe("safeNextPath", () => {
  const cases: [string | null | undefined, string][] = [
    ["/settings", "/settings"],
    ["/p/abc?ref=share#top", "/p/abc?ref=share#top"],
    [null, "/"],
    ["", "/"],
    ["settings", "/"],
    ["https://evil.example", "/"],
    ["//evil.example", "/"],
    ["/\\evil.example", "/"],
    ["/\t/evil.example", "/"],
    ["javascript:alert(1)", "/"],
    ["/login", "/"],
    ["/signup?next=/x", "/"],
    ["/auth/confirm?token_hash=x", "/"],
  ];
  for (const [input, expected] of cases) {
    test(`${JSON.stringify(input)} -> ${expected}`, () => {
      expect(safeNextPath(input)).toBe(expected);
    });
  }

  test("custom fallback", () => {
    expect(safeNextPath("https://evil.example", "/onboarding")).toBe("/onboarding");
  });
});

test("public and guest-only paths", () => {
  expect(isPublicPath("/login")).toBe(true);
  expect(isPublicPath("/auth/confirm")).toBe(true);
  expect(isPublicPath("/api/health")).toBe(true);
  expect(isPublicPath("/")).toBe(false);
  expect(isPublicPath("/settings")).toBe(false);
  expect(isPublicPath("/loginx")).toBe(false);
  expect(isPublicPath("/p/abc")).toBe(false);
  expect(isGuestOnlyPath("/signup")).toBe(true);
  expect(isGuestOnlyPath("/auth/confirm")).toBe(false);
});

test("loginPath", () => {
  expect(loginPath("/")).toBe("/login");
  expect(loginPath("/settings")).toBe("/login?next=%2Fsettings");
  expect(loginPath("//evil.example")).toBe("/login");
});
