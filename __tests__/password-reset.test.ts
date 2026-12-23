import { requestResetCode, setNewPassword } from '../lib/password-reset';
import { NEEDS_CONNECTION } from '../lib/reach';
import { supabase } from '../lib/supabase';

const auth = supabase.auth as any;
const ok = { data: {}, error: null };

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  auth.resetPasswordForEmail = jest.fn(async () => ok);
  auth.verifyOtp = jest.fn(async () => ok);
  auth.updateUser = jest.fn(async () => ok);
});

test('a code is asked for with a tidy email', async () => {
  expect(await requestResetCode('  Ann@X.dk ')).toBeNull();
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('ann@x.dk');
  expect(await requestResetCode('ann')).toMatch(/enter your email/);
});

test('being offline or too quick is explained', async () => {
  auth.resetPasswordForEmail = jest.fn(async () => ({ error: { message: 'Network request failed' } }));
  expect(await requestResetCode('ann@x.dk')).toBe(NEEDS_CONNECTION);
  auth.resetPasswordForEmail = jest.fn(async () => ({ error: { message: 'x', status: 429 } }));
  expect(await requestResetCode('ann@x.dk')).toMatch(/Wait a minute/);
});

test('a short password never uses up the code', async () => {
  expect(await setNewPassword('ann@x.dk', '123456', 'abc')).toMatch(/at least 6/);
  expect(auth.verifyOtp).not.toHaveBeenCalled();
});

test('a wrong code changes nothing', async () => {
  auth.verifyOtp = jest.fn(async () => ({ error: { message: 'Token has expired or is invalid' } }));
  expect(await setNewPassword('ann@x.dk', '123456', 'abcdef')).toMatch(/didn't work/);
  expect(auth.updateUser).not.toHaveBeenCalled();
});

test('the right code sets the password, also the one they already had', async () => {
  expect(await setNewPassword('Ann@x.dk', '123456', 'abcdef')).toBeNull();
  expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'ann@x.dk', token: '123456', type: 'recovery' });
  expect(auth.updateUser).toHaveBeenCalledWith({ password: 'abcdef' });
  auth.updateUser = jest.fn(async () => ({ error: { message: 'same', code: 'same_password' } }));
  expect(await setNewPassword('ann@x.dk', '123456', 'abcdef')).toBeNull();
});

test('trying again after a refused password does not need a new code', async () => {
  auth.getSession.mockResolvedValue({ data: { session: { user: { email: 'ann@x.dk' } } }, error: null });
  expect(await setNewPassword('ann@x.dk', '123456', 'abcdef')).toBeNull();
  expect(auth.verifyOtp).not.toHaveBeenCalled();
});
