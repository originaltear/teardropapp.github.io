/**
 * Resetting a forgotten password with a code sent by email.
 *
 * Needs an SMTP server on the project (Supabase's own only writes to the team)
 * and `{{ .Token }}` in its "Reset password" template. Until then the link on
 * the login screen stays hidden behind the `password_reset` switch.
 *
 * Both return what to show the person, or null when it went well.
 */
import { supabase } from './supabase';
import { errorText, isUnreachable, NEEDS_CONNECTION } from './reach';

export const MIN_PASSWORD = 6;

const clean = (email: string) => email.trim().toLowerCase();

export async function requestResetCode(email: string): Promise<string | null> {
  if (!/^\S+@\S+\.\S+$/.test(clean(email))) return 'Please enter your email.';
  const { error } = await supabase.auth.resetPasswordForEmail(clean(email));
  if (!error) return null;
  if (isUnreachable(error)) return NEEDS_CONNECTION;
  if (error.status === 429) return 'A code was just sent. Wait a minute before asking for a new one.';
  console.warn('[password-reset] request failed:', error.message);
  return "We couldn't send the code. Try again, or write to hello.teardropapp@gmail.com.";
}

export async function setNewPassword(email: string, code: string, password: string): Promise<string | null> {
  if (!/^\d{6}$/.test(code)) return 'The code has 6 digits.';
  // Checked before the code is used, since it only works once.
  if (password.length < MIN_PASSWORD) return `The password must be at least ${MIN_PASSWORD} characters.`;

  // A retry after the password was refused: the code is spent, but it already
  // logged this person in.
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user.email !== clean(email)) {
    const { error } = await supabase.auth.verifyOtp({ email: clean(email), token: code, type: 'recovery' });
    if (error) {
      return isUnreachable(error)
        ? NEEDS_CONNECTION
        : "That code didn't work. It may be old or mistyped. You can ask for a new one.";
    }
  }
  const { error } = await supabase.auth.updateUser({ password });
  // Choosing the password they already had is fine: they are in.
  if (!error || error.code === 'same_password') return null;
  return errorText(error);
}
