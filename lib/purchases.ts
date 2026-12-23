/**
 * lib/purchases.ts — RevenueCat wrapper
 *
 * Platform-specific: iOS + Android — selects the store-appropriate RevenueCat
 * public SDK key at runtime (appl_… on iOS, goog_…/test_… on Android).
 *
 * Wraps react-native-purchases so the rest of the app never imports
 * the SDK directly (easier to mock / swap out later).
 *
 * Store product IDs differ per platform (see PRODUCT_IDS below):
 *   iOS     — reverse-DNS App Store product IDs
 *   Android — Google Play "subscriptionId:basePlanId" form (lifetime is a
 *             one-time product with no base plan)
 *
 * Entitlement: teardrop_pro
 */

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sentry from '@sentry/react-native';
import Purchases, {
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  type PurchasesError,
  type PurchasesPackage,
  type CustomerInfo,
} from 'react-native-purchases';
import { Platform } from 'react-native';
import { CRYSTAL_TEAR } from './achievements';
import { supabase } from './supabase';

const RC_API_KEY_ANDROID = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ?? '';
const RC_API_KEY_IOS = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? '';

// ─── Store product identifiers (per platform) ─────────────────────────────────
//
// These must match the product IDs configured in App Store Connect / Play
// Console and wired into the RevenueCat offering. iOS uses reverse-DNS IDs;
// Android subscriptions use the "subscriptionId:basePlanId" form while the
// lifetime tier is a one-time product (no base plan).
export const PRODUCT_IDS = Platform.select({
  ios: {
    monthly:  'com.originaltear.teardrop.pro.monthly',
    yearly:   'com.originaltear.teardrop.pro.yearly',
    lifetime: 'com.originaltear.teardrop.pro.lifetime',
  },
  default: {
    monthly:  'pro_monthly:monthly-auto',
    yearly:   'pro_monthly:yearly-auto',
    lifetime: 'pro_lifetime',
  },
});

// Active key for the current platform.
const RC_API_KEY = Platform.OS === 'ios' ? RC_API_KEY_IOS : RC_API_KEY_ANDROID;

export const ENTITLEMENT_ID = 'teardrop_pro';

/**
 * RevenueCat's SDK *deliberately crashes the app* if a `test_` (Test Store) API key
 * is used in a release / non-debuggable build — it posts a dialog and then calls
 * SimulatedStoreErrorDialogActivity.crashApp(). This happens asynchronously on the
 * main looper, so a try/catch around configure() can't stop it. So we skip
 * configuration entirely whenever the active platform's key is a test key in a
 * release build, or when no key is configured at all. Premium then falls back to
 * the DB is_premium flag.
 */
const IS_TEST_KEY = RC_API_KEY.startsWith('test_');
const RC_DISABLED = (IS_TEST_KEY && !__DEV__) || !RC_API_KEY;

// ─── Whose purchases ──────────────────────────────────────────────────────────

let _configured = false;
/** The account being switched to, and the one RevenueCat has settled on. */
let _wanted: string | null | undefined;
let _settled: string | null | undefined;
let _identity: Promise<void> = Promise.resolve();

/**
 * Tells RevenueCat whose purchases to look at, or nobody's (null) for a guest.
 *
 * Switches run one after another and every question about Pro waits for them.
 * Asking before the sign-in had landed got the answer for an anonymous user,
 * which is "no", and signing out has to be said too, or Pro follows along to
 * the next account on the same phone.
 */
export function initPurchases(userId: string | null): Promise<void> {
  if (RC_DISABLED) return Promise.resolve();
  if (_wanted === userId) return _identity;
  _wanted = userId;
  _identity = _identity.catch(() => {}).then(async () => {
    if (!_configured) {
      Purchases.setLogLevel(LOG_LEVEL.WARN);
      Purchases.configure({ apiKey: RC_API_KEY, appUserID: userId });
      _configured = true;
      // Renewals and purchases that finish later, such as one a parent approves.
      Purchases.addCustomerInfoUpdateListener(info => {
        if (_settled && isActive(info)) setPro(_settled, true);
      });
    } else if (userId) {
      await Purchases.logIn(userId);
    } else {
      await Purchases.logOut();
    }
    _settled = userId;
  });
  _identity.catch(e => {
    console.warn('[purchases] could not switch account:', e?.message);
    if (_wanted === userId) _wanted = undefined;   // so the next question tries again
  });
  return _identity;
}

// ─── Is this person Pro? ──────────────────────────────────────────────────────

const isActive = (info: CustomerInfo) => ENTITLEMENT_ID in info.entitlements.active;

const proKey = (userId: string) => `teardrop_pro_${userId}`;

/** The answer for this session. Only ever a sure one. */
let _known: { userId: string; pro: boolean } | null = null;
let _asking: { userId: string; answer: Promise<boolean | null> } | null = null;
let _askAgainAt = 0;

const RC_TIMEOUT_MS = 4000;
/** After a question nobody could answer, how long the last known answer stands. */
const ASK_AGAIN_MS = 30_000;
/** A "no" older than this may have missed a renewal. */
const STALE_NO_MS = 60 * 60_000;

const _listeners = new Set<() => void>();
const tellEveryone = () => _listeners.forEach(l => l());

/** Hears when Pro starts or ends, and when someone else signs in: ask again. */
export function onProChange(listener: () => void): () => void {
  _listeners.add(listener);
  return () => { _listeners.delete(listener); };
}

function setPro(userId: string, pro: boolean): void {
  const changed = _known?.userId !== userId || _known.pro !== pro;
  _known = { userId, pro };
  if (!changed) return;
  AsyncStorage.setItem(proKey(userId), pro ? 'yes' : 'no').catch(() => {});
  tellEveryone();
}

/** Call on SIGNED_IN / SIGNED_OUT to force a fresh check next time. */
export function invalidatePremiumCache(): void {
  _known = null;
  _asking = null;
  _askAgainAt = 0;
  tellEveryone();
}

/** What was last known for sure, at once and without the network. */
export async function lastKnownPro(userId: string): Promise<boolean> {
  if (_known?.userId === userId) return _known.pro;
  return (await AsyncStorage.getItem(proKey(userId)).catch(() => null)) === 'yes';
}

async function askStore(userId: string): Promise<boolean> {
  await initPurchases(userId);
  let info = await Purchases.getCustomerInfo();
  // Offline the SDK answers from its own copy. A "yes" there is good enough; a
  // "no" could be an old copy from before a renewal, so it has to be fetched.
  if (!isActive(info) && Date.now() - Date.parse(info.requestDate) > STALE_NO_MS) {
    await Purchases.invalidateCustomerInfoCache();
    info = await Purchases.getCustomerInfo();
  }
  return isActive(info);
}

/** Pro given by hand (creators, our own accounts) lives here, not in a store. */
async function askDatabase(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('profiles').select('is_premium').eq('id', userId).single();
  if (error) throw error;
  return data?.is_premium === true;
}

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), RC_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

/** true or false only when that is certain, null when it could not be found out. */
async function askEveryone(userId: string): Promise<boolean | null> {
  const [store, given] = await Promise.allSettled([
    RC_DISABLED ? Promise.resolve(false) : inTime(askStore(userId)),
    inTime(askDatabase(userId)),
  ]);
  if (store.status === 'fulfilled' && store.value) return true;
  if (given.status === 'fulfilled' && given.value) return true;
  return store.status === 'fulfilled' && given.status === 'fulfilled' ? false : null;
}

/**
 * Whether Pro is active, null if nobody could say (no connection, too slow).
 *
 * Never treat null as "no": someone who paid would get ads, locks and the
 * standard colour back every time the network was poor.
 */
export async function proStatus(): Promise<boolean | null> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user.id;
  if (!userId) return false;
  if (_known?.userId === userId) return _known.pro;
  if (_asking?.userId === userId) return _asking.answer;
  if (Date.now() < _askAgainAt) return null;

  const answer = askEveryone(userId).then(pro => {
    if (pro === null) _askAgainAt = Date.now() + ASK_AGAIN_MS;
    // A purchase may have gone through while this was being asked.
    else if (_known?.userId === userId) return _known.pro;
    // Signed out meanwhile: true for them, but no longer who is here.
    else if (_asking?.answer === answer) setPro(userId, pro);
    return pro;
  }).finally(() => { if (_asking?.answer === answer) _asking = null; });
  _asking = { userId, answer };
  return answer;
}

/** Whether to treat this person as Pro. Falls back to what was last known. */
export async function checkPremium(): Promise<boolean> {
  try {
    const pro = await proStatus();
    if (pro !== null) return pro;
    const { data: { session } } = await supabase.auth.getSession();
    return session ? await lastKnownPro(session.user.id) : false;
  } catch {
    return false;
  }
}

/** Pro for a screen, updated the moment it changes. Null until it is known. */
export function usePro(): boolean | null {
  const [pro, setProState] = useState<boolean | null>(null);
  useEffect(() => {
    let here = true;
    const ask = () => { checkPremium().then(p => { if (here) setProState(p); }); };
    const stop = onProChange(ask);
    ask();
    return () => { here = false; stop(); };
  }, []);
  return pro;
}

// ─── Offerings ────────────────────────────────────────────────────────────────

export interface PlanOption {
  pkg: PurchasesPackage;
  identifier: string;
  title: string;
  price: string;
  period: string;
  badge?: string;
}

const PLAN_TEXT: Record<string, { title: string; period: string; badge?: string }> = {
  [PRODUCT_IDS.monthly]: { title: 'Monthly', period: 'per month' },
  [PRODUCT_IDS.yearly]: { title: 'Yearly', period: 'per year', badge: 'Best value' },
  [PRODUCT_IDS.lifetime]: { title: 'Lifetime', period: 'one-time' },
};

/**
 * What can be bought, with the store's own prices. Empty when the store could
 * not be asked: a price in the app has to match the one in the store, so there
 * are no made-up ones to fall back on.
 */
export async function getPlans(): Promise<PlanOption[]> {
  if (RC_DISABLED) return [];
  try {
    const { data: { session } } = await supabase.auth.getSession();
    await initPurchases(session?.user.id ?? null);
    const { current } = await Purchases.getOfferings();
    return (current?.availablePackages ?? []).map(pkg => {
      const id = pkg.product.identifier;
      const text = PLAN_TEXT[id];
      return {
        pkg,
        identifier: id,
        title: text?.title ?? pkg.product.title,
        price: pkg.product.priceString,
        period: text?.period ?? '',
        badge: text?.badge,
      };
    });
  } catch (e) {
    report('offerings', e);
    return [];
  }
}

/** The store's own error code goes to Sentry. Nothing about the person does. */
function report(where: string, e: unknown): void {
  const err = e as Partial<PurchasesError> | undefined;
  console.warn(`[purchases] ${where} failed:`, err?.code, err?.message);
  Sentry.captureMessage(`Purchases: ${where} failed`, {
    level: 'warning',
    tags: { purchases_code: String(err?.code ?? 'unknown') },
    extra: { message: err?.message, underlying: err?.underlyingErrorMessage },
  });
}

// ─── Purchase ─────────────────────────────────────────────────────────────────

/** 'pending': paid or being approved, but the store has not confirmed it yet. */
export type PurchaseResult = 'success' | 'pending' | 'cancelled' | 'error';

/** Everything Pro gives is there right away, not from the next start. */
async function unlock(info: CustomerInfo): Promise<boolean> {
  if (!isActive(info)) return false;
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    setPro(session.user.id, true);
    await syncCrystalTear(session.user.id);
  }
  return true;
}

export async function purchasePlan(plan: PlanOption): Promise<PurchaseResult> {
  try {
    // Never buy on behalf of whoever was here before.
    const { data: { session } } = await supabase.auth.getSession();
    await initPurchases(session?.user.id ?? null);
    const { customerInfo } = await Purchases.purchasePackage(plan.pkg);
    return (await unlock(customerInfo)) ? 'success' : 'pending';
  } catch (e) {
    const code = (e as Partial<PurchasesError>)?.code;
    if (code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return 'cancelled';
    if (code === PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR) return 'pending';
    // Bought before, on this store account: that is a restore, not a failure.
    if (code === PURCHASES_ERROR_CODE.PRODUCT_ALREADY_PURCHASED_ERROR
      && await restorePurchases() === 'restored') return 'success';
    report('purchase', e);
    return 'error';
  }
}

export type RestoreResult = 'restored' | 'nothing' | 'error';

export async function restorePurchases(): Promise<RestoreResult> {
  if (RC_DISABLED) return 'error';
  try {
    const { data: { session } } = await supabase.auth.getSession();
    await initPurchases(session?.user.id ?? null);
    return (await unlock(await Purchases.restorePurchases())) ? 'restored' : 'nothing';
  } catch (e) {
    report('restore', e);
    return 'error';
  }
}

// ─── Crystal Tear sync ────────────────────────────────────────────────────────

/**
 * Gives the Crystal Tear to someone with Pro and takes it back when Pro has
 * ended for certain. Not knowing changes nothing.
 *
 * It has a place of its own beside the three earned tears, so buying something
 * never costs anyone something they earned. It goes on display once, when it is
 * given: after that it is theirs to hide.
 */
export async function syncCrystalTear(userId: string): Promise<void> {
  try {
    const pro = await proStatus();
    if (pro === null) return;
    const { data: profile, error } = await supabase
      .from('profiles')
      .select('earned_tears, selected_tears')
      .eq('id', userId)
      .single();
    if (error || !profile) return;

    const earned: string[] = profile.earned_tears ?? [];
    const selected: string[] = profile.selected_tears ?? [];
    const has = earned.includes(CRYSTAL_TEAR);
    if (pro === has && (pro || !selected.includes(CRYSTAL_TEAR))) return;

    const without = (tears: string[]) => tears.filter(t => t !== CRYSTAL_TEAR);
    const { error: saveError } = await supabase
      .from('profiles')
      .update(pro
        ? { earned_tears: [CRYSTAL_TEAR, ...earned], selected_tears: [...without(selected), CRYSTAL_TEAR] }
        : { earned_tears: without(earned), selected_tears: without(selected) })
      .eq('id', userId);
    if (saveError) console.warn('[purchases] Crystal Tear not saved:', saveError.message);
  } catch (e) {
    console.warn('[purchases] syncCrystalTear error:', e);
  }
}
