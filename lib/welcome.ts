/**
 * lib/welcome.ts — what a new account is taken through before the map.
 *
 * It starts the moment the account gets its username, by choice or, with Apple,
 * on its own, and is over when the last step is answered. Kept on the phone, so
 * closing the app halfway picks up again instead of losing the question of who
 * may see their cries.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { isFeatureOn } from './flags';
import { requestPermission } from './permission-queue';

export type WelcomeStep = 'visibility' | 'cry' | 'push';

const key = (userId: string) => `teardrop_welcome_${userId}`;

export async function startWelcome(userId: string): Promise<void> {
  await AsyncStorage.setItem(key(userId), 'pending').catch(() => {});
}
export async function isWelcomePending(userId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(key(userId)).catch(() => null)) === 'pending';
}
export async function endWelcome(userId: string): Promise<void> {
  await AsyncStorage.removeItem(key(userId)).catch(() => {});
}

/** Who may see their cries is always asked. The rest can be switched off. */
export function welcomeSteps({ hasCries, askPush }: { hasCries: boolean; askPush: boolean }): WelcomeStep[] {
  const steps: WelcomeStep[] = ['visibility'];
  if (isFeatureOn('signup_first_cry') && !hasCries) steps.push('cry');
  if (isFeatureOn('signup_push') && askPush) steps.push('push');
  return steps;
}

export type When = 'now' | 'today' | Date;

/**
 * The moment to log. "Earlier today" is halfway between midnight and now, and
 * another day is noon there: close enough to be the right day, never in the
 * future, and it can be corrected on the cry itself.
 */
export function momentOf(when: When, now = new Date()): Date {
  if (when === 'now') return now;
  if (when === 'today') {
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    return new Date((midnight.getTime() + now.getTime()) / 2);
  }
  const noon = new Date(when);
  noon.setHours(12, 0, 0, 0);
  return noon.getTime() > now.getTime() ? now : noon;
}

export type Found =
  | { coords: { latitude: number; longitude: number } }
  | { problem: 'denied' | 'off' | 'not_found' };

/** Where the phone is, asking for permission first if nobody has yet. */
export async function findMe(): Promise<Found> {
  const { status } = await requestPermission(() => Location.requestForegroundPermissionsAsync());
  if (status !== 'granted') return { problem: 'denied' };
  if (!(await Location.hasServicesEnabledAsync().catch(() => true))) return { problem: 'off' };

  const recent = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 }).catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fix = recent ?? await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
    new Promise<null>(res => { timer = setTimeout(() => res(null), 15_000); }),
  ]).catch(() => null);
  clearTimeout(timer);
  if (!fix) return { problem: 'not_found' };
  return { coords: { latitude: fix.coords.latitude, longitude: fix.coords.longitude } };
}
