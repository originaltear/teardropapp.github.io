/**
 * Whether an account has picked a username, and the automatic one for people
 * who sign in with Apple.
 *
 * Every answer here has three outcomes, not two. "Could not ask" must never be
 * read as "has none": without a connection that sent existing people to the
 * sign-up screen, and could have given an Apple account a new name.
 */
import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { startWelcome } from './welcome';

export type UsernameState = 'yes' | 'no' | 'unknown';

/** The database answered and said no, as opposed to never being reached. */
const wasRefused = (error: { code?: string }) => !!error.code;

export async function lookupUsername(userId: string): Promise<UsernameState> {
  const { data, error } = await supabase
    .from('profiles')
    .select('username')
    .eq('id', userId)
    .maybeSingle();
  if (error) return 'unknown';
  return data?.username ? 'yes' : 'no';
}

/**
 * Gives a Sign in with Apple user a username. Call only after lookupUsername
 * has said 'no'.
 *
 * App Store Review Guideline 4 (Sign in with Apple) forbids asking the user to
 * re-enter their name/email after authenticating with Apple — that data is
 * already supplied by Apple. So instead of routing Apple users to the profile-
 * setup screen, we generate a username and seed the display name from the Apple
 * credential. The display name stays editable later in the Profile tab.
 */
export async function autoProvisionAppleProfile(user: User): Promise<UsernameState> {
  // Re-fetch the user first: apple-auth.ts writes the Apple-provided name to
  // user_metadata via updateUser() right after sign-in, which races with the
  // SIGNED_IN event that got us here. A fresh read usually sees the name.
  const { data: freshData } = await supabase.auth.getUser();
  const meta = ((freshData?.user ?? user).user_metadata ?? {}) as Record<string, unknown>;
  const rawName = String(meta.display_name ?? meta.full_name ?? meta.name ?? '').trim();
  const base = rawName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 14) || 'tear';

  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = `${base}_${Math.floor(1000 + Math.random() * 9000)}`.slice(0, 20);
    const { data: taken, error: rpcErr } = await supabase.rpc('is_username_taken', { uname: candidate });
    if (rpcErr) return wasRefused(rpcErr) ? 'no' : 'unknown';
    if (taken) continue;

    const { error } = await supabase
      .from('profiles')
      .update({
        username: candidate,
        // The database caps names at 40 characters; a longer Apple name would
        // fail the whole update and send the person to the setup screen.
        display_name: Array.from(rawName).slice(0, 40).join('').trim() || candidate,
        // Nothing is shared until they have said so, in app/(auth)/welcome.tsx.
        profile_visibility: 'only_me',
      })
      .eq('id', user.id)
      .is('username', null);   // never replace a name someone already has
    if (!error) {
      await startWelcome(user.id);
      return 'yes';
    }
    if (error.code !== '23505') return wasRefused(error) ? 'no' : 'unknown';
  }
  return 'no';
}
