import { expect, test } from "@playwright/test";

import { deployEnvProblems } from "../../src/lib/deploy-env";
import { getSiteUrl } from "../../src/lib/site-url";

const legacyKey = (role: string) =>
  `header.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;

const hosted = {
  VERCEL: "1",
  VERCEL_PROJECT_PRODUCTION_URL: "inshortsai.vercel.app",
  NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
};

test.describe("deployEnvProblems", () => {
  test("accepts a correct deployment, with or without an explicit site URL", () => {
    expect(deployEnvProblems(hosted)).toEqual([]);
    expect(deployEnvProblems({ ...hosted, NEXT_PUBLIC_SITE_URL: "https://news.example.com" })).toEqual([]);
    expect(deployEnvProblems({ ...hosted, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: legacyKey("anon") })).toEqual([]);
  });

  test("local builds may use localhost or have nothing set", () => {
    expect(deployEnvProblems({})).toEqual([]);
    expect(
      deployEnvProblems({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }),
    ).toEqual([]);
  });

  test("a deployment without settings lists every missing one", () => {
    expect(deployEnvProblems({ VERCEL: "1" })).toHaveLength(3);
  });

  for (const [name, value] of [
    ["NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321"],
    ["NEXT_PUBLIC_SUPABASE_URL", "not a url"],
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "your-publishable-key"],
    ["NEXT_PUBLIC_SITE_URL", "http://localhost:3000"],
  ]) {
    test(`a deployment refuses ${name}=${value}`, () => {
      const problems = deployEnvProblems({ ...hosted, [name]: value });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(name);
    });
  }

  for (const key of ["sb_secret_abc123", legacyKey("service_role")]) {
    test(`a secret key is refused everywhere and not printed (${key.slice(0, 10)})`, () => {
      const problems = deployEnvProblems({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key });
      expect(problems).toHaveLength(1);
      expect(problems[0]).not.toContain(key);
    });
  }
});

test("site URL: explicit setting, then Vercel's domain, then localhost", () => {
  const vercel = { VERCEL_PROJECT_PRODUCTION_URL: "inshortsai.vercel.app" };
  expect(getSiteUrl({ ...vercel, NEXT_PUBLIC_SITE_URL: "https://news.example.com/" })).toBe("https://news.example.com");
  expect(getSiteUrl(vercel)).toBe("https://inshortsai.vercel.app");
  expect(getSiteUrl({})).toBe("http://localhost:3000");
});
