/**
 * Which city an address is in. Kept free of screens and the phone itself, so it
 * can be tested on what phones really answer (see __tests__/city.test.ts).
 *
 * Never closer than the city: other people read this, and part of a big city is
 * more than they need to know. It is also where the two maps disagree most.
 */
import { countryName } from './countries';

/** The parts of the phone's answer that matter here. */
export interface Address {
  city?: string | null;
  district?: string | null;
  subregion?: string | null;
  region?: string | null;
  isoCountryCode?: string | null;
}

/** Cities whose own parts are given as if they were cities. */
const BIG_CITIES: { code: string; match: RegExp; name: string }[] = [
  { code: 'JP', match: /^tokyo/i, name: 'Tokyo' },
  { code: 'TR', match: /^[iİ]stanbul/i, name: 'Istanbul' },
  { code: 'GB', match: /^(greater |city of )?london$/i, name: 'London' },
  { code: 'US', match: /^(brooklyn|queens|(the )?bronx|staten island|manhattan)$/i, name: 'New York' },
  { code: 'MX', match: /^(ciudad de m[eé]xico|cdmx|mexico city)$/i, name: 'Mexico City' },
  { code: 'KR', match: /^seoul/i, name: 'Seoul' },
  { code: 'CN', match: /^(beijing|peking)/i, name: 'Beijing' },
  { code: 'CN', match: /^shanghai/i, name: 'Shanghai' },
  { code: 'TH', match: /^(bangkok|krung thep)/i, name: 'Bangkok' },
  { code: 'ID', match: /jakarta/i, name: 'Jakarta' },
  { code: 'EG', match: /^cairo/i, name: 'Cairo' },
  { code: 'HK', match: /./, name: 'Hong Kong' },
];

const isLatin = (s: string) => !/[^\u0000-\u024f\u1e00-\u206f]/.test(s);

export function cityOf(a: Address | null | undefined): string | undefined {
  if (!a) return undefined;
  const code = a.isoCountryCode?.toUpperCase();
  const parts = [a.city, a.district, a.subregion, a.region].map(p => p?.trim()).filter((p): p is string => !!p);
  const big = BIG_CITIES.find(c => c.code === code && parts.some(p => c.match.test(p)));
  if (big) return big.name;

  // The district is left out: it is as often a church or a square as a place.
  const names = [a.city, a.subregion, a.region].map(p => p?.trim()).filter((p): p is string => !!p);
  // One map answers in a script the rest of its answer is not in.
  let name = names.find(isLatin) ?? names[0];
  if (!name) return undefined;
  // "København V", "Aarhus C": the postal district.
  if (code === 'DK') name = name.replace(/\s(K|V|N|S|C|M|Ø|NV|NØ|SV|SØ)$/, '');
  return name.replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 80) || undefined;
}

/** "Albertslund, Denmark", or as much of it as is known. */
export function placeLabel(
  city: string | null | undefined, code: string | null | undefined, country?: string | null,
): string {
  const land = countryName(code, country);
  return city && city !== land ? [city, land].filter(Boolean).join(', ') : land;
}
