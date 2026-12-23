import { disputedArea } from '../lib/areas';
import { countryName } from '../lib/countries';
import { countryFlag } from '../lib/geo';

/** Google gave no country for any of these on 23 December 2026. */
const silent: [string, number, number, string][] = [
  ['Srinagar', 34.0837, 74.7973, 'Kashmir'], ['Jammu', 32.7266, 74.8570, 'Kashmir'], ['Leh', 34.1526, 77.5771, 'Kashmir'],
  ['Kargil', 34.5539, 76.1349, 'Kashmir'], ['Muzaffarabad', 34.3700, 73.4711, 'Kashmir'], ['Mirpur', 33.1478, 73.7519, 'Kashmir'],
  ['Gilgit', 35.9208, 74.3089, 'Kashmir'], ['Skardu', 35.2971, 75.6333, 'Kashmir'],
  ['Gaza', 31.5017, 34.4668, 'Palestine'], ['Khan Yunis', 31.3462, 34.3063, 'Palestine'], ['Ramallah', 31.9038, 35.2034, 'Palestine'],
  ['Hebron', 31.5326, 35.0998, 'Palestine'], ['Bethlehem', 31.7054, 35.2024, 'Palestine'], ['Nablus', 32.2211, 35.2544, 'Palestine'],
  ['Jericho', 31.8667, 35.4500, 'Palestine'], ['Jenin', 32.4594, 35.3009, 'Palestine'], ['Jerusalem', 31.7930, 35.2390, 'Palestine'],
];

test.each(silent)('%s is named for itself when the phone says nothing', (city, lat, lng, name) => {
  expect(disputedArea(lat, lng, null)).toMatchObject({ name, city });
});

test('a phone that does answer is believed about Israel, India and Pakistan', () => {
  expect(disputedArea(31.7800, 35.2000, { code: 'IL', region: 'Jerusalem District' })).toBeNull();
  expect(disputedArea(31.5250, 34.5960, { code: 'IL', region: 'South District' })).toBeNull();
  expect(disputedArea(31.6340, 74.8723, { code: 'IN', region: 'Punjab' })).toBeNull();
  expect(disputedArea(33.6844, 73.0479, { code: 'PK', region: 'Islamabad Capital Territory' })).toBeNull();
});

test('Kashmir is Kashmir, whichever country a phone files it under', () => {
  for (const [code, region] of [['IN', 'Jammu and Kashmir'], ['IN', 'Ladakh'], ['PK', 'Azad Jammu & Kashmir'], ['PK', 'Gilgit-Baltistan']]) {
    expect(disputedArea(34.5, 75, { code, region })?.name).toBe('Kashmir');
  }
});

test('Western Sahara ends where its borders do', () => {
  expect(disputedArea(27.1536, -13.2033, { code: 'MA' })?.code).toBe('EH');   // Laayoune
  expect(disputedArea(23.6848, -15.9580, null)?.code).toBe('EH');             // Dakhla
  expect(disputedArea(27.9378, -12.9270, { code: 'MA' })).toBeNull();         // Tarfaya, Morocco
  expect(disputedArea(20.9420, -17.0380, { code: 'MR' })).toBeNull();         // Nouadhibou, Mauritania
});

test('nowhere else is touched', () => {
  expect(disputedArea(33.125, 35.783, null)).toBeNull();   // Golan: no name of its own
  expect(disputedArea(56.5, 4, null)).toBeNull();
  expect(disputedArea(35.1856, 33.3823, { code: 'CY' })).toBeNull();
});

test('each has a name and a flag that can be shown', () => {
  expect(countryName('XJ', 'India')).toBe('Kashmir');
  expect(countryName('PS', 'Palæstina')).toBe('Palestine');
  expect(countryName('IL', 'Israel')).toBe('Israel');
  expect(countryName('EH')).toBe('Western Sahara');
  expect(countryFlag('PS')).toBe('🇵🇸');
  expect(countryFlag('XJ')).toBe('🏔️');
});
