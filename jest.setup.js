/* eslint-env jest */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

// No test may ever reach the real database.
jest.mock('./lib/supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn(async () => ({ data: { session: null }, error: null })) },
    from: jest.fn(() => { throw new Error('Unexpected database call in a test'); }),
    rpc: jest.fn(() => { throw new Error('Unexpected database call in a test'); }),
  },
}));
