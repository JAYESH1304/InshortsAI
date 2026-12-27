/**
 * Auth emails (signup confirmation, password reset). Off until the site has its own
 * email domain: people sign up and are logged in straight away.
 *
 * Turning it on takes two switches that must match:
 *  1. NEXT_PUBLIC_EMAIL_AUTH=on (then rebuild / redeploy), and
 *  2. Supabase → Authentication → "Confirm email" on, with custom SMTP set up.
 * See docs/deployment.md.
 */
export const emailAuthEnabled = process.env.NEXT_PUBLIC_EMAIL_AUTH === "on";

export const EMAIL_OFF_MESSAGE = "Emails are turned off for now. Ask the InshortsAI team for help.";
