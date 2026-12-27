import { expect, test } from "@playwright/test";

import {
  PASSWORD,
  completeOnboarding,
  createConfirmedUser,
  emailAuthOn,
  getAuthEmailLink,
  login,
  logout,
  uniqueEmail,
} from "./helpers";

test.describe("route protection", () => {
  test("logged-out visitors are sent to login, keeping where they were going", async ({ page }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL("/login?next=%2Fsettings");

    await page.goto("/");
    await expect(page).toHaveURL("/login");
  });

  test("a shared post link asks the visitor to log in first", async ({ page }) => {
    await page.goto("/p/some-post-id");
    await expect(page).toHaveURL("/login?next=%2Fp%2Fsome-post-id");
    await expect(page.getByText("Log in to read the post that was shared with you.")).toBeVisible();
  });

  test("protected API routes return 401 JSON, not a redirect", async ({ request }) => {
    const res = await request.get("/api/anything", { maxRedirects: 0 });
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "Authentication required" });
  });

  test("health check is public", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", categories: 8 });
  });
});

test.describe("signup form", () => {
  test("shows validation errors", async ({ page }) => {
    await page.goto("/signup");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Enter your name")).toBeVisible();
    await expect(page.getByText("Enter a valid email address")).toBeVisible();

    await page.getByLabel("Name").fill("Weak");
    await page.getByLabel("Email").fill(uniqueEmail("weak"));
    await page.getByLabel("Password").fill("password");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("#password-error")).toHaveText(
      "At least 8 characters, including a letter and a number.",
    );
    // Typed values are kept (except the password).
    await expect(page.getByLabel("Name")).toHaveValue("Weak");
  });
});

test.describe("signup without email (the default)", () => {
  test.skip(emailAuthOn, "only when auth emails are off");

  test("sign up, pick interests, land on home: no email step", async ({ page }) => {
    await page.goto("/signup");
    await page.getByLabel("Name").fill("Meera Iyer");
    await page.getByLabel("Email").fill(uniqueEmail("signup"));
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();

    await completeOnboarding(page, ["AI Research and Breakthroughs"]);
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("list", { name: "News" })).toBeVisible();
  });

  test("a shared post link survives signup and onboarding", async ({ page }) => {
    await page.goto("/p/shared-456");
    await page.getByRole("link", { name: "Create an account" }).click();
    await page.getByLabel("Name").fill("Shared Reader");
    await page.getByLabel("Email").fill(uniqueEmail("shared"));
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();

    await completeOnboarding(page, ["Big Tech Announcements"]);
    await expect(page).toHaveURL("/p/shared-456");
  });

  test("the same email cannot sign up twice", async ({ page }) => {
    const user = await createConfirmedUser();
    await page.goto("/signup");
    await page.getByLabel("Name").fill("Copy Cat");
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page).toHaveURL(/\/signup/);
  });

  test("an account created while confirmation was on gets a clear message", async ({ page }) => {
    const user = await createConfirmedUser({ unconfirmed: true });
    await login(page, user.email);
    await expect(page.getByText("This account isn't activated yet.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Resend confirmation email" })).toHaveCount(0);
  });

  test("password reset is hidden; signed-in users change it in Settings", async ({ page }) => {
    const user = await createConfirmedUser();
    await page.goto("/login");
    await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveCount(0);
    expect((await page.goto("/forgot-password"))!.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "We couldn't find that" })).toBeVisible();

    await login(page, user.email);
    await completeOnboarding(page, ["AI Research and Breakthroughs"]);
    await page.goto("/settings");
    await page.getByRole("link", { name: "Change password" }).click();
    await page.getByLabel("New password", { exact: true }).fill("BrandNew456");
    await page.getByLabel("Confirm new password").fill("BrandNew456");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByText("Your password has been updated.")).toBeVisible();

    await logout(page);
    await login(page, user.email, user.password);
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    await login(page, user.email, "BrandNew456");
    await expect(page).toHaveURL("/");
  });
});

test.describe("signup with email confirmation", () => {
  test.skip(!emailAuthOn, "run with NEXT_PUBLIC_EMAIL_AUTH=on (see helpers.ts)");

  test("sign up, confirm email, pick interests, land on home", async ({ page }) => {
    const email = uniqueEmail("signup");

    await page.goto("/signup");
    await page.getByLabel("Name").fill("Asha Rao");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Check your email")).toBeVisible();

    // Can't log in before confirming.
    await login(page, email);
    await expect(page.getByText("Please confirm your email address first")).toBeVisible();
    // Supabase throttles repeat emails to one address (auth.email.max_frequency = 1s
    // locally). Signup sent one moments ago, so wait out the throttle window.
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Resend confirmation email" }).click();
    await expect(page.getByText("Confirmation email sent")).toBeVisible();

    await page.goto(await getAuthEmailLink(page, email, "Confirm your InshortsAI account"));
    await expect(page).toHaveURL(/\/onboarding/);

    // Continue stays disabled until something is picked.
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await completeOnboarding(page, ["AI Research and Breakthroughs", "AI Safety and Risks"]);

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("list", { name: "News" })).toBeVisible();

    // Session survives a reload; onboarding is not shown again.
    await page.reload();
    await expect(page.getByRole("list", { name: "News" })).toBeVisible();
    await page.goto("/onboarding");
    await expect(page).toHaveURL("/");

    // Profile and interests were saved.
    await page.goto("/settings");
    await expect(page.getByLabel("Name")).toHaveValue("Asha Rao");
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await expect(page.getByRole("checkbox", { name: /AI Research and Breakthroughs/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /AI Safety and Risks/ })).toBeChecked();
  });

  test("a shared post link survives signup, confirmation and onboarding", async ({ page }) => {
    const email = uniqueEmail("shared");
    await page.goto("/p/shared-123");
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL("/signup?next=%2Fp%2Fshared-123");

    await page.getByLabel("Name").fill("Shared Reader");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Check your email")).toBeVisible();

    await page.goto(await getAuthEmailLink(page, email, "Confirm your InshortsAI account"));
    await completeOnboarding(page, ["Big Tech Announcements"]);
    // The post id is made up, so this ends on the not-found page; what matters is the destination.
    await expect(page).toHaveURL("/p/shared-123");
    await expect(page.getByRole("heading", { name: "We couldn't find that" })).toBeVisible();
  });
});

test.describe("login and logout", () => {
  test("wrong password, then login returns to the requested page via onboarding", async ({ page }) => {
    const user = await createConfirmedUser({ name: "Ravi" });

    await login(page, user.email, "WrongPass1");
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue(user.email);

    await page.goto("/settings");
    await expect(page).toHaveURL("/login?next=%2Fsettings");
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(user.password);
    await page.getByRole("button", { name: "Log in" }).click();

    // Not onboarded yet, so onboarding comes first, then the original page.
    await completeOnboarding(page, ["AI Startups and Funding"]);
    await expect(page).toHaveURL("/settings");

    // Signed-in users are sent away from guest pages.
    await page.goto("/login");
    await expect(page).toHaveURL("/");

    await logout(page);
    await expect(page.getByText("You've been logged out.")).toBeVisible();
    await page.goto("/");
    await expect(page).toHaveURL("/login");
  });

  test("open redirects are blocked", async ({ page }) => {
    const user = await createConfirmedUser();
    await login(page, user.email, user.password, "/login?next=https%3A%2F%2Fevil.example%2F");
    await completeOnboarding(page, ["AI Models and Benchmarks"]);
    await expect(page).toHaveURL("/");
  });
});

test.describe("settings", () => {
  test("edit name and interests; changes persist", async ({ page }) => {
    const user = await createConfirmedUser({ name: "Old Name" });
    await login(page, user.email);
    await completeOnboarding(page, ["AI Models and Benchmarks"]);

    await page.goto("/settings");
    await expect(page.getByLabel("Email")).toHaveValue(user.email);

    await page.getByLabel("Name").fill("New Name");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved.")).toBeVisible();

    await page.getByRole("checkbox", { name: /AI Models and Benchmarks/ }).uncheck();
    await expect(page.getByRole("button", { name: "Save interests" })).toBeDisabled();
    await page.getByRole("checkbox", { name: /AI in Science and Medicine/ }).check();
    await page.getByRole("checkbox", { name: /Practical AI Use Cases/ }).check();
    await page.getByRole("button", { name: "Save interests" }).click();
    await expect(page.getByText("Interests saved.")).toBeVisible();

    await page.reload();
    await expect(page.getByLabel("Name")).toHaveValue("New Name");
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await expect(page.getByRole("checkbox", { name: /Practical AI Use Cases/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /AI in Science and Medicine/ })).toBeChecked();
  });
});

test.describe("password reset", () => {
  test.skip(!emailAuthOn, "run with NEXT_PUBLIC_EMAIL_AUTH=on (see helpers.ts)");

  test("reset via email link, then only the new password works", async ({ page }) => {
    const user = await createConfirmedUser();
    const newPassword = "BrandNew456";
    await login(page, user.email);
    await completeOnboarding(page, ["AI Safety and Risks"]);
    await logout(page);

    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(user.email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText("If an account exists for that email")).toBeVisible();

    const link = await getAuthEmailLink(page, user.email, "Reset your InshortsAI password");
    await page.goto(link);
    await expect(page).toHaveURL("/update-password");

    await page.getByLabel("New password", { exact: true }).fill(newPassword);
    await page.getByLabel("Confirm new password").fill("Different789");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByText("Passwords do not match")).toBeVisible();

    await page.getByLabel("New password", { exact: true }).fill(newPassword);
    await page.getByLabel("Confirm new password").fill(newPassword);
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page).toHaveURL("/settings?notice=password-updated");
    await expect(page.getByText("Your password has been updated.")).toBeVisible();

    await logout(page);

    // The reset link only works once.
    await page.goto(link);
    await expect(page).toHaveURL("/auth/error");

    await login(page, user.email, user.password);
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    await login(page, user.email, newPassword);
    await expect(page).toHaveURL("/");
  });

  test("reset request does not reveal whether an account exists", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(uniqueEmail("nobody"));
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText("If an account exists for that email")).toBeVisible();
  });
});
