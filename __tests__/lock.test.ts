import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

const secure = new Map<string, string>();
const auth = {
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => true),
  supportedAuthenticationTypesAsync: jest.fn(async () => [2]),
  getEnrolledLevelAsync: jest.fn(async () => 1),
  authenticateAsync: jest.fn(async (): Promise<any> => ({ success: true })),
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2 },
  SecurityLevel: { NONE: 0, SECRET: 1 },
};
const store = {
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(async (k: string) => secure.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { secure.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { secure.delete(k); }),
};
const phone = { setHidden: jest.fn(), uncover: jest.fn() };
const flags = { on: true };

let change: (s: string) => void = () => {};
let now = 1_800_000_000_000;

/** The app started again: everything it only held in memory is gone. */
function start(): typeof import('../lib/lock') {
  jest.resetModules();
  jest.doMock('@react-native-async-storage/async-storage', () => AsyncStorage);
  jest.doMock('expo', () => ({ requireOptionalNativeModule: () => ({}) }));
  jest.doMock('expo-local-authentication', () => auth);
  jest.doMock('expo-secure-store', () => store);
  jest.doMock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: async (_: string, text: string) => `#${[...text].reverse().join('')}`,
    getRandomBytesAsync: async (n: number) => new Uint8Array(n).fill(7),
  }));
  jest.doMock('../modules/teardrop-phone', () => phone);
  // As the real ones: nothing is known, and all is off, until it is loaded.
  let known = () => {};
  let loaded = false;
  const featuresKnown = new Promise<void>(r => { known = r; });
  jest.doMock('../lib/flags', () => ({
    featuresKnown,
    loadFeatures: async () => { loaded = true; known(); },
    isFeatureOn: () => loaded && flags.on,
  }));
  const rn = require('react-native');
  jest.spyOn(rn.AppState, 'addEventListener').mockImplementation((_: any, f: any) => { change = f; return { remove() {} }; });
  return require('../lib/lock');
}
void AppState;

beforeEach(async () => {
  secure.clear();
  flags.on = true;
  await AsyncStorage.clear();
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  store.getItemAsync.mockImplementation(async k => secure.get(k) ?? null);
  store.setItemAsync.mockImplementation(async (k, v) => { secure.set(k, v); });
  auth.getEnrolledLevelAsync.mockResolvedValue(1);
});

describe('without a lock', () => {
  it('starts at once and hides nothing', async () => {
    const lock = start();
    expect(lock.lockState().status).toBe('unknown');
    await lock.loadLock();
    expect(lock.lockState()).toMatchObject({ status: 'off', locked: false });
    expect(store.getItemAsync).not.toHaveBeenCalled();
    expect(phone.setHidden).not.toHaveBeenCalledWith(true);
  });

  it('is not made up from a code an iPhone kept after the app was deleted', async () => {
    const a = start();
    await a.setCode('1234', false);
    await AsyncStorage.clear();
    const b = start();
    await b.loadLock();
    expect(b.lockState().status).toBe('off');
  });
});

describe('the code', () => {
  it.each(['1234', '123456'])('%s is asked for again after a restart', async code => {
    await start().setCode(code, false);
    const lock = start();
    await lock.loadLock();
    expect(lock.lockState()).toMatchObject({ status: 'on', locked: true, broken: false, digits: code.length });
    expect(await lock.checkCode('9'.repeat(code.length))).toBe('wrong');
    expect(await lock.checkCode(code)).toBe('right');
    lock.unlock();
    expect(lock.lockState().locked).toBe(false);
  });

  it('is never kept as it is', async () => {
    await start().setCode('4826', false);
    expect([...secure.values()].join()).not.toContain('4826');
    expect(JSON.stringify(await AsyncStorage.multiGet([...await AsyncStorage.getAllKeys()]))).not.toContain('4826');
  });

  it('is not turned on when the phone cannot keep it', async () => {
    const lock = start();
    store.setItemAsync.mockRejectedValue(new Error('no keystore'));
    expect(await lock.setCode('1234', false)).toBe(false);
    store.setItemAsync.mockResolvedValue(undefined);   // says yes, keeps nothing
    expect(await lock.setCode('1234', false)).toBe(false);
    const again = start();
    await again.loadLock();
    expect(again.lockState().status).toBe('off');
  });
});

describe('wrong codes', () => {
  it('make a pause after five, that a restart does not end', async () => {
    const lock = start();
    await lock.setCode('1234', false);
    for (let i = 0; i < 4; i++) expect(await lock.checkCode('0000')).toBe('wrong');
    expect(await lock.checkCode('0000')).toBe('wait');
    expect(await lock.checkCode('1234')).toBe('wait');
    const again = start();
    expect(await again.waitLeft()).toBe(30_000);
    now += 30_000;
    expect(await again.checkCode('1234')).toBe('right');
    expect(await again.waitLeft()).toBe(0);
  });

  it('never cost more than five minutes, whatever is done to the clock', () => {
    const { pauseLeft } = start();
    expect(pauseLeft({ n: 4, at: now }, now)).toBe(0);
    expect(pauseLeft({ n: 6, at: now }, now)).toBe(60_000);
    expect(pauseLeft({ n: 500, at: now }, now)).toBe(300_000);
    expect(pauseLeft({ n: 500, at: now }, now - 9e9)).toBe(300_000);
    expect(pauseLeft({ n: 500, at: now }, now + 300_000)).toBe(0);
  });

  it('are forgotten once the phone has vouched for its owner', async () => {
    const lock = start();
    await lock.setCode('1234', false);
    for (let i = 0; i < 7; i++) { await lock.checkCode('0000'); now += 300_000; }
    lock.unlock();
    await new Promise(r => setTimeout(r, 0));
    expect(await lock.checkCode('0000')).toBe('wrong');
  });
});

describe('there is always a way back', () => {
  it('says so when the code cannot be read any more, and takes a new one', async () => {
    await start().setCode('1234', true);
    secure.clear();
    const lock = start();
    await lock.loadLock();
    expect(lock.lockState()).toMatchObject({ locked: true, broken: true });
    expect(await lock.askPhone()).toBe(true);
    expect(await lock.setCode('999999', false)).toBe(true);
    expect(lock.lockState()).toMatchObject({ broken: false, digits: 6 });
  });

  it('finds the code again when the phone only kept it to itself for a while', async () => {
    await start().setCode('123456', true);
    store.getItemAsync.mockRejectedValue(new Error('phone is locked'));
    const lock = start();
    await lock.loadLock();
    expect(lock.lockState()).toMatchObject({ locked: true, broken: true });
    await lock.lookAgain();
    expect(lock.lockState().broken).toBe(true);
    store.getItemAsync.mockImplementation(async k => secure.get(k) ?? null);
    await lock.lookAgain();
    expect(lock.lockState()).toMatchObject({ locked: true, broken: false, digits: 6, quick: true });
    expect(await lock.checkCode('123456')).toBe('right');
  });

  it('logging out removes it, also while it is switched off for everyone', async () => {
    await start().setCode('1234', false);
    flags.on = false;
    const lock = start();
    await lock.loadLock();
    await lock.removeLock();
    flags.on = true;
    const next = start();
    await next.loadLock();
    expect(next.lockState().status).toBe('off');
  });

  it('opens for everyone when the feature is switched off', async () => {
    await start().setCode('1234', false);
    flags.on = false;
    const lock = start();
    await lock.loadLock();
    expect(lock.lockState()).toMatchObject({ status: 'off', locked: false });
    flags.on = true;   // and is there again when it is switched back on
    const later = start();
    await later.loadLock();
    expect(later.lockState().locked).toBe(true);
  });

  it('removing it leaves cries and drafts alone', async () => {
    await AsyncStorage.setItem('teardrop_cries', '[1]');
    await AsyncStorage.setItem('teardrop_draft_a_new', '{}');
    const lock = start();
    await lock.setCode('1234', false);
    await lock.removeLock();
    expect(await AsyncStorage.getAllKeys()).toEqual(['teardrop_cries', 'teardrop_draft_a_new']);
    expect(secure.size).toBe(0);
  });

  it('asking the phone never throws', async () => {
    const lock = start();
    auth.authenticateAsync.mockRejectedValue(new Error('x'));
    auth.getEnrolledLevelAsync.mockRejectedValue(new Error('x'));
    expect(await lock.askPhone()).toBe(false);
    expect(await lock.askQuick()).toBe(false);
    expect(await lock.phoneHasLock()).toBe(false);
    auth.authenticateAsync.mockResolvedValue({ success: true });
  });
});

describe('being away', () => {
  async function opened() {
    const lock = start();
    await lock.setCode('1234', false);
    await lock.loadLock();
    lock.unlock();
    lock.watchLock();
    return lock;
  }

  it('locks after three minutes, not before', async () => {
    const lock = await opened();
    change('background'); now += 2 * 60_000; change('active');
    expect(lock.lockState().locked).toBe(false);
    expect(phone.uncover).toHaveBeenCalledTimes(1);
    change('background'); now += 3 * 60_000; change('active');
    expect(lock.lockState().locked).toBe(true);
    expect(phone.uncover).toHaveBeenCalledTimes(1);   // the lock's own screen does it
  });

  it('counts from when they first left', async () => {
    const lock = await opened();
    change('background'); now += 2 * 60_000; change('background'); now += 2 * 60_000; change('active');
    expect(lock.lockState().locked).toBe(true);
  });

  it('does not lock because of the camera, unless it was forgotten there', async () => {
    const lock = await opened();
    const use = (ms: number) => lock.outside(async () => { change('background'); now += ms; });
    await use(5 * 60_000); change('active');
    expect(lock.lockState().locked).toBe(false);
    await use(11 * 60_000); change('active');
    expect(lock.lockState().locked).toBe(true);
  });

  it('locks when the clock was turned back', async () => {
    const lock = await opened();
    change('background'); now -= 3600_000; change('active');
    expect(lock.lockState().locked).toBe(true);
  });
});
