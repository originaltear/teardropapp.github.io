import { countCountries } from '../lib/countries';

test('one country under two spellings counts once', () => {
  expect(countCountries([
    { country: 'Danmark', countryCode: 'DK' },
    { country: 'Denmark', countryCode: 'dk ' },
    { country: 'Germany', countryCode: 'DE' },
  ])).toBe(2);
});

test('a cry without a code counts by name, and one without either not at all', () => {
  expect(countCountries([{ country: 'Sweden' }, { country: ' Sweden ' }, { country: '' }, {}])).toBe(1);
});
