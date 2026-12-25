import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Session, User } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import { supabase } from './supabase';
import { clearCriesCache, syncLocalToSupabase } from './storage';
import { forgetCryVisibility } from './social';
import { forgetProfile } from './profile';
import { forgetPhotos } from '../components/Photo';
import { lockState, removeLock } from './lock';
import { autoProvisionAppleProfile, lookupUsername } from './account-setup';
import { endWelcome, isWelcomePending } from './welcome';

/** The last account known to have a username, so opening offline goes straight in. */
const KNOWN_KEY = 'teardrop_username_known';

type AuthCtx = {
  session: Session | null;
  loading: boolean;
  hasUsername: boolean | null; // null = still checking, or could not ask
  refreshUsername: () => Promise<void>;
  /** A new account that has not been through app/(auth)/welcome.tsx yet. */
  welcoming: boolean;
  finishWelcome: () => Promise<void>;
};

const AuthContext = createContext<AuthCtx>({
  session: null,
  loading: true,
  hasUsername: null,
  refreshUsername: async () => {},
  welcoming: false,
  finishWelcome: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasUsername, setHasUsername] = useState<boolean | null>(null);

  const [welcoming, setWelcoming] = useState(false);

  const checkingFor = useRef<string | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);

  function stopChecking() {
    checkingFor.current = null;
    if (retry.current) clearTimeout(retry.current);
  }

  async function checkUsername(user: User, attempt = 0) {
    stopChecking();
    checkingFor.current = user.id;

    let state = await lookupUsername(user.id);
    // Sign in with Apple users must not be sent to a profile-setup screen that
    // re-asks for their name (Guideline 4). Everyone else picks a username.
    if (state === 'no' && user.app_metadata?.provider === 'apple') {
      state = await autoProvisionAppleProfile(user);
    }
    const known = state === 'unknown'
      && (await AsyncStorage.getItem(KNOWN_KEY).catch(() => null)) === user.id;

    const pending = await isWelcomePending(user.id);

    // Signed out or switched account while we asked.
    if (checkingFor.current !== user.id) return;

    if (state === 'unknown') {
      // Not reached. Nobody is sent to set up a profile on a guess: they stay
      // where they are, and we ask again until there is an answer.
      if (known) { setWelcoming(pending); setHasUsername(true); }
      retry.current = setTimeout(
        () => checkUsername(user, attempt + 1), Math.min(3000 * 2 ** attempt, 60000),
      );
      return;
    }
    setWelcoming(pending);
    setHasUsername(state === 'yes');
    if (state === 'yes') AsyncStorage.setItem(KNOWN_KEY, user.id).catch(() => {});
  }

  async function refreshUsername() {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) await checkUsername(session.user);
  }

  async function finishWelcome() {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) await endWelcome(session.user.id);
    setWelcoming(false);
  }

  useEffect(() => {
    // Rehydrate session on mount
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
      if (session) {
        checkUsername(session.user);
        // Push any cries logged while offline (the pending queue) — without
        // this they only synced on a fresh SIGNED_IN, so a logged-in user who
        // saved offline wouldn't see them again until next login.
        syncLocalToSupabase(session.user.id, session.user.email ?? undefined)
          .catch(e => console.warn('[auth] sync-on-start failed:', e));
      }
    });

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        // Without a connection an expired login arrives here as "nobody". Only a
        // real sign-out means that; until then the person stays logged in.
        if (session || event === 'SIGNED_OUT') setSession(session);

        // When a user signs in, upload any locally stored guest cries to their account
        if (event === 'SIGNED_IN' && session) {
          checkUsername(session.user);
          syncLocalToSupabase(session.user.id, session.user.email ?? undefined)
            .catch(e => console.warn('[auth] sync-on-login failed:', e));
        }
        // Back online after a while: send what was logged in the meantime.
        if (event === 'TOKEN_REFRESHED' && session) {
          if (!checkingFor.current) checkUsername(session.user);
          syncLocalToSupabase(session.user.id, session.user.email ?? undefined)
            .catch(e => console.warn('[auth] sync-on-refresh failed:', e));
        }
        if (event === 'SIGNED_OUT') {
          stopChecking();
          setHasUsername(null);
          setWelcoming(false);
          clearCriesCache();
          forgetCryVisibility();
          forgetProfile();
          forgetPhotos();
          // The next person must not be shut out by a code they never chose.
          if (lockState().status === 'on') removeLock();
        }
      }
    );

    // ── Android OAuth deep-link handler ──────────────────────────────────────
    // On Android we open OAuth in the full browser (Linking.openURL) rather
    // than a Custom Tab, because Custom Tabs don't dispatch exp:// intents.
    // When Chrome redirects to exp://192.168.x.x:8081?code=XXX, Android
    // routes the intent to Expo Go. We catch it here and exchange the code.
    const handleUrl = async ({ url }: { url: string }) => {
      // Never log the URL itself — OAuth callbacks carry auth codes/tokens.
      console.log('[auth] incoming deep link (contents redacted)');

      // PKCE flow: teardrop://?code=XXX
      if (url.includes('code=') && !url.includes('#')) {
        const { error } = await supabase.auth.exchangeCodeForSession(url);
        if (error) console.warn('[auth] exchangeCodeForSession failed:', error.message);
        return;
      }

      // Implicit flow: teardrop://#access_token=XXX&refresh_token=YYY
      if (url.includes('access_token=')) {
        const fragment = url.split('#')[1] ?? url.split('?')[1] ?? '';
        const params = new URLSearchParams(fragment);
        const accessToken = params.get('access_token');
        const refreshToken = params.get('refresh_token');
        if (accessToken && refreshToken) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) console.warn('[auth] setSession failed:', error.message);
        }
      }
    };

    const linkingSub = Linking.addEventListener('url', handleUrl);

    // Handle cold-start: app opened directly from the exp:// deep link
    Linking.getInitialURL().then(url => {
      if (url?.includes('code=')) handleUrl({ url });
    });

    return () => {
      stopChecking();
      subscription.unsubscribe();
      linkingSub.remove();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ session, loading, hasUsername, refreshUsername, welcoming, finishWelcome }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() { return useContext(AuthContext); }
