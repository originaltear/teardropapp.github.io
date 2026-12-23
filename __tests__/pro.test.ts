/** What someone paid for has to be there: at once, after a restart, and without a connection. */
type Info = { entitlements: { active: Record<string, object> }; requestDate: string };
const info = (pro: boolean, ageMs = 0): Info => ({
  entitlements: { active: pro ? { teardrop_pro: {} } : {} },
  requestDate: new Date(Date.now() - ageMs).toISOString(),
});
const never = () => new Promise<never>(() => {});
const offline = async () => { throw new Error('offline'); };

let user: string | null;
let row: { is_premium: boolean; earned_tears: string[]; selected_tears: string[] };
let dbDown: boolean;
let saved: any[];
let store: Record<string, jest.Mock>;
let disk: Map<string, string>;

/** Starts the app over: what was in memory is gone, what is on the phone stays. */
function start(): typeof import('../lib/purchases') {
  jest.resetModules();
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'appl_test';
  process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY = 'goog_test';
  jest.doMock('@sentry/react-native', () => ({ captureMessage: jest.fn() }));
  jest.doMock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
      getItem: async (k: string) => disk.get(k) ?? null,
      setItem: async (k: string, v: string) => { disk.set(k, v); },
    },
  }));
  jest.doMock('react-native-purchases', () => ({
    __esModule: true,
    default: store,
    LOG_LEVEL: { WARN: 'WARN' },
    PURCHASES_ERROR_CODE: {
      PURCHASE_CANCELLED_ERROR: '1', PRODUCT_ALREADY_PURCHASED_ERROR: '6', PAYMENT_PENDING_ERROR: '20',
    },
  }));
  jest.doMock('../lib/supabase', () => ({
    supabase: {
      auth: { getSession: async () => ({ data: { session: user ? { user: { id: user } } : null } }) },
      from: () => ({
        select: () => ({ eq: () => ({ single: async () => (dbDown ? { data: null, error: { message: 'offline' } } : { data: row, error: null }) }) }),
        update: (v: any) => ({ eq: async () => { saved.push(v); Object.assign(row, v); return { error: null }; } }),
      }),
    },
  }));
  return require('../lib/purchases');
}

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  user = 'anna'; dbDown = false; saved = []; disk = new Map();
  row = { is_premium: false, earned_tears: ['👑', '🌊', '🌙'], selected_tears: ['👑', '🌊', '🌙'] };
  store = {
    setLogLevel: jest.fn(), configure: jest.fn(), addCustomerInfoUpdateListener: jest.fn(),
    logIn: jest.fn(async () => ({})), logOut: jest.fn(async () => ({})),
    invalidateCustomerInfoCache: jest.fn(async () => {}),
    getCustomerInfo: jest.fn(async () => info(false)),
    purchasePackage: jest.fn(async () => ({ customerInfo: info(true) })),
    restorePurchases: jest.fn(async () => info(true)),
    getOfferings: jest.fn(async () => ({ current: null })),
  };
});
afterEach(() => { jest.useRealTimers(); });

const plan = { pkg: {}, identifier: 'x', title: 'Yearly', price: '1', period: '' } as any;

test('a purchase in the store is enough, the database flag is not needed', async () => {
  store.getCustomerInfo.mockResolvedValue(info(true));
  expect(await start().checkPremium()).toBe(true);
});

test('Pro given by hand still counts', async () => {
  row.is_premium = true;
  expect(await start().checkPremium()).toBe(true);
});

test('Pro is still there after a restart without a connection', async () => {
  store.getCustomerInfo.mockResolvedValue(info(true));
  await start().checkPremium();
  store.getCustomerInfo.mockImplementation(offline); dbDown = true;
  const p = start();
  expect(await p.lastKnownPro('anna')).toBe(true);
  expect(await p.proStatus()).toBeNull();
  expect(await p.checkPremium()).toBe(true);
});

test('a store that never answers is not a no', async () => {
  disk.set('teardrop_pro_anna', 'yes');
  store.getCustomerInfo.mockImplementation(never);
  jest.useFakeTimers();
  const p = start();
  const answer = p.checkPremium();
  await jest.advanceTimersByTimeAsync(4100);
  expect(await answer).toBe(true);
  await p.syncCrystalTear('anna');
  expect(saved).toEqual([]);
});

test('an old no is asked again, since a renewal may have been missed', async () => {
  store.getCustomerInfo.mockResolvedValueOnce(info(false, 3 * 3600_000)).mockResolvedValueOnce(info(true));
  expect(await start().checkPremium()).toBe(true);
  expect(store.invalidateCustomerInfoCache).toHaveBeenCalledTimes(1);
});

test('Pro ends when both have said no', async () => {
  disk.set('teardrop_pro_anna', 'yes');
  row.earned_tears.unshift('💎'); row.selected_tears.push('💎');
  const p = start();
  expect(await p.checkPremium()).toBe(false);
  await p.syncCrystalTear('anna');
  expect(row.selected_tears).toEqual(['👑', '🌊', '🌙']);
  expect(row.earned_tears).toEqual(['👑', '🌊', '🌙']);
  expect(await start().lastKnownPro('anna')).toBe(false);
});

test('the question waits for the right account', async () => {
  let land: (v: unknown) => void = () => {};
  store.logIn.mockImplementation(() => new Promise(r => { land = r; }));
  const p = start();
  await p.initPurchases(null);
  const answer = p.checkPremium();
  await new Promise(r => setTimeout(r, 5));
  expect(store.getCustomerInfo).not.toHaveBeenCalled();
  store.getCustomerInfo.mockResolvedValue(info(true));
  land({});
  expect(await answer).toBe(true);
});

test('Pro does not follow along to the next account', async () => {
  store.getCustomerInfo.mockResolvedValue(info(true));
  const p = start();
  expect(await p.checkPremium()).toBe(true);
  user = null; p.invalidatePremiumCache();
  await p.initPurchases(null);
  expect(store.logOut).toHaveBeenCalledTimes(1);
  expect(await p.checkPremium()).toBe(false);
  user = 'bo'; p.invalidatePremiumCache();
  store.getCustomerInfo.mockResolvedValue(info(false));
  expect(await p.checkPremium()).toBe(false);
  expect(store.logIn).toHaveBeenCalledWith('bo');
});

test('a purchase unlocks everything at once and costs no earned tear', async () => {
  const p = start();
  expect(await p.checkPremium()).toBe(false);
  const heard = jest.fn();
  p.onProChange(heard);
  expect(await p.purchasePlan(plan)).toBe('success');
  expect(heard).toHaveBeenCalled();
  expect(await p.checkPremium()).toBe(true);
  expect(row.selected_tears).toEqual(['👑', '🌊', '🌙', '💎']);
});

test('a hidden Crystal Tear stays hidden', async () => {
  row.is_premium = true; row.earned_tears.unshift('💎');
  await start().syncCrystalTear('anna');
  expect(saved).toEqual([]);
});

test('a purchase waiting for approval is neither a success nor a failure', async () => {
  const p = start();
  store.purchasePackage.mockRejectedValueOnce({ code: '20' });
  expect(await p.purchasePlan(plan)).toBe('pending');
  store.purchasePackage.mockRejectedValueOnce({ code: '1' });
  expect(await p.purchasePlan(plan)).toBe('cancelled');
  store.purchasePackage.mockRejectedValueOnce({ code: '6' });
  expect(await p.purchasePlan(plan)).toBe('success');
});

test('restoring without a connection does not say there is nothing', async () => {
  const p = start();
  store.restorePurchases.mockImplementationOnce(offline);
  expect(await p.restorePurchases()).toBe('error');
  store.restorePurchases.mockResolvedValueOnce(info(false));
  expect(await p.restorePurchases()).toBe('nothing');
});

test('no made-up prices', async () => {
  store.getOfferings.mockImplementationOnce(offline);
  expect(await start().getPlans()).toEqual([]);
});

test('the Crystal Tear has its own place beside three earned ones', () => {
  start();
  const { shownTears } = require('../lib/achievements');
  expect(shownTears(['👑', '🌊', '🌙', '💎'])).toEqual(['💎', '👑', '🌊', '🌙']);
  expect(shownTears(['👑', '🌊', '🌙', '🌍'])).toEqual(['👑', '🌊', '🌙']);
  expect(shownTears(null)).toEqual([]);
});
