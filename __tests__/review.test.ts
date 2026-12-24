/** Never right after a cry, never often, and never a question of our own first. */
import AsyncStorage from '@react-native-async-storage/async-storage';

const mockRequest = jest.fn(async () => {});
let mockCries: { createdAt: string }[];
let mockLogged: number;
jest.mock('expo-store-review', () => ({
  isAvailableAsync: async () => true, hasAction: async () => true, requestReview: () => mockRequest(),
}));
jest.mock('../lib/flags', () => ({ isFeatureOn: () => true }));
jest.mock('../lib/storage', () => ({ loadCries: async () => mockCries, lastLoggedAt: async () => mockLogged }));

const DAY = 86_400_000;
const ago = (days: number) => ({ createdAt: new Date(Date.now() - days * DAY).toISOString() });
/** The app started again. */
function start(): typeof import('../lib/review') {
  let r: any;
  jest.isolateModules(() => { r = require('../lib/review'); });
  return r;
}

beforeEach(() => { AsyncStorage.clear(); mockCries = [ago(9), ago(3)]; mockLogged = 0; });

test('asks once at a quiet moment, and not again the next time', async () => {
  const r = start();
  await r.maybeAskForReview();
  await r.maybeAskForReview();
  await start().maybeAskForReview();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test('one cry is too few, and one from today is too soon', async () => {
  mockCries = [ago(9)];
  await start().maybeAskForReview();
  mockCries = [ago(9), ago(0.5)];
  await start().maybeAskForReview();
  expect(mockRequest).not.toHaveBeenCalled();
});

test('an old cry written down an hour ago is also too soon', async () => {
  mockLogged = Date.now() - DAY / 24;
  await start().maybeAskForReview();
  expect(mockRequest).not.toHaveBeenCalled();
});

test('not when they are busy with something', async () => {
  const r = start();
  r.notNow();
  await r.maybeAskForReview();
  expect(mockRequest).not.toHaveBeenCalled();
});

test('three times at most, with months between', () => {
  const { isReviewDue } = start();
  const base = { cries: 5, lastLogged: 0, now: 1000 * DAY, asked: 1, lastAsked: 990 * DAY };
  expect(isReviewDue(base)).toBe(false);
  expect(isReviewDue({ ...base, lastAsked: 800 * DAY })).toBe(true);
  expect(isReviewDue({ ...base, lastAsked: 800 * DAY, asked: 3 })).toBe(false);
});
