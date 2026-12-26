// Map Supabase Auth error codes to messages that are safe and useful to show users.
// Unknown errors get a generic message; the real one goes to server logs.

type AuthErrorLike = { code?: string; message: string; status?: number };

const MESSAGES: Record<string, string> = {
  invalid_credentials: "Incorrect email or password.",
  email_not_confirmed: "Please confirm your email address first. Check your inbox for the link.",
  over_request_rate_limit: "Too many attempts. Please wait a minute and try again.",
  over_email_send_rate_limit: "Too many emails sent. Please wait a few minutes and try again.",
  weak_password: "That password is too weak. Use at least 8 characters with letters and numbers.",
  user_already_exists: "An account with this email already exists. Try logging in.",
  email_exists: "An account with this email already exists. Try logging in.",
  same_password: "Your new password must be different from your current one.",
  signup_disabled: "Sign-ups are currently closed.",
};

export function authErrorMessage(error: AuthErrorLike): string {
  return (error.code && MESSAGES[error.code]) || "Something went wrong. Please try again.";
}
