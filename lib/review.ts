/**
 * lib/review.ts — asking for a rating.
 *
 * Only ever the store's own dialog, with nothing of ours before it. Google
 * does not allow a question ahead of it, and Apple does not allow home-made
 * ones (5.6.1). The store decides whether it is really shown.
 *
 * And only at a quiet moment: the map has been open for a while on a later day
 * than the last cry was logged. Never after logging one. Interrupting someone
 * who just wrote down a hard moment to ask for a favour would be tone-deaf.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as StoreReview from 'expo-store-review';
import { Linking, Platform } from 'react-native';
import { isFeatureOn } from './flags';
import { lastLoggedAt, loadCries } from './storage';

const COUNT_KEY = 'teardrop_review_asked_count';
const LAST_KEY = 'teardrop_review_last_asked';

const DAY_MS = 86_400_000;
/** Crying is no daily habit, so waiting for many would mean waiting for years. */
const MIN_CRIES = 2;
/** At most this many times ever, and never twice within the window. */
const MAX_ASKS = 3;
const MIN_DAYS_BETWEEN = 120;

export function isReviewDue({ cries, lastLogged, asked, lastAsked, now }: {
  cries: number; lastLogged: number; asked: number; lastAsked: number; now: number;
}): boolean {
  return cries >= MIN_CRIES
    && now - lastLogged >= DAY_MS
    && asked < MAX_ASKS
    && (!lastAsked || now - lastAsked >= MIN_DAYS_BETWEEN * DAY_MS);
}

/** One chance each time the app starts. Gone as soon as someone is busy with something. */
let chance = true;
export function notNow(): void { chance = false; }

/** Call when the map has been left alone for a few seconds. Every failure is silent. */
export async function maybeAskForReview(): Promise<void> {
  if (!chance || !isFeatureOn('review_prompt')) return;
  chance = false;
  try {
    if (!(await StoreReview.isAvailableAsync()) || !(await StoreReview.hasAction())) return;
    const [countRaw, lastRaw, cries, logged] = await Promise.all([
      AsyncStorage.getItem(COUNT_KEY), AsyncStorage.getItem(LAST_KEY), loadCries(), lastLoggedAt(),
    ]);
    const asked = parseInt(countRaw ?? '0', 10) || 0;
    const newest = Math.max(logged, ...cries.map(c => new Date(c.createdAt).getTime()));
    if (!isReviewDue({
      cries: cries.length, lastLogged: newest, asked,
      lastAsked: parseInt(lastRaw ?? '0', 10) || 0, now: Date.now(),
    })) return;
    // Written down first: better to skip one than to ask twice.
    await AsyncStorage.setItem(COUNT_KEY, String(asked + 1));
    await AsyncStorage.setItem(LAST_KEY, String(Date.now()));
    await StoreReview.requestReview();
  } catch {
    // Never surface an error for this.
  }
}

/** The store page itself, for whoever looks for it in Settings. */
export async function openStorePage(): Promise<void> {
  const web = Platform.OS === 'ios'
    ? 'https://apps.apple.com/app/id6779766330?action=write-review'
    : 'https://play.google.com/store/apps/details?id=com.originaltear.teardrop';
  if (Platform.OS === 'android') {
    try { await Linking.openURL('market://details?id=com.originaltear.teardrop'); return; } catch { /* no Play Store app */ }
  }
  await Linking.openURL(web);
}
