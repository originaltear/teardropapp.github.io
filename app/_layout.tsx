import { useEffect, useRef, useState } from 'react';
import { AppState, View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Stack, useRouter, useSegments, usePathname, type ErrorBoundaryProps } from 'expo-router';
import * as Sentry from '@sentry/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthProvider, useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { backfillCountries } from '../lib/geo-backfill';
import { registerPushToken, clearBadge } from '../lib/notifications';
import { checkForUpdate } from '../lib/update-check';
import { featuresKnown, isFeatureOn, loadFeatures } from '../lib/flags';
import { lockState, useLock } from '../lib/lock';
import { track, trackOpen } from '../lib/track';
import { setAudioModeAsync } from 'expo-audio';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import {
  initPurchases, syncCrystalTear, invalidatePremiumCache, lastKnownPro, proStatus, onProChange,
} from '../lib/purchases';
import { initAds } from '../lib/ads';
import { ThemeContext, loadSavedTheme, saveTheme, DEFAULT_THEME, type ThemeDef } from '../lib/themes';
import { AchievementToastProvider } from '../components/AchievementToastProvider';
import { DialogHost } from '../components/DialogHost';
import { LockGate } from '../components/LockScreen';
import { onShortcut, takeShortcut } from '../modules/teardrop-phone';
import { askMap, plan } from '../lib/shortcuts';
import { SplashGate } from '../components/AppSplash';
import { ONBOARDING_KEY } from './onboarding';
import { Tear } from '../components/EmotionIcon';
import { TEXT_SECONDARY } from '../lib/colors';

// ─── Crash reporting ──────────────────────────────────────────────────────────
// Runs before anything else so an error during startup is still captured.
//
// Deliberately stricter than Sentry's documented defaults, because of what this
// app holds: a cry can carry a note, a photo, a voice recording and a location.
// None of that may ever leave the device for a third party.

Sentry.init({
  dsn: 'https://beb08ee71d5c277599cc36b303d81eb0@o4511861375041536.ingest.de.sentry.io/4511861389918288',

  // The docs suggest true. We don't: it attaches IP addresses and user
  // identifiers to every event, which the privacy policy doesn't cover.
  sendDefaultPii: false,

  // Errors are the point here. A fifth of traces is enough to spot a slow
  // screen and leaves plenty of headroom in the free quota as usage grows.
  tracesSampleRate: 0.2,

  // Errors thrown while developing would drown the real ones from real phones.
  enabled: !__DEV__,
});

// ─── Root navigation + providers ──────────────────────────────────────────────

function RootNav() {
  const { session, loading, hasUsername, welcoming } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const notifListenerRef = useRef<Notifications.EventSubscription | null>(null);

  // ── Auth routing ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (loading) return;
    const segs = segments as string[];
    const inAuth   = segs[0] === '(auth)';
    const onSetup  = inAuth && segs[1] === 'setup-profile';
    const onWelcome = inAuth && segs[1] === 'welcome';
    const onOnboarding = segs[0] === 'onboarding';

    // Don't interrupt onboarding
    if (onOnboarding) return;

    if (!session) return; // Guest — free to roam

    if (hasUsername === null) return;

    if (!hasUsername && !onSetup) {
      router.replace('/(auth)/setup-profile');
    } else if (hasUsername && welcoming) {
      // Also when the app was closed halfway through.
      if (!onWelcome) router.replace('/(auth)/welcome');
    } else if (hasUsername && inAuth) {
      router.replace('/(tabs)/');
    }
  }, [session, loading, hasUsername, welcoming, segments]);

  // ── RevenueCat init + Crystal Tear sync ──────────────────────────────────
  useEffect(() => {
    if (loading) return;   // not known yet who this is
    initPurchases(session?.user.id ?? null).catch(() => {});
    if (session?.user.id) {
      // Defer Crystal Tear sync — not critical for startup, runs in background
      const t = setTimeout(() => syncCrystalTear(session!.user.id), 3000);
      return () => clearTimeout(t);
    }
  }, [session?.user.id, loading]);

  // ── Backfill missing countries ────────────────────────────────────────────
  // Deferred well past startup: this is repair work on old rows, it competes
  // with nothing, and whatever it does not finish is picked up next launch.
  useEffect(() => {
    if (!session?.user.id) return;
    const t = setTimeout(() => { backfillCountries(); }, 8000);
    return () => clearTimeout(t);
  }, [session?.user.id]);

  // ── Push token registration ───────────────────────────────────────────────
  useEffect(() => {
    if (session && hasUsername) {
      registerPushToken({ ask: false });
    }
  }, [session?.user.id, hasUsername]);

  // ── Feature switches (never waited on) ──────────────────────────────────
  useEffect(() => {
    loadFeatures();
  }, []);

  // ── One count a day of who opened the app (lib/track.ts) ─────────────────
  useEffect(() => {
    if (!session || !hasUsername) return;
    trackOpen();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') trackOpen(); });
    return () => sub.remove();
  }, [session?.user.id, hasUsername]);

  // ── Update prompt (deferred so it never competes with startup work) ───────
  useEffect(() => {
    const t = setTimeout(checkForUpdate, 4000);
    return () => clearTimeout(t);
  }, []);

  // ── Audio session: voice notes must be audible with the iOS silent switch on
  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
  }, []);

  // ── Ads: iOS App Tracking Transparency + GDPR/UMP consent, then init AdMob.
  //    Self-contained and best-effort; failures never block the app.
  useEffect(() => {
    initAds();
  }, []);

  // ── Handle notification taps (background / quit state) ───────────────────
  //
  // Cold-start gotcha: when the app is launched BY a notification tap,
  // getLastNotificationResponseAsync resolves before the navigator is mounted.
  // Navigating at that point throws ("Attempted to navigate before mounting
  // the Root Layout") and the tap silently did nothing — the app opened on
  // the map instead of the cry. We queue the route and flush it once auth
  // has resolved (navigator mounted). Taps are also deduped because newer
  // expo-notifications fires BOTH the listener and the last-response promise
  // for the same cold-start tap.
  const pendingRouteRef = useRef<string | null>(null);
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const routerReadyRef = useRef(false);
  const lastHandledTapRef = useRef<string | null>(null);

  useEffect(() => {
    if (loading) return;
    routerReadyRef.current = true;
    if (pendingRouteRef.current) {
      const route = pendingRouteRef.current;
      pendingRouteRef.current = null;
      // Give the freshly mounted navigator one frame before pushing
      const t = setTimeout(() => {
        try { router.push(route as any); } catch (e) {
          console.warn('[notifications] deferred navigation failed:', e);
        }
      }, 300);
      return () => clearTimeout(t);
    }
  }, [loading]);

  useEffect(() => {
    Notifications.getLastNotificationResponseAsync().then(response => {
      if (response) handleNotificationResponse(response);
    });

    notifListenerRef.current = Notifications.addNotificationResponseReceivedListener(
      handleNotificationResponse,
    );

    return () => {
      notifListenerRef.current?.remove();
    };
  }, []);

  // ── Picked on the app icon ──────────────────────────────────────────────
  // Once they are in: signed up, past the introduction, and past the lock.
  const { locked } = useLock();
  const place = (segments as string[])[0];
  const inside = !loading && !locked && place !== 'onboarding' && place !== '(auth)'
    && (!session || (hasUsername === true && !welcoming));
  useEffect(() => {
    if (!inside) return;
    const run = async () => {
      await featuresKnown;
      // The wish can arrive before the app is back on the screen, and coming
      // back can lock it. It is kept, and this runs again after either.
      if (AppState.currentState !== 'active' || lockState().locked) return;
      const wish = plan(takeShortcut(), pathnameRef.current);
      if (!wish || !isFeatureOn('app_shortcuts')) return;
      if (wish.goToMap) {
        if (router.canDismiss()) router.dismissAll();
        router.navigate('/(tabs)/');
      }
      askMap(wish.ask);
    };
    run();
    const stop = onShortcut(run);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') run(); });
    return () => { stop(); sub.remove(); };
  }, [inside]);

  function navigateFromNotification(route: string) {
    if (routerReadyRef.current) {
      try {
        router.push(route as any);
      } catch {
        pendingRouteRef.current = route; // navigator not ready after all — retry on flush
      }
    } else {
      pendingRouteRef.current = route;
    }
  }

  function handleNotificationResponse(response: Notifications.NotificationResponse) {
    // Dedupe: the same tap can arrive via both the listener and
    // getLastNotificationResponseAsync on cold start
    const tapKey = response.notification.request.identifier;
    if (tapKey && lastHandledTapRef.current === tapKey) return;
    lastHandledTapRef.current = tapKey ?? null;

    const data = response.notification.request.content.data as Record<string, string> | undefined;
    if (!data) return;
    clearBadge();
    const { type, cry_id } = data;
    if (type) track('push_opened', { type });
    if ((type === 'like' || type === 'comment' || type === 'reply' || type === 'comment_like' || type === 'hug' || type === 'report' || type === 'new_cry') && cry_id) {
      navigateFromNotification(`/cry-detail?id=${cry_id}`);
    } else if (type === 'quick_followup' && cry_id) {
      // Local reminder after a one-tap log (lib/quick-log.ts)
      track('log_opened', { from: 'reminder' });
      navigateFromNotification(`/log-cry?editId=${cry_id}`);
    } else if (type === 'wrapped') {
      // Already watching it: a second copy would stack on top and start over.
      if (pathnameRef.current !== '/wrapped') navigateFromNotification('/wrapped');
    } else if (type === 'month') {
      if (pathnameRef.current !== '/month') navigateFromNotification('/month');
    } else if (type === 'follow' || type === 'friend_request') {
      navigateFromNotification('/(tabs)/notifications');
    }
  }

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: '#0d1117', alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color="#6fe0e6" />
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="paywall"  options={{ presentation: 'modal' }} />
      {/* Story-style recap — full screen so the cards fill the display */}
      <Stack.Screen name="wrapped"  options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="month"    options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="log-cry"  options={{ presentation: 'modal' }} />
      {/* Reached from the feed and from like/comment notifications. A real screen
          rather than an RN <Modal>: a Modal is an Android Dialog with its own
          window, whose soft-input mode JS can't set, which left the comment
          field trapped under the keyboard. */}
      <Stack.Screen name="cry-detail" options={{ presentation: 'modal' }} />
      <Stack.Screen name="friends"       options={{ presentation: 'modal' }} />
      <Stack.Screen name="user-profile"  options={{ presentation: 'modal' }} />
      <Stack.Screen name="my-cries"      options={{ presentation: 'modal' }} />
      <Stack.Screen name="follow-list"   options={{ presentation: 'modal' }} />
    </Stack>
  );
}

// ─── Onboarding gate (checks AsyncStorage before rendering) ──────────────────

function OnboardingGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    // Check AsyncStorage in background — don't block initial render with a spinner
    AsyncStorage.getItem(ONBOARDING_KEY).then(done => {
      if (!done && (segments as string[])[0] !== 'onboarding') {
        router.replace('/onboarding');
      }
    });
  }, []);

  // Render children immediately — no waiting spinner
  return <>{children}</>;
}

// ─── Theme provider wrapper ───────────────────────────────────────────────────

function ThemedApp() {
  const [theme, setThemeState] = useState<ThemeDef>(DEFAULT_THEME);
  const currentUserIdRef = useRef<string | null>(null);
  // Counts up on every change, so a slow answer never undoes a newer one.
  const turnRef = useRef(0);

  // A Pro colour is put back at once if this person had Pro when we last knew
  // for sure, and is only taken away when Pro is certain to have ended.
  async function showSavedTheme(uid: string | null) {
    const turn = ++turnRef.current;
    const show = (t: ThemeDef) => { if (turnRef.current === turn) setThemeState(t); };
    if (!uid) { show(DEFAULT_THEME); return; }
    const saved = await loadSavedTheme(uid);
    if (!saved.premium) { show(saved); return; }
    if (await lastKnownPro(uid)) show(saved);
    const pro = await proStatus();
    if (pro !== null) show(pro ? saved : DEFAULT_THEME);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      currentUserIdRef.current = session?.user.id ?? null;
      showSavedTheme(currentUserIdRef.current);
    });

    // Reset / reload theme when account switches. Never awaited in here:
    // Supabase holds its lock while this runs.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      currentUserIdRef.current = session?.user.id ?? null;
      if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') setTimeout(invalidatePremiumCache, 0);
    });
    // Also when Pro starts or ends.
    const stop = onProChange(() => { showSavedTheme(currentUserIdRef.current); });

    return () => { subscription.unsubscribe(); stop(); };
  }, []);

  function setTheme(t: ThemeDef) {
    turnRef.current += 1;
    setThemeState(t);
    saveTheme(t, currentUserIdRef.current ?? undefined);
  }

  return (
    <KeyboardProvider>
      <ThemeContext.Provider value={{ theme, setTheme }}>
        <AuthProvider>
          <LockGate>
            <SplashGate>
              <AchievementToastProvider>
                <OnboardingGate>
                  <RootNav />
                </OnboardingGate>
              </AchievementToastProvider>
            </SplashGate>
          </LockGate>
          {/* Outside, so the lock can use it before the app itself is there. */}
          <DialogHost />
        </AuthProvider>
      </ThemeContext.Provider>
    </KeyboardProvider>
  );
}

function RootLayout() {
  // Every safe-area measurement in the app reads from this provider. Without
  // it the insets are zero, and anything anchored to a screen edge lands
  // under the system bars on whichever phone has them.
  return (
    <SafeAreaProvider>
      <ThemedApp />
    </SafeAreaProvider>
  );
}

export default Sentry.wrap(RootLayout);

// ─── Crash fallback ───────────────────────────────────────────────────────────
// expo-router renders this instead of a raw red/white screen if anything in the
// tree throws. "Try again" re-renders the route that crashed.

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  console.warn('[root] uncaught render error:', error?.message);
  // expo-router swallows the throw by rendering this screen, so without an
  // explicit capture the crash the user actually saw would never reach Sentry.
  Sentry.captureException(error);
  return (
    <View style={eb.container}>
      <View style={eb.mark}><Tear size={48} filled={false} color="#6fe0e6" /></View>
      <Text style={eb.title}>Something went wrong</Text>
      <Text style={eb.sub}>An unexpected error occurred. Your cries are safe.</Text>
      <TouchableOpacity style={eb.btn} onPress={retry} activeOpacity={0.85}>
        <Text style={eb.btnTxt}>Try again</Text>
      </TouchableOpacity>
    </View>
  );
}

const eb = StyleSheet.create({
  container: {
    flex: 1, backgroundColor: '#0d1117',
    alignItems: 'center', justifyContent: 'center',
    gap: 12, paddingHorizontal: 40,
  },
  mark: { opacity: 0.6 },
  title: { color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  sub: { color: TEXT_SECONDARY, fontSize: 15, textAlign: 'center', lineHeight: 20 },
  btn: {
    marginTop: 12, backgroundColor: '#6fe0e6', borderRadius: 14,
    paddingVertical: 14, paddingHorizontal: 36,
  },
  btnTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
});
