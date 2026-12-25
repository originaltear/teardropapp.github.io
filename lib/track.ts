/**
 * lib/track.ts — counting how the app is used.
 *
 * Only what was done, never what was felt, written or where: no emotion, note,
 * intensity or place may go in here, and the database refuses anything but
 * short fixed words. Nothing is counted for guests, while the feature is off,
 * or for anyone who has turned it off in Settings.
 *
 * Nobody waits for it and nobody hears about it failing. Offline it is lost.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { featuresKnown, isFeatureOn } from './flags';
import { localDayKey } from './format';

type Permission = 'granted' | 'denied' | 'undetermined';

export interface Events {
  /** At most once a day, with what the person has allowed. */
  app_open: { location: Permission; notifications: Permission };
  /** The phone's own dialog was answered. */
  permission: { which: 'location' | 'notifications'; answer: Permission };
  log_opened: { from: 'plus' | 'quick' | 'reminder' | 'shortcut' };
  log_saved: { how: 'full' | 'quick' | 'signup' };
  signup_step: { step: 'visibility' | 'cry' | 'push'; result: 'done' | 'skipped' };
  push_opened: { type: string };
  push_ask_shown: { reason: string };
  push_ask_answer: { answer: 'turn_on' | 'not_now' };
  invite_sent: Record<string, never>;
  share_tapped: { what: 'year' } | { what: 'month'; variant: 'feelings' | 'calendar' };
}

const offKey = (userId: string) => `teardrop_uncounted_${userId}`;
const openKey = (userId: string) => `teardrop_counted_open_${userId}`;

async function myId(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user.id ?? null;
}

async function send<K extends keyof Events>(name: K, props: Events[K]): Promise<boolean> {
  await featuresKnown;
  if (!isFeatureOn('analytics')) return false;
  const userId = await myId();
  if (!userId || await AsyncStorage.getItem(offKey(userId))) return false;
  const { error } = await supabase.from('events').insert({
    name, props, platform: Platform.OS, app_version: Constants.expoConfig?.version ?? null,
  });
  return !error;
}

export function track<K extends keyof Events>(name: K, props: Events[K]): void {
  send(name, props).catch(() => {});
}

// ─── Once a day ───────────────────────────────────────────────────────────────

let opening = false;

/** Call whenever the app comes to the front. Counted again only on a new day. */
export async function trackOpen(): Promise<void> {
  if (opening) return;   // starting and coming to the front happen together
  opening = true;
  try {
    const userId = await myId();
    if (!userId) return;
    const today = localDayKey(new Date().toISOString());
    if (await AsyncStorage.getItem(openKey(userId)) === today) return;
    const [location, notifications] = await Promise.all([
      Location.getForegroundPermissionsAsync(), Notifications.getPermissionsAsync(),
    ]);
    const sent = await send('app_open', {
      location: location.status, notifications: notifications.status,
    });
    if (sent) await AsyncStorage.setItem(openKey(userId), today);
  } catch { /* only a count */ } finally {
    opening = false;
  }
}

// ─── The choice in Settings ───────────────────────────────────────────────────

/** Whether this person is counted. Null when it could not be found out. */
export async function isCounted(): Promise<boolean | null> {
  const userId = await myId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from('analytics_opt_out').select('user_id').eq('user_id', userId).maybeSingle();
  if (error) return null;
  await rememberChoice(userId, !data);
  return !data;
}

/** Off also deletes what was counted before. False when it was not saved. */
export async function setCounted(on: boolean): Promise<boolean> {
  const userId = await myId();
  if (!userId) return false;
  const { error } = on
    ? await supabase.from('analytics_opt_out').delete().eq('user_id', userId)
    : await supabase.from('analytics_opt_out').insert({ user_id: userId });
  // 23505: it was off already, set from another phone.
  if (error && (on || error.code !== '23505')) return false;
  await rememberChoice(userId, on);
  return true;
}

async function rememberChoice(userId: string, counted: boolean): Promise<void> {
  if (counted) await AsyncStorage.removeItem(offKey(userId));
  else await AsyncStorage.setItem(offKey(userId), 'yes');
}
