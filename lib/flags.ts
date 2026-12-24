/**
 * lib/flags.ts — remote switches for new features.
 *
 * Each new feature is on only while `app_config.features` says so, for example
 * {"month_in_tears": true}. If one misbehaves it can be turned off for everyone
 * at once, without a new version.
 *
 * Unknown means off: with no answer from the server and none remembered, the
 * app behaves as it did before the feature existed. The last answer is kept on
 * the phone, so being offline does not make a feature come and go.
 */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

export type Feature =
  | 'signup_first_cry'
  | 'signup_push'
  | 'signup_friends'
  | 'month_in_tears'
  | 'analytics'
  | 'review_prompt'
  | 'drafts'
  | 'app_shortcuts'
  | 'app_lock'
  | 'password_reset';

type Flags = Partial<Record<string, boolean>>;

const KEY = 'teardrop_features_v1';

let flags: Flags = {};
const listeners = new Set<() => void>();

/** Keeps only real booleans, so a typo in the database cannot turn something on. */
function clean(value: unknown): Flags | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'boolean'));
}

function apply(next: Flags) {
  flags = next;
  listeners.forEach(l => l());
}

/** Whether a feature is on. Development builds have everything on unless it is switched off. */
export function isFeatureOn(name: Feature): boolean {
  return flags[name] ?? __DEV__;
}

/** Same as isFeatureOn, and re-renders when the answer changes. */
export function useFeature(name: Feature): boolean {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => isFeatureOn(name),
  );
}

let known: () => void = () => {};
/** Settles once there is an answer to go by, remembered or fresh, or none to be had. */
export const featuresKnown = new Promise<void>(resolve => { known = resolve; });

/** Call at startup. Never throws and never delays anything. */
export async function loadFeatures(): Promise<void> {
  try {
    const stored = clean(JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null'));
    if (stored) { apply(stored); known(); }
  } catch { /* unreadable: treated as nothing remembered */ }

  try {
    const { data, error } = await supabase
      .from('app_config')
      .select('features')
      .eq('id', 1)
      .single();
    const fresh = error ? null : clean(data?.features);
    if (!fresh) return;
    apply(fresh);
    await AsyncStorage.setItem(KEY, JSON.stringify(fresh));
  } catch { /* offline: keep what we have */ } finally {
    known();
  }
}
