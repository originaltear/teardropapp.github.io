import { patientSession } from '../lib/session';

const login = (minutes: number) => ({
  user: { id: 'me' }, access_token: 'old', expires_at: Math.floor(Date.now() / 1000) + minutes * 60,
});
const nobody = { data: { session: null }, error: null };
const offline = { data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed' } };
const stored = (minutes: number) => async () => JSON.stringify(login(minutes));

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

test('a login that is still valid is left to Supabase', async () => {
  const ask = jest.fn(async () => ({ data: { session: login(30) }, error: null }));
  await patientSession(ask, stored(30))();
  expect(ask).toHaveBeenCalledTimes(1);
});

test('an expired login still counts when the renewal hangs, and only the first call waits', async () => {
  const ask = jest.fn(() => new Promise(() => {}));
  const get = patientSession(ask, stored(-60));
  const first = get();
  await jest.advanceTimersByTimeAsync(2600);
  expect((await first).data.session?.user.id).toBe('me');
  const second = get();
  await jest.advanceTimersByTimeAsync(1);
  expect((await second).data.session?.user.id).toBe('me');
  expect(ask).toHaveBeenCalledTimes(1);
});

test('no connection does not log anyone out', async () => {
  const get = patientSession(async () => offline, stored(-60));
  expect((await get()).data.session?.user.id).toBe('me');
});

test('a renewed login is used', async () => {
  const fresh = { ...login(60), access_token: 'new' };
  const get = patientSession(async () => ({ data: { session: fresh }, error: null }), stored(-60));
  expect((await get()).data.session?.access_token).toBe('new');
});

test('a login the server refuses is over, and a guest stays a guest', async () => {
  const gone = { data: { session: null }, error: { name: 'AuthApiError', message: 'Invalid Refresh Token' } };
  expect((await patientSession(async () => gone, stored(-60))()).data.session).toBeNull();
  expect((await patientSession(async () => nobody, async () => null)()).data.session).toBeNull();
});
