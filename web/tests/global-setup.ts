// Reads local Supabase settings once, so tests can create users through the
// Auth admin API and read emails from Mailpit. Fails fast if the stack is down.
import { execFileSync } from "node:child_process";
import path from "node:path";

export default async function globalSetup() {
  if (process.env.E2E_SUPABASE_SERVICE_ROLE_KEY) return;

  let output: string;
  try {
    output = execFileSync("npx", ["supabase", "status", "-o", "env"], {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    throw new Error("Local Supabase is not running. Start it with `npm run db:start` at the repo root.");
  }

  const env = Object.fromEntries(
    output
      .split("\n")
      .map((line) => line.match(/^([A-Z_0-9]+)="?(.*?)"?$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1], m[2]]),
  );

  const apiUrl = env.API_URL ?? "";
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(apiUrl)) {
    throw new Error(`Refusing to run e2e tests against a non-local Supabase (${apiUrl}).`);
  }

  process.env.E2E_SUPABASE_URL = apiUrl;
  process.env.E2E_SUPABASE_SERVICE_ROLE_KEY = env.SERVICE_ROLE_KEY;
  process.env.E2E_MAILPIT_URL = env.MAILPIT_URL ?? "http://127.0.0.1:54324";
}
