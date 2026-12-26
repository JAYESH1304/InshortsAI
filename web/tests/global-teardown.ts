// Deletes the accounts the tests created (e2e-...@example.com, see uniqueEmail).
// global-setup.ts has already refused to run against anything but local Supabase.
const TEST_EMAIL = /^e2e-[a-z0-9-]+@example\.com$/;

export default async function globalTeardown() {
  const url = `${process.env.E2E_SUPABASE_URL}/auth/v1/admin/users`;
  const key = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };

  const ids: string[] = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`${url}?page=${page}&per_page=500`, { headers });
    if (!res.ok) return console.warn(`Could not list test accounts: ${res.status}`);
    const { users } = (await res.json()) as { users: { id: string; email?: string }[] };
    ids.push(...users.filter((u) => TEST_EMAIL.test(u.email ?? "")).map((u) => u.id));
    if (users.length < 500) break;
  }

  let failed = 0;
  for (let i = 0; i < ids.length; i += 10) {
    const results = await Promise.all(
      ids.slice(i, i + 10).map((id) => fetch(`${url}/${id}`, { method: "DELETE", headers })),
    );
    failed += results.filter((r) => !r.ok).length;
  }
  if (failed > 0) console.warn(`Could not delete ${failed} of ${ids.length} test accounts.`);
}
