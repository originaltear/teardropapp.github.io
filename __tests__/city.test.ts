import { cityOf, placeLabel } from '../lib/city';

/** What the two maps really answered on 23 December 2026: city, district, subregion, region. */
const answers: [string | undefined, string, (string | null)[]][] = [
  // An Android phone in Danish
  ['Albertslund', 'DK', ['Albertslund', null, null, null]],
  ['København', 'DK', ['København', 'Indre By', null, null]],
  ['Skåne län', 'SE', [null, null, null, 'Skåne län']],
  ['München', 'DE', ['München', 'Altstadt-Lehel', 'Oberbayern', 'Bayern']],
  ['London', 'GB', [null, null, 'Greater London', 'England']],
  ['Istanbul', 'TR', [null, 'Alemdar', 'Fatih', 'İstanbul']],
  ['New York', 'US', ['New York', 'Manhattan', 'New York County', 'New York']],
  ['New York', 'US', [null, 'Brooklyn', 'Kings County', 'New York']],
  ['Mexico City', 'MX', ['Ciudad de México', 'Presidentes Ejidales 1ra Secc', null, 'Ciudad de México']],
  ['São Paulo', 'BR', [null, 'Se', 'São Paulo', 'São Paulo']],
  ['Tokyo', 'JP', ['Suginami City', null, null, 'Tokyo']],
  ['Osaka', 'JP', ['Osaka', 'Kita Ward', null, 'Osaka']],
  ['Seoul', 'KR', [null, 'Jung District', null, 'Seoul']],
  ['Beijing', 'CN', [null, 'Dongcheng', null, 'Beijing']],
  ['Hong Kong', 'HK', [null, null, null, 'Kowloon']],
  ['Cairo', 'EG', ['ميدان التحرير', null, 'Qasr El Nil', 'Cairo Governorate']],
  ['Abalessa', 'DZ', ['Abalessa', null, 'Abalessa', 'Tamanrasset Province']],
  // An iPhone in English
  ['Albertslund', 'DK', ['Albertslund', 'Opstandelseskirkens', 'Albertslund', 'Capital Region of Denmark']],
  ['København', 'DK', ['København V', 'Copenhagen', 'Copenhagen', 'Capital Region of Denmark']],
  ['London', 'GB', ['London', 'City of Westminster', 'London', 'England']],
  ['Istanbul', 'TR', ['Fatih', 'Topkapi', 'Fatih', 'Istanbul']],
  ['New York', 'US', ['New York', 'Brooklyn', 'Kings County', 'NY']],
  ['Mexico City', 'MX', ['Cuauhtémoc', 'Centro (Área 6)', 'Mexico City', 'CDMX']],
  ['Tokyo', 'JP', ['Suginami', 'Izumi', null, 'Tokyo']],
  ['Hong Kong', 'HK', ['Mong Kok', null, 'Yau Tsim Mong District', 'Kowloon']],
  ['Bondi Beach', 'AU', ['Bondi Beach', null, 'Waverley Council', 'NSW']],
];

test.each(answers)('%s, %s: %j', (expected, code, [city, district, subregion, region]) => {
  expect(cityOf({ city, district, subregion, region, isoCountryCode: code })).toBe(expected);
});

test('no answer is no name, never a guess', () => {
  expect(cityOf(undefined)).toBeUndefined();
  expect(cityOf({ city: null, district: 'Hallow Pul', subregion: null, region: null, isoCountryCode: 'IN' })).toBeUndefined();
});

test('a phone in another script keeps its own names', () => {
  expect(cityOf({ city: 'الجيزة', region: 'الجيزة', isoCountryCode: 'EG' })).toBe('الجيزة');
});

test('the label says what is known, once', () => {
  expect(placeLabel('Albertslund', 'DK', 'Danmark')).toBe('Albertslund, Denmark');
  expect(placeLabel(null, 'DK', 'Danmark')).toBe('Denmark');
  expect(placeLabel('Singapore', 'SG', 'Singapore')).toBe('Singapore');
  expect(placeLabel(null, null, null)).toBe('');
});
