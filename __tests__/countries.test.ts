import { countCountries, countriesOf } from '../lib/countries';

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

test('countries are named in English, whatever the phone called them', () => {
  expect(countriesOf([
    { country: '美国', countryCode: 'US' },
    { country: 'Danmark', countryCode: 'DK' },
    { country: 'Denmark', countryCode: 'DK' },
  ])).toEqual([
    { code: 'DK', name: 'Denmark', count: 2 },
    { code: 'US', name: 'United States', count: 1 },
  ]);
});
