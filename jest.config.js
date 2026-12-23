// Dates decide a lot here (which day, which month, which year a cry belongs
// to), so the time zone is fixed. Override it to run the same tests elsewhere:
//   TZ=America/New_York npm test
process.env.TZ = process.env.TZ || 'Europe/Copenhagen';

module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/__tests__/**/*.test.ts?(x)'],
  setupFiles: ['<rootDir>/jest.setup.js'],
  clearMocks: true,
};
