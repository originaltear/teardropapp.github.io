// Platform-specific: iOS + Android (Android notification channel, iOS badge)
/**
 * Push notification registration + local notification handler.
 *
 * Architecture:
 *  - Once permission is given, registerPushToken() stores the Expo push token in profiles.push_token
 *  - A Supabase Edge Function (send-push) is triggered by a DB webhook on
 *    notifications INSERT and calls the Expo Push API
 *  - On Android the default channel is created automatically by the plugin;
 *    this file ensures it exists at runtime too.
 *
 * Requirements to enable push (one-time setup, done outside this file):
 *  1. Run `eas login && eas init` to link the project and get a project ID
 *  2. Add the project ID to app.json under expo.extra.eas.projectId
 *  3. For Android: upload FCM v1 service-account key to EAS dashboard
 *  4. Rebuild the app with `npx expo run:android`
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { featuresKnown, isFeatureOn } from './flags';
import { supabase } from './supabase';
import { track } from './track';
import { requestPermission } from './permission-queue';

// ─── Global handler (shown while app is foregrounded) ─────────────────────────

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// ─── Android channel ──────────────────────────────────────────────────────────

async function ensureAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', {
    name: 'Teardrop',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 100, 200],
    lightColor: '#6fe0e6',
    showBadge: true,
  });
}

// ─── Token registration ───────────────────────────────────────────────────────

/**
 * Registers the Expo push token in the user's profile, asking for permission
 * first unless `ask` is false. Safe to call multiple times — silently no-ops if
 * permission is denied or EAS is not configured.
 *
 * At login it runs with `ask: false`: the question itself waits for a moment
 * that explains it (lib/push-ask.ts), and this only refreshes the token for
 * someone who already said yes.
 */
export async function registerPushToken({ ask = true }: { ask?: boolean } = {}): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  try {
    await ensureAndroidChannel();

    // Ask for permission
    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted' && ask) {
      // Queued so it can't sit on top of the location or tracking prompts
      // (see lib/permission-queue.ts).
      const { status } = await requestPermission(() =>
        Notifications.requestPermissionsAsync()
      );
      finalStatus = status;
      track('permission', { which: 'notifications', answer: status });
    }
    if (finalStatus !== 'granted') {
      // A token left behind from before (say, ahead of a reinstall) still gets
      // an "ok" from Expo but is never delivered. Clearing it stops the server
      // sending into nothing.
      console.log('[notifications] Push permission denied — clearing token');
      await clearPushToken();
      return;
    }

    // Project ID injected by eas init into app.json → expo.extra.eas.projectId
    const projectId: string | undefined =
      (Constants.expoConfig?.extra as any)?.eas?.projectId ??
      Constants.easConfig?.projectId ??
      '6983c0e9-26de-4056-b0f5-5cef62d50bc3'; // fallback: hardcoded from eas init

    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });

    const token = tokenData.data;

    // Persist to Supabase. We always write (no read-first): push_token is a
    // protected column that clients can't SELECT — only the send-push Edge
    // Function (service role) can read it — and the write is cheap and rare.
    const { error: upErr } = await supabase
      .from('profiles')
      .update({ push_token: token })
      .eq('id', session.user.id);
    if (!upErr) {
      console.log('[notifications] Push token registered:', token.slice(0, 30) + '…');
      await readyForMonthPush(session.user.id);
    }
  } catch (err: any) {
    // Don't crash the app if push setup fails (e.g., no EAS project yet)
    console.warn('[notifications] Token registration skipped:', err?.message ?? err);
  }
}

/**
 * Says once that this person has a version that can open Month in Tears. The
 * push on the 1st goes to nobody else. Never changes a choice already made.
 */
async function readyForMonthPush(userId: string): Promise<void> {
  await featuresKnown;
  if (!isFeatureOn('month_in_tears')) return;
  const key = `teardrop_month_push_${userId}`;
  if (await AsyncStorage.getItem(key)) return;
  const { error } = await supabase.rpc('month_push_ready');
  if (!error) await AsyncStorage.setItem(key, 'yes');
}

/**
 * Clears the push token from the profile (call on logout).
 */
export async function clearPushToken(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  await supabase
    .from('profiles')
    .update({ push_token: null })
    .eq('id', session.user.id);
}

// ─── Badge management ─────────────────────────────────────────────────────────

export async function setBadgeCount(count: number): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(count);
  } catch {
    // Non-fatal
  }
}

export async function clearBadge(): Promise<void> {
  await setBadgeCount(0);
}
