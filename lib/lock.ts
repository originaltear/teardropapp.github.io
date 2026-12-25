/**
 * lib/lock.ts — the lock on the app: a code of 4 or 6 digits, and Face ID or a
 * fingerprint on phones that have it set up. Nobody has it unless they ask.
 *
 * It keeps someone who borrows the phone out of the diary. It is not made to
 * stop an expert with the phone in hand, and the app does not claim so.
 *
 * It must never shut anyone out of their own cries for good. Whatever goes
 * wrong, the phone's own lock or logging in again leads back in, and nothing
 * here ever deletes a cry.
 */
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setHidden, uncover } from '../modules/teardrop-phone';
import { featuresKnown, isFeatureOn, loadFeatures } from './flags';

type Natives = {
  auth: typeof import('expo-local-authentication');
  store: typeof import('expo-secure-store');
  crypto: typeof import('expo-crypto');
};

let natives: Natives | null | undefined;
/** Null in a test app built before the lock. There is then no lock to turn on. */
function phone(): Natives | null {
  if (natives !== undefined) return natives;
  // Looked for first: loading a package whose native half is missing would
  // close the app, whatever is done to catch it.
  const there = ['ExpoLocalAuthentication', 'ExpoSecureStore', 'ExpoCrypto']
    .every(name => requireOptionalNativeModule(name));
  natives = there ? {
    auth: require('expo-local-authentication'),
    store: require('expo-secure-store'),
    crypto: require('expo-crypto'),
  } : null;
  return natives;
}

/** Only says that there is a lock, so everyone else starts without waiting. */
const ON_KEY = 'teardrop_lock_on';
const CODE_KEY = 'teardrop_lock_code';
const MISSES_KEY = 'teardrop_lock_misses';

export const AWAY_MS = 3 * 60_000;
/** Taking a photo is not being away, unless it takes this long. */
const HELD_MS = 10 * 60_000;
export const TRIES = 5;

interface Kept { salt: string; hash: string; digits: 4 | 6; quick: boolean }

export interface LockState {
  /** 'unknown' only until the phone has answered, at startup. */
  status: 'unknown' | 'off' | 'on';
  locked: boolean;
  digits: 4 | 6;
  /** Face ID or a fingerprint may be used. */
  quick: boolean;
  /** There is a lock, but its code cannot be read on this phone any more. */
  broken: boolean;
}

const OFF: LockState = { status: 'off', locked: false, digits: 4, quick: false, broken: false };
let state: LockState = { ...OFF, status: 'unknown' };
const listeners = new Set<() => void>();
function set(next: Partial<LockState>) {
  state = { ...state, ...next };
  listeners.forEach(l => l());
}
export const lockState = () => state;
export const useLock = () => useSyncExternalStore(
  l => { listeners.add(l); return () => { listeners.delete(l); }; }, lockState,
);

export const lockAvailable = () => isFeatureOn('app_lock') && !!phone();

const options = () => ({ keychainAccessible: phone()!.store.WHEN_UNLOCKED_THIS_DEVICE_ONLY });

async function readCode(): Promise<Kept | null> {
  try {
    const kept = JSON.parse((await phone()!.store.getItemAsync(CODE_KEY, options())) ?? 'null');
    return kept?.salt && kept?.hash && (kept.digits === 4 || kept.digits === 6) ? kept : null;
  } catch {
    return null;
  }
}

const writeCode = (kept: Kept) => phone()!.store.setItemAsync(CODE_KEY, JSON.stringify(kept), options());

const hashOf = (salt: string, code: string) =>
  phone()!.crypto.digestStringAsync(phone()!.crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${code}`);

// ─── At startup ───────────────────────────────────────────────────────────────

/** Call once. Until it is done nothing of the app is shown. Never throws. */
export async function loadLock(): Promise<void> {
  try {
    if (await AsyncStorage.getItem(ON_KEY) !== '1' || !phone()) return set(OFF);
    // The switch that turns the lock off for everyone has to work also when the
    // lock is what is wrong. It is remembered, so this seldom waits. Asked for
    // here: the rest of the app, which also asks, is behind the lock.
    loadFeatures().catch(() => {});
    await Promise.race([featuresKnown, new Promise(res => { setTimeout(res, 3000); })]);
    if (!isFeatureOn('app_lock')) return set(OFF);
    const kept = await readCode();
    // Logged out while this was looking: the lock went with it.
    if (await AsyncStorage.getItem(ON_KEY) !== '1') return set(OFF);
    setHidden(true);
    set({
      status: 'on', locked: true, broken: !kept,
      digits: kept?.digits ?? 4, quick: kept?.quick ?? false,
    });
  } catch {
    set(OFF);
  }
}

/**
 * Looks for the code once more. An iPhone can start the app while the phone
 * itself is locked, and then keeps the code to itself until it is opened.
 */
export async function lookAgain(): Promise<void> {
  if (!state.broken) return;
  const kept = await readCode();
  if (kept) set({ broken: false, digits: kept.digits, quick: kept.quick });
}

// ─── Turning it on and off ────────────────────────────────────────────────────

/** False when it could not be kept, and then there is no lock. */
export async function setCode(code: string, quick: boolean): Promise<boolean> {
  try {
    const { crypto } = phone()!;
    const salt = Array.from(await crypto.getRandomBytesAsync(16), b => b.toString(16).padStart(2, '0')).join('');
    const digits = code.length === 6 ? 6 : 4;
    await writeCode({ salt, hash: await hashOf(salt, code), digits, quick });
    // A lock whose code cannot be read back would only ever be in the way.
    const back = await readCode();
    if (!back || back.hash !== await hashOf(salt, code)) return false;
    await AsyncStorage.setItem(ON_KEY, '1');
    await AsyncStorage.removeItem(MISSES_KEY);
    setHidden(true);
    set({ status: 'on', digits, quick, broken: false });
    return true;
  } catch {
    return false;
  }
}

export async function setQuick(quick: boolean): Promise<boolean> {
  const kept = await readCode();
  if (!kept) return false;
  try {
    await writeCode({ ...kept, quick });
    set({ quick });
    return true;
  } catch {
    return false;
  }
}

export async function removeLock(): Promise<void> {
  await AsyncStorage.multiRemove([ON_KEY, MISSES_KEY]).catch(() => {});
  await phone()?.store.deleteItemAsync(CODE_KEY, options()).catch(() => {});
  setHidden(false);
  set(OFF);
}

// ─── The code ─────────────────────────────────────────────────────────────────

interface Misses { n: number; at: number }

async function misses(): Promise<Misses> {
  try {
    const m = JSON.parse((await AsyncStorage.getItem(MISSES_KEY)) ?? 'null');
    return Number.isFinite(m?.n) && Number.isFinite(m?.at) ? m : { n: 0, at: 0 };
  } catch {
    return { n: 0, at: 0 };
  }
}

const PAUSES = [30_000, 60_000, 2 * 60_000, 5 * 60_000];

/** How long until the next try. Never more than five minutes, whatever the clock says. */
export function pauseLeft(m: Misses, now: number): number {
  if (m.n < TRIES) return 0;
  const pause = PAUSES[Math.min(m.n - TRIES, PAUSES.length - 1)];
  return Math.min(pause, Math.max(0, m.at + pause - now));
}

export const waitLeft = async (): Promise<number> => pauseLeft(await misses(), Date.now());

/** 'right' does not open anything by itself: Settings asks for the code too. */
export async function checkCode(code: string): Promise<'right' | 'wrong' | 'wait' | 'broken'> {
  const m = await misses();
  if (pauseLeft(m, Date.now()) > 0) return 'wait';
  const kept = await readCode();
  if (!kept) { set({ broken: true }); return 'broken'; }
  if (await hashOf(kept.salt, code) === kept.hash) {
    await AsyncStorage.removeItem(MISSES_KEY);
    return 'right';
  }
  const next = { n: m.n + 1, at: Date.now() };
  await AsyncStorage.setItem(MISSES_KEY, JSON.stringify(next));
  return pauseLeft(next, Date.now()) > 0 ? 'wait' : 'wrong';
}

export function unlock(): void {
  AsyncStorage.removeItem(MISSES_KEY).catch(() => {});
  set({ locked: false });
}

// ─── The phone's own lock ─────────────────────────────────────────────────────

export type QuickName = 'Face ID' | 'Touch ID' | 'fingerprint' | 'face';
export const QUICK_LABELS: Record<QuickName, string> = {
  'Face ID': 'Face ID', 'Touch ID': 'Touch ID', fingerprint: 'Fingerprint', face: 'Face unlock',
};

/** What to call it, or null when the phone has none set up. */
export async function quickName(): Promise<QuickName | null> {
  try {
    const { auth } = phone()!;
    if (!(await auth.hasHardwareAsync()) || !(await auth.isEnrolledAsync())) return null;
    const kinds = await auth.supportedAuthenticationTypesAsync();
    const face = kinds.includes(auth.AuthenticationType.FACIAL_RECOGNITION);
    const finger = kinds.includes(auth.AuthenticationType.FINGERPRINT);
    if (Platform.OS === 'ios') return face ? 'Face ID' : 'Touch ID';
    // Most Android phones only let an app use the finger, also those with both.
    return finger ? 'fingerprint' : face ? 'face' : null;
  } catch {
    return null;
  }
}

/** Face ID or a fingerprint, with our own code as the other way in. */
export function askQuick(): Promise<boolean> {
  return outside(async () => {
    const r = await phone()!.auth.authenticateAsync({
      promptMessage: 'Open Teardrop', cancelLabel: 'Use code', disableDeviceFallback: true,
      // On Android a face would otherwise have to be followed by a tap.
      requireConfirmation: false,
    });
    return r.success;
  }).catch(() => false);
}

/** Whether the phone itself can vouch for its owner. */
export async function phoneHasLock(): Promise<boolean> {
  try {
    const { auth } = phone()!;
    return await auth.getEnrolledLevelAsync() !== auth.SecurityLevel.NONE;
  } catch {
    return false;
  }
}

/** The way back in without the code: a face, a finger or the phone's own code. */
export function askPhone(): Promise<boolean> {
  return outside(async () => {
    const r = await phone()!.auth.authenticateAsync({
      promptMessage: "Show it's your phone", disableDeviceFallback: false,
    });
    return r.success;
  }).catch(() => false);
}

// ─── Being away ───────────────────────────────────────────────────────────────

let out = 0;
let left: { at: number; held: boolean } | null = null;

/** For the camera, the photo picker and the like: using them is not leaving. */
export async function outside<T>(work: () => Promise<T>): Promise<T> {
  out += 1;
  try { return await work(); } finally { out -= 1; }
}

export function wasAwayTooLong(gone: { at: number; held: boolean }, now: number): boolean {
  const ms = now - gone.at;
  return ms < 0 || ms >= (gone.held ? HELD_MS : AWAY_MS);
}

/** Call once, after loadLock. */
export function watchLock(): () => void {
  const sub = AppState.addEventListener('change', s => {
    if (s === 'background') {
      left ??= { at: Date.now(), held: out > 0 };
    } else if (s === 'active') {
      const gone = left;
      left = null;
      const lock = state.status === 'on' && !state.locked && !!gone && wasAwayTooLong(gone, Date.now());
      if (lock && isFeatureOn('app_lock')) set({ locked: true });   // its screen takes the cover off
      else if (!state.locked) uncover();
    }
  });
  return () => sub.remove();
}
