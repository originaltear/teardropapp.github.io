/**
 * English country names by ISO 3166-1 alpha-2 code.
 *
 * Cries store the country name the phone's geocoder gave at the time, in the
 * phone's language, so one recap could read "Danmark · 10" over "Germany · 1"
 * and "of criers in Danmark" inside an English sentence. The app is in
 * English, so the name is looked up from the code instead. Codes missing here
 * fall back to whatever was stored.
 */
const NAMES: Record<string, string> = {
  AD: 'Andorra', AE: 'United Arab Emirates', AL: 'Albania', AM: 'Armenia', AR: 'Argentina',
  AT: 'Austria', AU: 'Australia', AZ: 'Azerbaijan', BA: 'Bosnia and Herzegovina', BD: 'Bangladesh',
  BE: 'Belgium', BG: 'Bulgaria', BH: 'Bahrain', BR: 'Brazil', BY: 'Belarus', CA: 'Canada',
  CH: 'Switzerland', CL: 'Chile', CN: 'China', CO: 'Colombia', CR: 'Costa Rica', CY: 'Cyprus',
  CZ: 'Czechia', DE: 'Germany', DK: 'Denmark', DO: 'Dominican Republic', DZ: 'Algeria',
  EC: 'Ecuador', EE: 'Estonia', EG: 'Egypt', EH: 'Western Sahara', ES: 'Spain', FI: 'Finland', FO: 'Faroe Islands',
  FR: 'France', GB: 'United Kingdom', GE: 'Georgia', GL: 'Greenland', GR: 'Greece',
  HK: 'Hong Kong', HR: 'Croatia', HU: 'Hungary', ID: 'Indonesia', IE: 'Ireland', IL: 'Israel',
  IN: 'India', IQ: 'Iraq', IR: 'Iran', IS: 'Iceland', IT: 'Italy', JM: 'Jamaica', JO: 'Jordan',
  JP: 'Japan', KE: 'Kenya', KR: 'South Korea', KW: 'Kuwait', KZ: 'Kazakhstan', LB: 'Lebanon',
  LI: 'Liechtenstein', LK: 'Sri Lanka', LT: 'Lithuania', LU: 'Luxembourg', LV: 'Latvia',
  MA: 'Morocco', MC: 'Monaco', MD: 'Moldova', ME: 'Montenegro', MK: 'North Macedonia',
  MT: 'Malta', MX: 'Mexico', MY: 'Malaysia', NG: 'Nigeria', NL: 'Netherlands', NO: 'Norway',
  NP: 'Nepal', NZ: 'New Zealand', OM: 'Oman', PA: 'Panama', PE: 'Peru', PH: 'Philippines',
  PK: 'Pakistan', PL: 'Poland', PR: 'Puerto Rico', PS: 'Palestine', PT: 'Portugal', QA: 'Qatar', RO: 'Romania',
  RS: 'Serbia', RU: 'Russia', SA: 'Saudi Arabia', SE: 'Sweden', SG: 'Singapore', SI: 'Slovenia',
  SK: 'Slovakia', SM: 'San Marino', SO: 'Somalia', SY: 'Syria', TH: 'Thailand', TN: 'Tunisia',
  TR: 'Türkiye', TW: 'Taiwan', UA: 'Ukraine', UG: 'Uganda', US: 'United States', UY: 'Uruguay',
  VA: 'Vatican City', VE: 'Venezuela', VN: 'Vietnam', XJ: 'Kashmir', XK: 'Kosovo', ZA: 'South Africa',
};

export function countryName(code: string | null | undefined, fallback?: string | null): string {
  const c = code?.trim().toUpperCase();
  if (c && NAMES[c]) return NAMES[c];
  return fallback?.trim() || c || '';
}

type Located = { country?: string; countryCode?: string };

/**
 * The countries cries are from, most cries first. Grouped by code, since the
 * stored name varies with the phone's language: grouping on it listed Denmark twice.
 */
export function countriesOf(cries: Located[]): { code?: string; name: string; count: number }[] {
  const found = new Map<string, { code?: string; name: string; count: number }>();
  for (const c of cries) {
    const code = c.countryCode?.trim().toUpperCase() || undefined;
    const key = code || c.country?.trim();
    if (!key) continue;
    const hit = found.get(key);
    if (hit) hit.count += 1;
    else found.set(key, { code, name: countryName(code, c.country), count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

/** How many countries the cries are from. */
export const countCountries = (cries: Located[]): number => countriesOf(cries).length;
